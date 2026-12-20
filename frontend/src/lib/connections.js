// Read-only link summary for G01, R01, N01 and N02. Reuses existing /api/v1/state data without polling.
export const TRACKED_LINKS = [
  { id: 'G01', name: 'Gateway', role: 'Telemetry & command bridge' },
  { id: 'R01', name: 'Inspection rover', role: 'Mobile inspection' },
  { id: 'N01', name: 'Fixed monitor 01', role: 'Structural & environment' },
  { id: 'N02', name: 'Fixed monitor 02', role: 'Structural & environment' },
];

export function formatLastSeen(ageS) {
  if (ageS == null || !Number.isFinite(ageS)) return '—';
  const clamped = Math.max(0, ageS);
  if (clamped < 60) return `${clamped.toFixed(1)} s ago`;
  if (clamped < 3600) return `${Math.round(clamped / 60)} min ago`;
  return `${Math.round(clamped / 3600)} h ago`;
}

function resolveGateway(state, rules, now, simulated, telemetry) {
  const gw = state.gateway || {};
  const gwReceived = Number.isFinite(gw.received) ? gw.received : null;
  const ageS = gwReceived != null ? Math.max(0, now - gwReceived) : null;
  const connected = state.gateway_connected === true;
  const neverSeen = !connected && gwReceived == null && (telemetry || !gw.boot);
  const transport = simulated
    ? 'In-process simulator'
    : telemetry
      ? 'HTTP GET /latest/N01, /latest/N02'
      : connected
        ? 'HTTP (192.168.4.1:80)'
        : 'Unknown';

  if (connected) {
    return {
      ...TRACKED_LINKS[0],
      status: 'OK',
      statusLabel: 'Fresh',
      fresh: true,
      fault: false,
      faultDetail: '',
      simulated,
      lastSeen: ageS != null ? formatLastSeen(ageS) : 'Active',
      ageS,
      transport,
      note: state.data_loss ? 'Data loss recorded in database' : '',
    };
  }
  if (neverSeen) {
    return {
      ...TRACKED_LINKS[0],
      status: 'WAITING',
      statusLabel: 'Waiting',
      fresh: false,
      fault: false,
      faultDetail: '',
      simulated,
      lastSeen: 'Never seen',
      ageS: null,
      transport: simulated ? 'In-process simulator' : 'Unknown',
      note: 'No gateway poll recorded yet',
    };
  }
  const offline = ageS != null && ageS > rules.offlineS;
  return {
    ...TRACKED_LINKS[0],
    status: offline ? 'OFFLINE' : 'STALE',
    statusLabel: offline ? 'Offline' : 'Stale',
    fresh: false,
    fault: false,
    faultDetail: '',
    simulated,
    lastSeen: ageS != null ? formatLastSeen(ageS) : 'Unavailable',
    ageS,
    transport,
    note: offline ? `No gateway poll for > ${rules.offlineS} s` : 'Gateway link stale or unreachable',
  };
}

