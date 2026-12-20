import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Eraser,
  LocateOff,
  MapPin,
  Navigation,
  OctagonX,
  Pencil,
  Play,
  RotateCcw,
  Route,
  Save,
  Trash2,
} from 'lucide-react';
import { Button } from './ui/button';
import {
  CELL_SIZE_CM,
  HEADINGS,
  TARGET_IDS,
  cellKey,
  createEmptyMap,
  createExampleMap,
  evaluateGridSafety,
  headingName,
  loadGridMap,
  planRoute,
  saveGridMap,
} from '../lib/grid-routes';

const STEP_DELAY_MS = 320;
const TOOLS = [
  { id: 'draw', label: 'Draw', icon: Pencil },
  { id: 'erase', label: 'Erase', icon: Eraser },
  { id: 'start', label: 'Set rover', icon: Navigation },
  { id: 'N01', label: 'Place N01', icon: MapPin },
  { id: 'N02', label: 'Place N02', icon: MapPin },
];
const HEADING_DEG = { N: 0, E: 90, S: 180, W: 270 };

function stamp() {
  return new Date().toLocaleTimeString();
}

export function RoutePlanner({ core }) {
  const initial = useMemo(() => loadGridMap(), []);
  const [expanded, setExpanded] = useState(false);
  const [map, setMap] = useState(initial.map);
  const [roverPose, setRoverPose] = useState(() => (initial.map.start ? { ...initial.map.start } : null));
  const [tool, setTool] = useState('draw');
  const [selectedTarget, setSelectedTarget] = useState('N01');
  const [mapNotice, setMapNotice] = useState(initial.error || '');
  const [drillTarget, setDrillTarget] = useState(null);
  const [previouslySeen, setPreviouslySeen] = useState({});
  const [tabHidden, setTabHidden] = useState(() => (typeof document !== 'undefined' ? document.hidden : false));

  // Simulated walkthrough state: IDLE | RUNNING | COMPLETED | ABORTED
  const [run, setRun] = useState({
    status: 'IDLE',
    targetId: null,
    source: null,
    route: null,
    animIndex: 0,
    activeStepIndex: -1,
    reason: '',
  });
  const [log, setLog] = useState([]);

  const dragToolRef = useRef(null);
  const stepTimerRef = useRef(null);
  const lastTargetRef = useRef(null);
  const panelId = useId();
  const titleId = useId();

  const appendLog = (kind, message) => {
    setLog((prev) => [{ id: `${Date.now()}-${prev.length}`, time: stamp(), kind, message }, ...prev].slice(0, 20));
  };

  // Track nodes that have actually been observed healthy/present via existing state updates (no extra polling).
  useEffect(() => {
    if (core.connectionFailed || !core.state?.gateway_connected) return;
    setPreviouslySeen((prev) => {
      let next = prev;
      for (const id of TARGET_IDS) {
        const dev = core.state.devices?.[id];
        const seen = dev && (dev.received != null || dev.age_s != null);
        if (seen && !prev[id]) {
          next = next === prev ? { ...prev } : next;
          next[id] = true;
        }
      }
      return next;
    });
  }, [core.state, core.connectionFailed]);

  // Monitor page visibility to halt simulated travel when tab becomes hidden.
  useEffect(() => {
    const onVisibility = () => setTabHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // End drag cleanly anywhere.
  useEffect(() => {
    const stopDrag = () => {
      dragToolRef.current = null;
    };
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
    return () => {
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
    };
  }, []);

  const safety = useMemo(
    () =>
      evaluateGridSafety({
        state: core.state,
        connectionFailed: core.connectionFailed,
        armed: core.armed,
        previouslySeen,
        localDrillTarget: drillTarget,
        tabHidden,
      }),
    [core.state, core.connectionFailed, core.armed, previouslySeen, drillTarget, tabHidden],
  );

  // Automatically focus the first offline node target when a dropout surfaces (without dispatching).
  useEffect(() => {
    const first = safety.offlineTargets[0]?.id || null;
    if (first && first !== lastTargetRef.current && run.status !== 'RUNNING') {
      setSelectedTarget(first);
    }
    lastTargetRef.current = first;
  }, [safety.offlineTargets, run.status]);

  // Clear local drill if leaving simulator mode or losing gateway/API.
  useEffect(() => {
    if (drillTarget && (core.state?.mode !== 'simulator' || core.connectionFailed || core.state?.gateway_connected === false)) {
      setDrillTarget(null);
    }
  }, [drillTarget, core.state?.mode, core.state?.gateway_connected, core.connectionFailed]);

  const tileSet = useMemo(() => new Set(map.tiles), [map.tiles]);
  const liveRoute = useMemo(
    () => planRoute(map, roverPose, selectedTarget),
    [map, roverPose, selectedTarget],
  );
  const displayedRoute = run.status === 'RUNNING' && run.route ? run.route : liveRoute;

  const isRunning = run.status === 'RUNNING';
  const isHardware = core.state?.mode === 'hardware';
  const isTelemetry = core.state?.mode === 'telemetry';
  const isSimulator = core.state?.mode === 'simulator';
  const isPlanningOnly = isHardware || isTelemetry;
  const editsLocked = isRunning;

  // Abort active walkthrough immediately on any safety/connection/visibility/state fault.
  const abortRun = (reason) => {
    if (stepTimerRef.current) {
      clearTimeout(stepTimerRef.current);
      stepTimerRef.current = null;
    }
    setRun((prev) => {
      if (prev.status !== 'RUNNING') return prev;
      return { ...prev, status: 'ABORTED', reason, activeStepIndex: -1 };
    });
    appendLog('ABORTED', `Simulated walkthrough stopped: ${reason}`);
  };

  useEffect(() => {
    if (!isRunning) return;
    if (safety.abortReason) {
      abortRun(safety.abortReason);
      return;
    }
    if (!run.route || !run.route.ok) {
      abortRun('Planned route became invalid');
      return;
    }
    const stillOffline = safety.offlineTargets.some((t) => t.id === run.targetId);
    if (!stillOffline) {
      abortRun(`${run.targetId} is no longer flagged offline`);
    }
  }, [isRunning, safety.abortReason, safety.offlineTargets, run.route, run.targetId]);

  // Execute one atomic simulated turn or 10 cm step at a time (NEVER sends backend/hardware commands).
  useEffect(() => {
    if (!isRunning || !run.route?.ok) return undefined;
    const steps = run.route.animationSteps;
    if (run.animIndex >= steps.length) {
      const doneTarget = run.targetId;
      const doneSource = run.source === 'local_drill' ? ' (local drill)' : '';
      setRun((prev) => ({ ...prev, status: 'COMPLETED', activeStepIndex: -1, reason: '' }));
      appendLog('ARRIVED', `Simulated rover arrived at ${doneTarget}${doneSource} at (${roverPose?.x}, ${roverPose?.y}) facing ${roverPose?.heading}.`);
      return undefined;
    }

    const action = steps[run.animIndex];
    stepTimerRef.current = setTimeout(() => {
      if (action.type === 'turn') {
        setRoverPose((prev) => (prev ? { ...prev, heading: action.to } : prev));
        appendLog('TURN', `Simulated ${action.label} at (${action.x}, ${action.y})`);
      } else {
        setRoverPose({ x: action.toX, y: action.toY, heading: action.heading });
        appendLog('MOVE', `Simulated ${action.lengthCm} cm ${headingName(action.direction)} to (${action.toX}, ${action.toY})`);
      }
      setRun((prev) => ({
        ...prev,
        animIndex: prev.animIndex + 1,
        activeStepIndex: action.stepIndex,
      }));
    }, STEP_DELAY_MS);

    return () => {
      if (stepTimerRef.current) {
        clearTimeout(stepTimerRef.current);
        stepTimerRef.current = null;
      }
    };
  }, [isRunning, run.animIndex, run.route, run.targetId, run.source, roverPose?.x, roverPose?.y, roverPose?.heading]);

  // Cleanup timer on unmount.
  useEffect(() => () => {
    if (stepTimerRef.current) clearTimeout(stepTimerRef.current);
  }, []);

  const applyTool = (x, y, overrideTool = tool) => {
    if (editsLocked) return;
    const key = cellKey(x, y);
    setMapNotice('');

    if (overrideTool === 'draw') {
      setMap((prev) => (prev.tiles.includes(key) ? prev : { ...prev, tiles: [...prev.tiles, key].sort() }));
      return;
    }
    if (overrideTool === 'erase') {
      setMap((prev) => ({ ...prev, tiles: prev.tiles.filter((k) => k !== key) }));
      return;
    }
    if (overrideTool === 'start') {
      const heading = roverPose?.heading || map.start?.heading || 'N';
      setMap((prev) => ({
        ...prev,
        tiles: prev.tiles.includes(key) ? prev.tiles : [...prev.tiles, key].sort(),
        start: { x, y, heading },
      }));
      setRoverPose({ x, y, heading });
      setRun({ status: 'IDLE', targetId: null, source: null, route: null, animIndex: 0, activeStepIndex: -1, reason: '' });
      return;
    }
    if (TARGET_IDS.includes(overrideTool)) {
      setMap((prev) => ({
        ...prev,
        tiles: prev.tiles.includes(key) ? prev.tiles : [...prev.tiles, key].sort(),
        targets: { ...prev.targets, [overrideTool]: { x, y } },
      }));
      setSelectedTarget(overrideTool);
    }
  };

  const handlePointerMove = (e) => {
    const activeTool = dragToolRef.current;
    if (!activeTool || editsLocked) return;
    const el = document.elementFromPoint?.(e.clientX, e.clientY);
    const cellEl = el?.closest?.('[data-grid-x]');
    if (!cellEl) return;
    const x = Number(cellEl.getAttribute('data-grid-x'));
    const y = Number(cellEl.getAttribute('data-grid-y'));
    if (Number.isInteger(x) && Number.isInteger(y)) {
      applyTool(x, y, activeTool);
    }
  };

  const handleHeadingChange = (heading) => {
    if (editsLocked || !HEADINGS.includes(heading)) return;
    setMap((prev) => (prev.start ? { ...prev, start: { ...prev.start, heading } } : prev));
    setRoverPose((prev) => (prev ? { ...prev, heading } : { x: 0, y: 0, heading }));
  };

  const handleSave = () => {
    if (editsLocked) return;
    const saved = saveGridMap(map);
    setMapNotice(saved.ok ? 'Saved local map (version 1) to this browser.' : saved.error);
  };

  const handleLoadExample = () => {
    if (editsLocked) return;
    const ex = createExampleMap();
    setMap(ex);
    setRoverPose({ ...ex.start });
    setSelectedTarget('N01');
    setRun({ status: 'IDLE', targetId: null, source: null, route: null, animIndex: 0, activeStepIndex: -1, reason: '' });
    setMapNotice('Loaded inverted-L example (30 cm forward, right 90°, 20 cm to N01).');
  };

  const handleResetMap = () => {
    if (editsLocked) return;
    const empty = createEmptyMap();
    setMap(empty);
    setRoverPose(null);
    setRun({ status: 'IDLE', targetId: null, source: null, route: null, animIndex: 0, activeStepIndex: -1, reason: '' });
    setMapNotice('Cleared map. Draw connected 10 cm tiles and place rover/targets.');
  };

  const handleResetRun = () => {
    if (stepTimerRef.current) {
      clearTimeout(stepTimerRef.current);
      stepTimerRef.current = null;
    }
    if (map.start) setRoverPose({ ...map.start });
    setRun({ status: 'IDLE', targetId: null, source: null, route: null, animIndex: 0, activeStepIndex: -1, reason: '' });
    appendLog('RESET', 'Simulated walkthrough reset to rover start pose.');
  };

  const dispatchFor = (targetId) => {
    if (isRunning || run.status === 'ABORTED') return;
    const entry = safety.offlineTargets.find((t) => t.id === targetId);
    if (!safety.canDispatch || !entry) return;
    const route = planRoute(map, roverPose, targetId);
    if (!route.ok) return;

    setExpanded(true);
    setSelectedTarget(targetId);
    setRun({
      status: 'RUNNING',
      targetId,
      source: entry.source,
      route,
      animIndex: 0,
      activeStepIndex: 0,
      reason: '',
    });
    const sourceLabel = entry.source === 'local_drill' ? 'LOCAL DRILL' : 'SIMULATED OFFLINE';
    appendLog(
      'DISPATCHED',
      `[${sourceLabel}] Started virtual walkthrough to ${targetId} (${route.lengthCm} cm, ${route.turnCount} turn${route.turnCount === 1 ? '' : 's'}). No hardware command sent.`,
    );
  };

  const dropoutForSelected = safety.offlineTargets.find((t) => t.id === selectedTarget) || safety.offlineTargets[0] || null;
  const dropoutTargetId = dropoutForSelected?.id || null;
  const dropoutRoute = useMemo(
    () => (dropoutTargetId ? planRoute(map, roverPose, dropoutTargetId) : null),
    [map, roverPose, dropoutTargetId],
  );
  const canClickDispatch =
    !isRunning &&
    run.status !== 'ABORTED' &&
    safety.canDispatch &&
    Boolean(dropoutForSelected) &&
    Boolean(dropoutRoute?.ok);

  const pathKeys = useMemo(() => {
    const s = new Set();
    if (displayedRoute?.ok) {
      for (const p of displayedRoute.path) s.add(cellKey(p.x, p.y));
    }
    return s;
  }, [displayedRoute]);

  const pathPoints = displayedRoute?.ok
    ? displayedRoute.path.map((p) => `${p.x * 100 + 50},${p.y * 100 + 50}`).join(' ')
    : '';

  return (
    <section className="route-planner" aria-labelledby={titleId}>
      <div className="rp-summary-bar">
        <div className="rp-summary-main">
          <div className="rp-title-line">
            <Route size={17} aria-hidden="true" />
            <h2 id={titleId}>Route planner</h2>
            <span className={`rp-mode-badge ${isPlanningOnly ? 'hw' : isSimulator ? 'sim' : 'off'}`}>
              {isPlanningOnly ? 'PLANNING ONLY' : isSimulator ? 'SIMULATION ONLY' : 'UNAVAILABLE'}
            </span>
            <span className="rp-loc-note">
              <LocateOff size={13} aria-hidden="true" />
              No live localization
            </span>
          </div>
          <p className="rp-compact-status">
            <strong>Simulated rover:</strong>{' '}
            {roverPose ? `(${roverPose.x}, ${roverPose.y}) facing ${roverPose.heading}` : 'Unplaced'}
            {' · '}
            <strong>Target:</strong> {selectedTarget}
            {' · '}
            {displayedRoute.ok
              ? `Planned ${displayedRoute.lengthCm} cm (${displayedRoute.turnCount} turn${displayedRoute.turnCount === 1 ? '' : 's'})`
              : displayedRoute.error}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          aria-expanded={expanded}
          aria-controls={expanded ? panelId : undefined}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? <ChevronUp /> : <ChevronDown />}
          {expanded ? 'Hide planner' : 'Open planner'}
        </Button>
      </div>

      {dropoutForSelected && (
        <div className={`rp-dropout-banner ${dropoutForSelected.source === 'local_drill' ? 'drill' : ''}`} role="status">
          <div className="rp-dropout-copy">
            <AlertTriangle size={16} aria-hidden="true" />
            <div>
              <strong>
                {dropoutForSelected.id} OFFLINE{' '}
                {dropoutForSelected.source === 'local_drill'
                  ? '— LOCAL SIM DRILL (NOT REAL TELEMETRY)'
                  : '— SIMULATED GATEWAY TELEMETRY'}
              </strong>
              <p>
                {dropoutRoute?.ok
                  ? `Planned route: ${dropoutRoute.steps.map((s) => s.label).join(' → ')} (${dropoutRoute.lengthCm} cm)`
                  : `Route blocked: ${dropoutRoute?.error || 'Check map'}`}
              </p>
              {safety.abortReason && <small className="rp-blocked-note">{safety.abortReason}</small>}
              {run.status === 'ABORTED' && (
                <small className="rp-blocked-note">Previous run stopped ({run.reason}). Reset run to restart deliberately.</small>
              )}
            </div>
          </div>
          <div className="rp-dropout-actions">
            {isRunning ? (
              <Button variant="destructive" size="sm" onClick={() => abortRun('Cancelled by operator')}>
                <OctagonX />
                Cancel walkthrough
              </Button>
            ) : run.status === 'ABORTED' ? (
              <Button variant="outline" size="sm" onClick={handleResetRun}>
                <RotateCcw />
                Reset run
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={!canClickDispatch}
                onClick={() => dispatchFor(dropoutForSelected.id)}
              >
                <Play />
                Dispatch simulated inspection
              </Button>
            )}
          </div>
        </div>
      )}

      {expanded && (
        <div id={panelId} className="rp-body">
          <div className="rp-toolbar" role="toolbar" aria-label="Grid map editing tools">
            <div className="rp-tool-group">
              {TOOLS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  className={tool === id ? 'active' : ''}
                  aria-pressed={tool === id}
                  disabled={editsLocked}
                  onClick={() => setTool(id)}
                >
                  <Icon size={14} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <div className="rp-select-group">
              <label>
                Heading
                <select
                  aria-label="Rover start heading"
                  value={roverPose?.heading || map.start?.heading || 'N'}
                  disabled={editsLocked}
                  onChange={(e) => handleHeadingChange(e.target.value)}
                >
                  {HEADINGS.map((h) => (
                    <option key={h} value={h}>
                      {h} ({headingName(h)})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Target node
                <select
                  aria-label="Route target node"
                  value={selectedTarget}
                  disabled={editsLocked}
                  onChange={(e) => setSelectedTarget(e.target.value)}
                >
                  {TARGET_IDS.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="rp-action-group">
              <Button variant="outline" size="sm" disabled={editsLocked} onClick={handleLoadExample}>
                Load example
              </Button>
              <Button variant="outline" size="sm" disabled={editsLocked} onClick={handleSave}>
                <Save />
                Save map
              </Button>
              <Button variant="outline" size="sm" disabled={editsLocked} onClick={handleResetMap}>
                <Trash2 />
                Reset map
              </Button>
            </div>
          </div>

          {mapNotice && <p className="rp-notice" role="status">{mapNotice}</p>}
          {editsLocked && <p className="rp-notice warn">Map editing is locked while the simulated walkthrough is running.</p>}

          <div className="rp-workspace">
            <div className="rp-grid-column">
              <div
                className="rp-grid-wrap"
                style={{ aspectRatio: `${map.width} / ${map.height}` }}
                onPointerMove={handlePointerMove}
              >
                <div
                  className="rp-grid"
                  role="grid"
                  aria-label={`${map.width} by ${map.height} grid map, ${CELL_SIZE_CM} cm square tiles`}
                  style={{
                    gridTemplateColumns: `repeat(${map.width}, minmax(0, 1fr))`,
                    gridTemplateRows: `repeat(${map.height}, minmax(0, 1fr))`,
                  }}
                >
                  {Array.from({ length: map.height }, (_, y) =>
                    Array.from({ length: map.width }, (_, x) => {
                      const key = cellKey(x, y);
                      const isTile = tileSet.has(key);
                      const isRover = roverPose && roverPose.x === x && roverPose.y === y;
                      const isN01 = map.targets.N01?.x === x && map.targets.N01?.y === y;
                      const isN02 = map.targets.N02?.x === x && map.targets.N02?.y === y;
                      const onPath = pathKeys.has(key);
                      const parts = [`Cell ${x},${y}`, isTile ? 'traversable' : 'blocked'];
                      if (isRover) parts.push(`simulated rover facing ${headingName(roverPose.heading)}`);
                      if (isN01) parts.push('N01 target');
                      if (isN02) parts.push('N02 target');
                      if (onPath && isTile) parts.push('on planned route');

                      return (
                        <button
                          key={key}
                          type="button"
                          role="gridcell"
                          data-grid-x={x}
                          data-grid-y={y}
                          disabled={editsLocked}
                          className={[
                            'rp-cell',
                            isTile ? 'tile' : 'void',
                            onPath ? 'on-path' : '',
                            isRover ? 'has-rover' : '',
                            tool === 'draw' || tool === 'erase' ? 'draggable' : '',
                          ].filter(Boolean).join(' ')}
                          aria-label={parts.join(', ')}
                          onPointerDown={(e) => {
                            if (editsLocked || (e.pointerType === 'mouse' && e.button !== 0)) return;
                            e.preventDefault();
                            if (tool === 'draw' || tool === 'erase') {
                              dragToolRef.current = tool;
                            }
                            applyTool(x, y, tool);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              applyTool(x, y, tool);
                            }
                          }}
                        >
                          {isN01 && <span className="rp-pin n01">N01</span>}
                          {isN02 && <span className="rp-pin n02">N02</span>}
                        </button>
                      );
                    }),
                  )}
                </div>

                <svg
                  className="rp-overlay"
                  viewBox={`0 0 ${map.width * 100} ${map.height * 100}`}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  {pathPoints && (
                    <polyline
                      points={pathPoints}
                      fill="none"
                      stroke="var(--primary)"
                      strokeWidth="12"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray={isRunning ? 'none' : '22 14'}
                    />
                  )}
                  {roverPose && (
                    <g
                      transform={`translate(${roverPose.x * 100 + 50}, ${roverPose.y * 100 + 50}) rotate(${HEADING_DEG[roverPose.heading]})`}
                    >
                      <polygon
                        points="0,-34 26,24 0,12 -26,24"
                        fill="var(--success)"
                        stroke="var(--background)"
                        strokeWidth="6"
                      />
                    </g>
                  )}
                </svg>
              </div>
              <p className="rp-grid-caption">
                Tap or drag in Draw/Erase mode. Only lit cells are traversable (10 cm per tile edge). North is up.
              </p>
            </div>

            <div className="rp-side-column">
              <div className="rp-triple-label">
                <div>
                  <span>PLANNED</span>
                  <strong>{displayedRoute.ok ? `${displayedRoute.lengthCm} cm` : 'Unavailable'}</strong>
                  <small>{displayedRoute.ok ? `${displayedRoute.edgeCount} edges · ${displayedRoute.turnCount} turn${displayedRoute.turnCount === 1 ? '' : 's'}` : displayedRoute.code}</small>
                </div>
                <div>
                  <span>SIMULATED</span>
                  <strong>{run.status}</strong>
                  <small>{roverPose ? `(${roverPose.x},${roverPose.y}) · ${roverPose.heading}` : 'Unplaced'}</small>
                </div>
                <div>
                  <span>ACTUAL</span>
                  <strong>No motion</strong>
                  <small>No hardware commands</small>
                </div>
              </div>

              <div className="rp-steps-box">
                <h3>Planned steps to {displayedRoute.ok ? displayedRoute.targetId : selectedTarget}</h3>
                {displayedRoute.ok ? (
                  <ol className="rp-steps-list">
                    {displayedRoute.steps.map((step, i) => {
                      const active = isRunning && run.activeStepIndex === i;
                      const done =
                        run.status === 'COMPLETED' && run.targetId === displayedRoute.targetId
                          ? true
                          : isRunning && run.activeStepIndex > i;
                      return (
                        <li key={`${i}-${step.label}`} className={active ? 'active' : done ? 'done' : ''}>
                          <span>{done ? '✓' : i + 1}</span>
                          <span>{step.label}</span>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p className="rp-error-text">{displayedRoute.error}</p>
                )}
              </div>

              <div className="rp-controls-box">
                <div className="rp-control-buttons">
                  {isRunning ? (
                    <Button variant="destructive" size="sm" onClick={() => abortRun('Cancelled by operator')}>
                      <OctagonX />
                      Cancel walkthrough
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        disabled={!canClickDispatch}
                        onClick={() => dropoutForSelected && dispatchFor(dropoutForSelected.id)}
                      >
                        <Play />
                        {dropoutForSelected ? `Simulate to ${dropoutForSelected.id}` : 'Awaiting offline node'}
                      </Button>
                      <Button variant="outline" size="sm" onClick={handleResetRun} disabled={!map.start}>
                        <RotateCcw />
                        {run.status === 'ABORTED' ? 'Reset run' : 'Reset rover to start'}
                      </Button>
                    </>
                  )}
                </div>
                {safety.abortReason && <p className="rp-hint warn">{safety.abortReason}</p>}
                {!safety.abortReason && !dropoutForSelected && (
                  <p className="rp-hint">
                    Dispatch appears automatically when a previously seen N01/N02 goes OFFLINE with a healthy gateway.
                  </p>
                )}

                {isSimulator && (
                  <div className="rp-drill-box">
                    <strong>Local drill (UI only — not real telemetry)</strong>
                    <div className="rp-drill-buttons">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isRunning || drillTarget === 'N01' || !safety.gatewayHealthy}
                        onClick={() => {
                          setDrillTarget('N01');
                          setSelectedTarget('N01');
                          appendLog('DRILL', 'Local UI drill enabled: treating N01 as offline.');
                        }}
                      >
                        Drill N01 offline
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isRunning || drillTarget === 'N02' || !safety.gatewayHealthy}
                        onClick={() => {
                          setDrillTarget('N02');
                          setSelectedTarget('N02');
                          appendLog('DRILL', 'Local UI drill enabled: treating N02 as offline.');
                        }}
                      >
                        Drill N02 offline
                      </Button>
                      {drillTarget && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isRunning}
                          onClick={() => {
                            setDrillTarget(null);
                            appendLog('DRILL', 'Cleared local offline drill.');
                          }}
                        >
                          Clear drill
                        </Button>
                      )}
                    </div>
                    <small>Or select Engineering → offline (~10 s) to test real simulated-gateway dropout.</small>
                  </div>
                )}
              </div>

              <div className="rp-log-box">
                <h3>Simulated local log</h3>
                {log.length === 0 ? (
                  <p className="rp-hint">No local walkthrough events yet.</p>
                ) : (
                  <ol>
                    {log.map((entry) => (
                      <li key={entry.id}>
                        <time>{entry.time}</time>
                        <code>{entry.kind}</code>
                        <span>{entry.message}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
