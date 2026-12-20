import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CornerUpLeft,
  CornerUpRight,
  OctagonX,
  Play,
  Radio,
  RotateCcw,
  Route,
  ShieldCheck,
  ShieldOff,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Button } from './ui/button';
import { StatusBadge } from './device-cards';

const ROUTE_PRESETS = [
  { id: 'n01_straight', label: 'Approach N01 (30 cm)', route: 'F3;STOP' },
  { id: 'inverted_l', label: 'Inverted-L (30→R→20)', route: 'F3;R;F2;STOP' },
  { id: 'step_10', label: 'Step 10 cm', route: 'F1;STOP' },
  { id: 'left_90', label: 'Turn Left 90°', route: 'L;STOP' },
  { id: 'right_90', label: 'Turn Right 90°', route: 'R;STOP' },
  { id: 'uturn_180', label: 'U-Turn 180°', route: 'U;STOP' },
];

function parseStepBadges(routeStr) {
  return String(routeStr || '')
    .split(/[;\n,]+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean)
    .map((tok) => {
      if (tok === 'STOP') return { tok, label: 'STOP', kind: 'stop' };
      if (tok === 'L') return { tok, label: 'Left 90°', kind: 'left' };
      if (tok === 'R') return { tok, label: 'Right 90°', kind: 'right' };
      if (tok === 'U' || tok === 'U180') return { tok, label: 'U-Turn 180°', kind: 'uturn' };
      const m = /^F(\d+)$/.exec(tok);
      if (m) return { tok, label: `Fwd ${Number(m[1]) * 10} cm`, kind: 'fwd' };
      return { tok, label: tok, kind: 'other' };
    });
}

