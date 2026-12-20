import { describe, it, expect } from 'vitest';
import { buildConnections, formatLastSeen } from './connections';

const NOW = 2000;

function baseState(overrides = {}) {
  return {
    mode: 'simulator',
    gateway_connected: true,
    gateway: { boot: 'gw-1', cursor: 100, received: NOW - 0.3 },
    data_loss: false,
    rules: { stale_s: 3, offline_s: 10 },
    devices: {
      N01: { health: 'OK', age_s: 0.4, received: NOW - 0.4, faults: [], packet: { simulated: true } },
      N02: { health: 'OK', age_s: 0.5, received: NOW - 0.5, faults: [], packet: { simulated: true } },
      R01: { health: 'FAULT', age_s: 0.2, received: NOW - 0.2, faults: ['co_raw'], packet: { simulated: true } },
      'R01-CAM': { health: 'OK', age_s: 0.4, received: NOW - 0.4, faults: [], packet: { simulated: true } },
    },
    ...overrides,
  };
}

function byId(model, id) {
  return model.items.find((item) => item.id === id);
}

describe('buildConnections', () => {
  it('counts fresh links only and keeps R01 co_raw fault separate in simulator mode', () => {
    const model = buildConnections(baseState(), false, NOW);
    expect(model.buttonLabel).toBe('Connections 4/4');
    expect(model.freshCount).toBe(4);
    expect(model.faultCount).toBe(1);
    expect(model.tone).toBe('ok-fault');
    expect(model.simulated).toBe(true);
    expect(model.items.map((i) => i.id)).toEqual(['G01', 'R01', 'N01', 'N02']);
    expect(byId(model, 'G01')).toMatchObject({ status: 'OK', fresh: true, simulated: true, transport: 'In-process simulator' });
    expect(byId(model, 'R01')).toMatchObject({ status: 'OK', fresh: true, fault: true, faultDetail: 'co_raw', transport: 'Via gateway G01 (simulated)' });
    expect(byId(model, 'R01').note).toMatch(/CO sensor deferred/);
    expect(byId(model, 'N01')).toMatchObject({ status: 'OK', fresh: true, fault: false, lastSeen: '0.4 s ago' });
    expect(byId(model, 'N02')).toMatchObject({ status: 'OK', fresh: true, fault: false, lastSeen: '0.5 s ago' });
  });

  it('reports ok tone when all four links are fresh with zero faults', () => {
    const s = baseState();
    s.devices.R01 = { health: 'OK', age_s: 0.2, received: NOW - 0.2, faults: [], packet: { simulated: true } };
    const model = buildConnections(s, false, NOW);
    expect(model.freshCount).toBe(4);
    expect(model.faultCount).toBe(0);
    expect(model.tone).toBe('ok');
  });

  it('treats fresh sensor fault on N01 as fresh link with separate fault', () => {
    const s = baseState();
    s.devices.N01 = { health: 'FAULT', age_s: 0.6, received: NOW - 0.6, faults: ['roll_deg'], packet: { simulated: true } };
    const model = buildConnections(s, false, NOW);
    expect(model.freshCount).toBe(4);
    expect(model.faultCount).toBe(2);
    expect(byId(model, 'N01')).toMatchObject({ status: 'OK', fresh: true, fault: true, faultDetail: 'roll_deg' });
  });

  it('labels missing never-seen devices as Waiting and excludes them from count', () => {
    const s = baseState();
    s.devices.N02 = { health: 'OFFLINE', age_s: null, sensors: {}, faults: ['no telemetry'] };
    const model = buildConnections(s, false, NOW);
    expect(model.freshCount).toBe(3);
    expect(byId(model, 'N02')).toMatchObject({ status: 'WAITING', statusLabel: 'Waiting', fresh: false, lastSeen: 'Never seen' });
  });

  it('labels stale, offline and recovery using existing rules thresholds', () => {
    const s = baseState({ rules: { stale_s: 2, offline_s: 8 } });
    s.devices.N01 = { health: 'OK', age_s: 4, received: NOW - 4, faults: [] };
    s.devices.N02 = { health: 'OK', age_s: 9, received: NOW - 9, faults: [] };
    const degraded = buildConnections(s, false, NOW);
    expect(degraded.freshCount).toBe(2);
    expect(byId(degraded, 'N01')).toMatchObject({ status: 'STALE', fresh: false, lastSeen: '4.0 s ago' });
    expect(byId(degraded, 'N02')).toMatchObject({ status: 'OFFLINE', fresh: false, lastSeen: '9.0 s ago' });

    s.devices.N01 = { health: 'OK', age_s: 0.3, received: NOW - 0.3, faults: [] };
    s.devices.N02 = { health: 'OK', age_s: 0.4, received: NOW - 0.4, faults: [] };
    const recovered = buildConnections(s, false, NOW);
    expect(recovered.freshCount).toBe(4);
    expect(byId(recovered, 'N01').status).toBe('OK');
    expect(byId(recovered, 'N02').status).toBe('OK');
  });

  it('treats backend STALE/OFFLINE health flags as not fresh even with small age_s', () => {
    const s = baseState();
    s.devices.N01.health = 'STALE';
    s.devices.N02.health = 'OFFLINE';
    const model = buildConnections(s, false, NOW);
    expect(model.freshCount).toBe(2);
    expect(byId(model, 'N01').status).toBe('STALE');
    expect(byId(model, 'N02').status).toBe('OFFLINE');
  });

  it('marks downstream links Unknown on gateway loss', () => {
    const s = baseState({ gateway_connected: false, gateway: { boot: 'gw-1', cursor: 100, received: NOW - 15 } });
    const model = buildConnections(s, false, NOW);
    expect(model.freshCount).toBe(0);
    expect(model.tone).toBe('error');
    expect(byId(model, 'G01')).toMatchObject({ status: 'OFFLINE', fresh: false });
    for (const id of ['R01', 'N01', 'N02']) {
      expect(byId(model, id)).toMatchObject({ status: 'UNKNOWN', statusLabel: 'Unknown', fresh: false });
      expect(byId(model, id).lastSeen).toMatch(/^Last known /);
    }
  });

  it('marks gateway Waiting when never polled and downstream Unknown', () => {
    const s = baseState({ gateway_connected: false, gateway: {}, devices: {} });
    const model = buildConnections(s, false, NOW);
    expect(model.freshCount).toBe(0);
    expect(model.tone).toBe('waiting');
    expect(byId(model, 'G01')).toMatchObject({ status: 'WAITING', lastSeen: 'Never seen' });
    expect(byId(model, 'R01')).toMatchObject({ status: 'UNKNOWN', lastSeen: 'Never seen' });
  });

  it('clears count and shows no green on API failure', () => {
    const model = buildConnections(baseState(), true, NOW);
    expect(model.apiFailed).toBe(true);
    expect(model.freshCount).toBeNull();
    expect(model.buttonLabel).toBe('Connections —/4');
    expect(model.tone).toBe('error');
    expect(model.items.every((i) => i.status === 'UNKNOWN' && !i.fresh && i.transport === 'Unknown')).toBe(true);
  });

  it('shows waiting state before initial backend response', () => {
    const model = buildConnections(null, false, NOW);
    expect(model.initializing).toBe(true);
    expect(model.freshCount).toBeNull();
    expect(model.buttonLabel).toBe('Connections —/4');
    expect(model.tone).toBe('waiting');
  });

  it('surfaces hardware transport honestly and never invents Wi-Fi or Bluetooth', () => {
    const simModel = buildConnections(baseState(), false, NOW);
    const hwState = baseState({
      mode: 'hardware',
      devices: {
        N01: { health: 'OK', age_s: 0.4, received: NOW - 0.4, faults: [] },
        N02: { health: 'OK', age_s: 0.5, received: NOW - 0.5, faults: [] },
        R01: { health: 'OK', age_s: 0.2, received: NOW - 0.2, faults: [] },
      },
    });
    const hwModel = buildConnections(hwState, false, NOW);
    expect(hwModel.simulated).toBe(false);
    expect(byId(hwModel, 'G01').transport).toBe('HTTP (192.168.4.1:80)');
    expect(byId(hwModel, 'R01').transport).toBe('Via gateway G01');

    for (const model of [simModel, hwModel]) {
      const text = JSON.stringify(model);
      expect(text).not.toMatch(/wi-?fi|bluetooth|\bble\b|lora|esp-now/i);
    }
  });

  it('surfaces data_loss note without hiding fresh gateway link', () => {
    const model = buildConnections(baseState({ data_loss: true }), false, NOW);
    expect(model.dataLoss).toBe(true);
    expect(byId(model, 'G01').fresh).toBe(true);
    expect(byId(model, 'G01').note).toMatch(/Data loss/);
  });

  it('formats last seen ages cleanly', () => {
    expect(formatLastSeen(null)).toBe('—');
    expect(formatLastSeen(0.24)).toBe('0.2 s ago');
    expect(formatLastSeen(120)).toBe('2 min ago');
    expect(formatLastSeen(7200)).toBe('2 h ago');
  });

  it('labels LIVE S3 READ ONLY telemetry mode honestly with R01 unavailable', () => {
    const s = baseState({
      mode: 'telemetry',
      read_only: true,
      devices: {
        N01: { health: 'OK', age_s: 0.4, received: NOW - 0.4, faults: [], packet: { simulated: false } },
        N02: { health: 'OK', age_s: 0.5, received: NOW - 0.5, faults: [], packet: { simulated: false } },
        R01: { health: 'UNAVAILABLE', age_s: null, sensors: {}, faults: ['unavailable'], unavailable: true },
      },
    });
    const model = buildConnections(s, false, NOW);
    expect(model.modeLabel).toBe('LIVE S3 READ ONLY');
    expect(model.simulated).toBe(false);
    expect(model.freshCount).toBe(3);
    expect(model.tone).toBe('ok');
    expect(byId(model, 'G01').transport).toBe('HTTP GET /latest/N01, /latest/N02');
    expect(byId(model, 'N01').transport).toBe('HTTP GET /latest/N01');
    expect(byId(model, 'R01')).toMatchObject({ status: 'UNAVAILABLE', fresh: false, transport: 'Unavailable' });
    expect(JSON.stringify(model)).not.toMatch(/wi-?fi|bluetooth/i);
  });
});