function resolveDownstream(meta, state, rules, now, gatewayFresh, simulated, telemetry) {
  const dev = state.devices?.[meta.id];
  if (telemetry && meta.id === 'R01') {
    return {
      ...meta,
      status: 'UNAVAILABLE',
      statusLabel: 'Unavailable',
      fresh: false,
      fault: false,
      faultDetail: '',
      simulated: false,
      lastSeen: '—',
      ageS: null,
      transport: 'Unavailable',
      note: 'Rover R01 unavailable in LIVE S3 READ ONLY mode',
    };
  }
  const devSimulated = !telemetry && (simulated || dev?.packet?.simulated === true);
  const ageS =
    dev?.age_s != null && Number.isFinite(dev.age_s)
      ? Math.max(0, dev.age_s)
      : Number.isFinite(dev?.received)
        ? Math.max(0, now - dev.received)
        : null;
  const rawFaults = Array.isArray(dev?.faults) ? dev.faults.filter((f) => f && f !== 'no telemetry') : [];
  const hasTelemetry = Boolean(
    dev &&
      (ageS != null ||
        Number.isFinite(dev.received) ||
        (dev.packet && Object.keys(dev.packet).length > 0) ||
        (dev.sensors && Object.keys(dev.sensors).length > 0)),
  );
  const hasFault = dev?.health === 'FAULT' || rawFaults.length > 0;
  const faultDetail = rawFaults.length ? rawFaults.join(', ') : dev?.health === 'FAULT' ? 'Sensor fault' : '';
  const transport = telemetry
    ? `HTTP GET /latest/${meta.id}`
    : devSimulated
      ? 'Via gateway G01 (simulated)'
      : 'Via gateway G01';

  if (!gatewayFresh) {
    return {
      ...meta,
      status: 'UNKNOWN',
      statusLabel: 'Unknown',
      fresh: false,
      fault: false,
      lastKnownFault: hasTelemetry && hasFault ? faultDetail : '',
      faultDetail: '',
      simulated: devSimulated,
      lastSeen: hasTelemetry ? (ageS != null ? `Last known ${formatLastSeen(ageS)}` : 'Last known') : 'Never seen',
      ageS,
      transport,
      note: state.gateway_connected === false ? 'Gateway unavailable — downstream status unknown' : 'Waiting for gateway G01',
    };
  }

  if (!hasTelemetry || (dev?.health === 'OFFLINE' && ageS == null && dev?.faults?.includes?.('no telemetry'))) {
    return {
      ...meta,
      status: 'WAITING',
      statusLabel: 'Waiting',
      fresh: false,
      fault: false,
      faultDetail: '',
      simulated: devSimulated,
      lastSeen: 'Never seen',
      ageS: null,
      transport,
      note: 'No telemetry received yet',
    };
  }

  if (dev.health === 'OFFLINE' || (ageS != null && ageS > rules.offlineS)) {
    return {
      ...meta,
      status: 'OFFLINE',
      statusLabel: 'Offline',
      fresh: false,
      fault: false,
      faultDetail: '',
      simulated: devSimulated,
      lastSeen: formatLastSeen(ageS),
      ageS,
      transport,
      note: `No telemetry for > ${rules.offlineS} s`,
    };
  }

  if (dev.health === 'STALE' || (ageS != null && ageS > rules.staleS)) {
    return {
      ...meta,
      status: 'STALE',
      statusLabel: 'Stale',
      fresh: false,
      fault: false,
      faultDetail: '',
      simulated: devSimulated,
      lastSeen: formatLastSeen(ageS),
      ageS,
      transport,
      note: `Older than ${rules.staleS} s freshness window`,
    };
  }

  let note = '';
  if (hasFault) {
    note =
      meta.id === 'R01' && rawFaults.length === 1 && rawFaults[0] === 'co_raw'
        ? 'Link fresh; CO sensor deferred/unavailable'
        : `Link fresh; fault: ${faultDetail}`;
  }

  return {
    ...meta,
    status: 'OK',
    statusLabel: 'Fresh',
    fresh: true,
    fault: hasFault,
    faultDetail,
    simulated: devSimulated,
    lastSeen: ageS != null ? formatLastSeen(ageS) : 'Active',
    ageS,
    transport,
    note,
  };
}