export function DemoDispatchPanel({ core }) {
  const state = core.state;
  const demo = state?.demo;
  const [routeInput, setRouteInput] = useState('F3;STOP');
  const [roverUrlInput, setRoverUrlInput] = useState('');
  const [target, setTarget] = useState('N01');
  const [busy, setBusy] = useState(false);

  if (!demo || state?.mode !== 'demo') return null;

  const gwOk = Boolean(state.gateway_connected && !core.connectionFailed);
  const roverOk = Boolean(demo.rover_connected);
  const n01 = state.devices?.N01 || {};
  const n02 = state.devices?.N02 || {};
  const offlineNodes = demo.offline_nodes || [];
  const nodeLost = offlineNodes.length > 0;
  const active = demo.active_dispatch;
  const dispStatus = active?.status || 'IDLE';
  const roverState = demo.rover?.state || (roverOk ? 'IDLE' : 'OFFLINE');
  const estCm = active?.estimated_cm ?? demo.rover?.estimated_cm ?? 0;
  const verified = Boolean(active?.verified_arrival);
  const routeCalculated = demo.planned_routes?.[target] || routeInput;
  const stepBadges = parseStepBadges(active?.route || routeCalculated);
  const activeStepIdx = active?.status === 'RUNNING' ? (active.step ?? 0) : active?.status === 'COMPLETED' ? stepBadges.length : -1;
  const roverNeedsReset = roverState === 'DONE' || roverState === 'FAULT' || demo.emergency_latched;

  const run = async (fn) => {
    setBusy(true);
    try {
      await core.act(fn);
    } finally {
      setBusy(false);
    }
  };

  const handleArm = () =>
    run(() =>
      core.api('demo/arm', {
        rover_url: roverUrlInput.trim() || undefined,
        routes: { [target]: routeInput.trim() || 'F3;STOP' },
      }),
    );

  const handleDisarm = () => run(() => core.api('demo/disarm', {}));
  const handleManualDispatch = () =>
    run(() =>
      core.api('demo/dispatch', {
        target_id: target,
        route: routeInput.trim() || 'F3;STOP',
      }),
    );
  const handlePreset = (presetRoute) => {
    setRouteInput(presetRoute);
    return run(() => core.api('demo/route', { target_id: target, route: presetRoute }));
  };
  const handleRunPresetNow = async (presetRoute) => {
    setRouteInput(presetRoute);
    await run(async () => {
      if (roverNeedsReset) {
        await core.api('demo/reset', {});
      }
      await core.api('demo/route', { target_id: target, route: presetRoute });
      if (!demo.armed || roverNeedsReset) {
        await core.api('demo/arm', {
          rover_url: roverUrlInput.trim() || undefined,
          routes: { [target]: presetRoute },
        });
      }
      await core.api('demo/dispatch', {
        target_id: target,
        route: presetRoute,
      });
    });
  };
  const handleStop = () => run(() => core.api('demo/stop', { emergency: true, reason: 'OPERATOR_EMERGENCY_STOP' }));
  const handleReset = () => run(() => core.api('demo/reset', {}));
  const handleSaveRoute = () =>
    run(() => core.api('demo/route', { target_id: target, route: routeInput.trim() || 'F3;STOP' }));

  const badgeTone = (ok) => (ok ? 'OK' : 'OFFLINE');

  return (
    <section
      className="panel"
      aria-label="Real node-failure wireless rover dispatch"
      style={{
        marginBottom: '1rem',
        padding: '1.1rem 1.25rem',
        border: nodeLost
          ? '2px solid #dc2626'
          : demo.emergency_latched
          ? '2px solid #dc2626'
          : dispStatus === 'RUNNING'
          ? '2px solid #3b82f6'
          : dispStatus === 'COMPLETED'
          ? '2px solid #16a34a'
          : '1px solid var(--border, #334155)',
        borderRadius: '12px',
        background: 'var(--card, #0f172a)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Radio size={18} />
          <h2 style={{ margin: 0, fontSize: '1.08rem' }}>Live Demo — Real Node Failure & Wireless Rover Dispatch</h2>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <StatusBadge status={demo.emergency_latched ? 'STOP_LATCHED' : demo.armed ? 'ARMED' : 'DISARMED'} />
          <StatusBadge status={dispStatus} />
        </div>
      </div>

      {nodeLost && (
        <div
          role="alert"
          style={{
            background: 'rgba(220,38,38,0.16)',
            border: '1px solid #dc2626',
            color: '#fecaca',
            borderRadius: '8px',
            padding: '0.6rem 0.85rem',
            marginBottom: '0.75rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            fontWeight: 600,
          }}
        >
          <AlertTriangle size={18} color="#f87171" />
          <span>NODE COMMUNICATION LOST: {offlineNodes.join(', ')} (Gateway remains connected)</span>
        </div>
      )}

      {/* Primary status cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: '0.6rem',
          marginBottom: '0.85rem',
        }}
      >
        <div style={{ padding: '0.55rem 0.7rem', borderRadius: '8px', border: '1px solid var(--border, #334155)' }}>
          <div style={{ fontSize: '0.72rem', opacity: 0.75 }}>Gateway (G01 / 192.168.4.1)</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600, marginTop: '0.2rem' }}>
            {gwOk ? <Wifi size={14} color="#22c55e" /> : <WifiOff size={14} color="#ef4444" />}
            <span>{gwOk ? 'Connected' : 'Disconnected'}</span>
          </div>
        </div>

        <div style={{ padding: '0.55rem 0.7rem', borderRadius: '8px', border: '1px solid var(--border, #334155)' }}>
          <div style={{ fontSize: '0.72rem', opacity: 0.75 }}>Rover (E1 / R01)</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600, marginTop: '0.2rem', flexWrap: 'wrap' }}>
            <StatusBadge status={badgeTone(roverOk)} />
            <span>{roverOk ? `${roverState} · ${demo.rover?.ip || ''}` : 'Disconnected'}</span>
          </div>
        </div>

        {[['N01', n01], ['N02', n02]].map(([id, d]) => {
          const isLost = offlineNodes.includes(id);
          return (
            <div
              key={id}
              style={{
                padding: '0.55rem 0.7rem',
                borderRadius: '8px',
                border: isLost ? '2px solid #dc2626' : '1px solid var(--border, #334155)',
                background: isLost ? 'rgba(220,38,38,0.12)' : 'transparent',
              }}
            >
              <div style={{ fontSize: '0.72rem', opacity: 0.75 }}>{id} Live Status</div>
              <div style={{ fontWeight: 600, marginTop: '0.2rem', color: isLost ? '#fca5a5' : 'inherit' }}>
                {d.health || 'OFFLINE'} · pkt {d.seq ?? '—'} {d.age_s != null ? `(${d.age_s}s)` : ''}
              </div>
            </div>
          );
        })}

        <div style={{ padding: '0.55rem 0.7rem', borderRadius: '8px', border: '1px solid var(--border, #334155)' }}>
          <div style={{ fontSize: '0.72rem', opacity: 0.75 }}>Inspection Route Calculated</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600, marginTop: '0.2rem' }}>
            <Route size={14} />
            <code>{target} → {routeCalculated}</code>
          </div>
        </div>

        <div style={{ padding: '0.55rem 0.7rem', borderRadius: '8px', border: '1px solid var(--border, #334155)' }}>
          <div style={{ fontSize: '0.72rem', opacity: 0.75 }}>Rover Dispatched / Execution</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600, marginTop: '0.2rem' }}>
            {dispStatus === 'COMPLETED' && <CheckCircle2 size={14} color="#22c55e" />}
            <span>
              {active
                ? `${dispStatus}${active.acked ? ' (ACK)' : ''}`
                : 'Not dispatched'}
            </span>
          </div>
        </div>
      </div>

      {/* Visual highlighted pathway strip */}
      <div
        aria-label="Calculated pathway steps"
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.4rem',
          padding: '0.6rem 0.75rem',
          marginBottom: '0.85rem',
          borderRadius: '8px',
          background: 'rgba(59,130,246,0.08)',
          border: '1px solid rgba(59,130,246,0.35)',
        }}
      >
        <span style={{ fontSize: '0.74rem', fontWeight: 600, marginRight: '0.25rem', opacity: 0.85 }}>Pathway:</span>
        {stepBadges.map((s, idx) => {
          const isCurrent = idx === activeStepIdx && active?.status === 'RUNNING';
          const isDone = activeStepIdx > idx || active?.status === 'COMPLETED';
          return (
            <React.Fragment key={`${s.tok}-${idx}`}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.25rem',
                  padding: '0.2rem 0.55rem',
                  borderRadius: '999px',
                  fontSize: '0.76rem',
                  fontWeight: 600,
                  border: isCurrent
                    ? '1px solid #3b82f6'
                    : isDone
                    ? '1px solid #16a34a'
                    : s.kind === 'stop'
                    ? '1px solid #dc2626'
                    : '1px solid var(--border, #475569)',
                  background: isCurrent
                    ? 'rgba(59,130,246,0.28)'
                    : isDone
                    ? 'rgba(22,163,74,0.22)'
                    : s.kind === 'stop'
                    ? 'rgba(220,38,38,0.16)'
                    : 'rgba(148,163,184,0.12)',
                }}
              >
                {s.kind === 'left' && <CornerUpLeft size={12} />}
                {s.kind === 'right' && <CornerUpRight size={12} />}
                {s.label}
              </span>
              {idx < stepBadges.length - 1 && <ArrowRight size={13} style={{ opacity: 0.55 }} />}
            </React.Fragment>
          );
        })}
      </div>

      {/* Quick Live Movement Presets for 2-minute demo recording */}
      <div style={{ marginBottom: '0.8rem' }}>
        <div style={{ fontSize: '0.74rem', opacity: 0.78, marginBottom: '0.35rem', fontWeight: 600 }}>
          Quick live movements (click to select route · click ▶ to execute wirelessly on E1):
        </div>
        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
          {ROUTE_PRESETS.map((p) => (
            <div key={p.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.15rem' }}>
              <Button
                variant={routeInput === p.route ? 'default' : 'outline'}
                size="sm"
                disabled={busy}
                onClick={() => handlePreset(p.route)}
              >
                {p.label}
              </Button>
              <Button
                variant="outline"
                size="sm"
                title={`Run ${p.label} now on Rover E1`}
                aria-label={`Run ${p.label} now`}
                disabled={busy || !roverOk || dispStatus === 'RUNNING' || demo.emergency_latched}
                onClick={() => handleRunPresetNow(p.route)}
              >
                <Play size={12} />
              </Button>
            </div>
          ))}
        </div>
      </div>

      {/* Target & custom route controls */}
      <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.75rem', fontSize: '0.82rem' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
          Target:
          <select value={target} onChange={(e) => setTarget(e.target.value)} style={{ padding: '0.25rem 0.45rem', borderRadius: '6px' }}>
            <option value="N01">N01</option>
            <option value="N02">N02</option>
          </select>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
          Route:
          <input
            type="text"
            value={routeInput}
            onChange={(e) => setRouteInput(e.target.value)}
            placeholder="F3;STOP"
            style={{ width: '150px', padding: '0.25rem 0.45rem', borderRadius: '6px' }}
          />
        </label>
        <Button variant="outline" size="sm" disabled={busy} onClick={handleSaveRoute}>Save route</Button>
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
          Rover URL (optional):
          <input
            type="text"
            value={roverUrlInput}
            onChange={(e) => setRoverUrlInput(e.target.value)}
            placeholder={demo.rover_url || 'auto from heartbeat'}
            style={{ width: '165px', padding: '0.25rem 0.45rem', borderRadius: '6px' }}
          />
        </label>
      </div>

      {/* Primary Safety & Authority Controls */}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        {!demo.armed ? (
          <Button disabled={busy || demo.emergency_latched || roverNeedsReset} onClick={handleArm}>
            <ShieldCheck size={15} />
            Arm Demo
          </Button>
        ) : (
          <Button variant="outline" disabled={busy} onClick={handleDisarm}>
            <ShieldOff size={15} />
            Disarm
          </Button>
        )}
        <Button
          variant="outline"
          disabled={busy || !demo.armed || !roverOk || dispStatus === 'RUNNING'}
          onClick={handleManualDispatch}
        >
          <Play size={15} />
          Dispatch Now (armed)
        </Button>
        <Button variant="destructive" disabled={busy} onClick={handleStop}>
          <OctagonX size={15} />
          Emergency Stop
        </Button>
        <Button variant="outline" disabled={busy} onClick={handleReset}>
          <RotateCcw size={15} />
          Reset Demonstration
        </Button>
      </div>

      <div style={{ marginTop: '0.65rem', fontSize: '0.76rem', opacity: 0.85 }}>
        <strong>Progress:</strong> Estimated forward travel <code>{Number(estCm).toFixed(1)} cm</code> · Physical arrival:{' '}
        <strong>{verified ? 'VERIFIED' : 'UNVERIFIED (timed open-loop — confirm visually!)'}</strong>
        {active?.dispatch_id && <> · Dispatch <code>{active.dispatch_id}</code> ({active.trigger})</>}
        {demo.last_error && <span style={{ color: '#f87171' }}> · Error: {demo.last_error}</span>}
      </div>
    </section>
  );
}