export function buildConnections(state, connectionFailed = false, now = Date.now() / 1000) {
  const total = TRACKED_LINKS.length;

  if (connectionFailed) {
    const items = TRACKED_LINKS.map((meta) => {
      const dev = meta.id === 'G01' ? state?.gateway : state?.devices?.[meta.id];
      const ageS =
        meta.id === 'G01'
          ? Number.isFinite(dev?.received)
            ? Math.max(0, now - dev.received)
            : null
          : dev?.age_s != null && Number.isFinite(dev.age_s)
            ? Math.max(0, dev.age_s)
            : Number.isFinite(dev?.received)
              ? Math.max(0, now - dev.received)
              : null;
      return {
        ...meta,
        status: 'UNKNOWN',
        statusLabel: 'Unknown',
        fresh: false,
        fault: false,
        faultDetail: '',
        simulated: false,
        lastSeen: ageS != null ? `Last known ${formatLastSeen(ageS)}` : 'Unavailable',
        ageS,
        transport: 'Unknown',
        note: 'Backend API unavailable — live status unknown',
      };
    });
    return {
      total,
      freshCount: null,
      faultCount: 0,
      apiFailed: true,
      initializing: false,
      gatewayFresh: false,
      simulated: false,
      modeLabel: 'API unavailable',
      tone: 'error',
      buttonLabel: `Connections —/${total}`,
      summary: 'Backend unavailable. No cached link count is treated as live.',
      dataLoss: false,
      items,
    };
  }

  if (!state) {
    const items = TRACKED_LINKS.map((meta) => ({
      ...meta,
      status: 'WAITING',
      statusLabel: 'Waiting',
      fresh: false,
      fault: false,
      faultDetail: '',
      simulated: false,
      lastSeen: '—',
      ageS: null,
      transport: 'Unknown',
      note: 'Waiting for initial backend state',
    }));
    return {
      total,
      freshCount: null,
      faultCount: 0,
      apiFailed: false,
      initializing: true,
      gatewayFresh: false,
      simulated: false,
      modeLabel: 'Connecting',
      tone: 'waiting',
      buttonLabel: `Connections —/${total}`,
      summary: 'Waiting for initial backend state…',
      dataLoss: false,
      items,
    };
  }

  const rules = {
    staleS: Number.isFinite(state.rules?.stale_s) ? state.rules.stale_s : 3,
    offlineS: Number.isFinite(state.rules?.offline_s) ? state.rules.offline_s : 10,
  };
  const simulated = state.mode === 'simulator';
  const telemetry = state.mode === 'telemetry';
  const gateway = resolveGateway(state, rules, now, simulated, telemetry);
  const downstream = TRACKED_LINKS.slice(1).map((meta) =>
    resolveDownstream(meta, state, rules, now, gateway.fresh, simulated, telemetry),
  );
  const items = [gateway, ...downstream];
  const freshCount = items.filter((item) => item.fresh).length;
  const faultCount = items.filter((item) => item.fresh && item.fault).length;
  const waitingCount = items.filter((item) => item.status === 'WAITING').length;

  let tone = 'warning';
  if (!gateway.fresh) tone = gateway.status === 'WAITING' ? 'waiting' : 'error';
  else if (freshCount === total && faultCount === 0) tone = 'ok';
  else if (freshCount === total && faultCount > 0) tone = 'ok-fault';
  else if (telemetry && freshCount === 3 && faultCount === 0) tone = 'ok';
  else if (telemetry && freshCount === 3 && faultCount > 0) tone = 'ok-fault';
  else if (freshCount === 0 && waitingCount === total) tone = 'waiting';
  else if (freshCount === 0) tone = 'error';

  const modeLabel = simulated
    ? 'Simulated'
    : telemetry
      ? 'LIVE S3 READ ONLY'
      : state.mode === 'hardware'
        ? 'Hardware'
        : 'Unknown mode';
  let summary = `${freshCount} of ${total} links fresh`;
  if (telemetry) summary += ' (R01 unavailable in S3 read-only)';
  if (faultCount > 0) summary += ` · ${faultCount} sensor ${faultCount === 1 ? 'fault' : 'faults'} separate`;
  if (!gateway.fresh) {
    summary =
      gateway.status === 'WAITING'
        ? 'Waiting for gateway G01 · downstream links unknown'
        : `Gateway G01 ${gateway.statusLabel.toLowerCase()} · downstream links unknown`;
  }

  return {
    total,
    freshCount,
    faultCount,
    apiFailed: false,
    initializing: false,
    gatewayFresh: gateway.fresh,
    simulated,
    modeLabel,
    tone,
    buttonLabel: `Connections ${freshCount}/${total}`,
    summary,
    dataLoss: Boolean(state.data_loss),
    items,
  };
}
