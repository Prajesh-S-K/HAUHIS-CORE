import { describe, it, expect } from 'vitest';
import {
  GRID_STORAGE_KEY,
  cellKey,
  createEmptyMap,
  createExampleMap,
  evaluateGridSafety,
  loadGridMap,
  planRoute,
  saveGridMap,
  validateGridMap,
} from './grid-routes';

function makeStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

describe('grid-routes BFS and validation', () => {
  it('plans inverted L: 3 up then 2 right = 30 cm, right 90°, 20 cm facing north', () => {
    const map = createExampleMap();
    const route = planRoute(map, map.start, 'N01');
    expect(route.ok).toBe(true);
    expect(route.edgeCount).toBe(5);
    expect(route.lengthCm).toBe(50);
    expect(route.turnCount).toBe(1);
    expect(route.finalHeading).toBe('E');
    expect(route.finalPose).toEqual({ x: 4, y: 2, heading: 'E' });
    expect(route.steps.map((s) => s.label)).toEqual([
      'Forward 30 cm',
      'Turn right 90°',
      'Forward 20 cm',
    ]);
  });

  it('compresses left 90° and U-turn 180° turns accurately', () => {
    const map = {
      ...createEmptyMap(),
      tiles: [cellKey(2, 5), cellKey(2, 4), cellKey(1, 4)],
      start: { x: 2, y: 5, heading: 'S' },
      targets: { N01: { x: 1, y: 4 }, N02: null },
    };
    const route = planRoute(map, map.start, 'N01');
    expect(route.ok).toBe(true);
    expect(route.steps.map((s) => s.label)).toEqual([
      'U-turn 180°',
      'Forward 10 cm',
      'Turn left 90°',
      'Forward 10 cm',
    ]);
    expect(route.turnCount).toBe(2);
    expect(route.finalHeading).toBe('W');
  });

  it('only traverses drawn cells and refuses diagonal or undrawn shortcuts', () => {
    const map = createExampleMap();
    // Disconnect the corner cell (2,2).
    map.tiles = map.tiles.filter((k) => k !== cellKey(2, 2));
    const route = planRoute(map, map.start, 'N01');
    expect(route.ok).toBe(false);
    expect(route.code).toBe('DISCONNECTED');
  });

  it('rejects missing start, missing target, off-map cells, already there, and invalid maps', () => {
    const ex = createExampleMap();
    expect(planRoute(ex, null, 'N01').code).toBe('MISSING_START');
    expect(planRoute({ ...ex, targets: { N01: null, N02: null } }, ex.start, 'N01').code).toBe('MISSING_TARGET');
    expect(planRoute(ex, { x: 0, y: 0, heading: 'N' }, 'N01').code).toBe('START_NOT_TRAVERSABLE');
    expect(planRoute({ ...ex, targets: { N01: { x: 0, y: 0 }, N02: null } }, ex.start, 'N01').code).toBe('TARGET_NOT_TRAVERSABLE');
    expect(planRoute(ex, { x: 4, y: 2, heading: 'N' }, 'N01').code).toBe('ALREADY_THERE');
    expect(planRoute({ version: 99 }, ex.start, 'N01').code).toBe('INVALID_MAP');
  });

  it('validates and persists versioned maps safely in storage', () => {
    const storage = makeStorage();
    const ex = createExampleMap();
    expect(saveGridMap(ex, storage).ok).toBe(true);
    const loaded = loadGridMap(storage);
    expect(loaded.source).toBe('saved');
    expect(loaded.map).toEqual(ex);
    expect(loaded.error).toBe('');

    storage.setItem(GRID_STORAGE_KEY, '{broken json');
    const broken = loadGridMap(storage);
    expect(broken.source).toBe('example');
    expect(broken.error).toMatch(/could not be parsed/);

    storage.setItem(GRID_STORAGE_KEY, JSON.stringify({ ...ex, version: 2 }));
    const outdated = loadGridMap(storage);
    expect(outdated.source).toBe('example');
    expect(outdated.error).toMatch(/Unsupported map version/);

    expect(validateGridMap({ ...ex, cellSizeCm: 20 }).ok).toBe(false);
    expect(validateGridMap({ ...ex, tiles: ['99,99'] }).ok).toBe(false);
    expect(validateGridMap({ ...ex, start: { x: 2, y: 5, heading: 'NE' } }).ok).toBe(false);
  });
});

describe('evaluateGridSafety', () => {
  function simState(overrides = {}) {
    return {
      mode: 'simulator',
      gateway_connected: true,
      control: { emergency_latched: false, armed: false, active_mission: null },
      devices: {
        N01: { health: 'OFFLINE', age_s: 12, received: 1000, sensors: {}, faults: [] },
        N02: { health: 'OK', age_s: 0.3, received: 1012, sensors: {}, faults: [] },
        R01: { health: 'FAULT', age_s: 0.2, received: 1012, sensors: { distance_cm: 100, bumper: false }, packet: { mode: 'IDLE', flags: [] } },
      },
      ...overrides,
    };
  }

  it('allows simulated dispatch only when previously seen node goes OFFLINE with healthy gateway', () => {
    const res = evaluateGridSafety({ state: simState(), connectionFailed: false, previouslySeen: { N01: true } });
    expect(res.canDispatch).toBe(true);
    expect(res.offlineTargets).toEqual([{ id: 'N01', source: 'telemetry' }]);
  });

  it('never launches on initial unknown, stale, global disconnect, or API failure', () => {
    const neverSeen = simState();
    neverSeen.devices.N01 = { health: 'OFFLINE', age_s: null, sensors: {}, faults: ['no telemetry'] };
    expect(evaluateGridSafety({ state: neverSeen, connectionFailed: false, previouslySeen: {} }).canDispatch).toBe(false);

    const stale = simState();
    stale.devices.N01.health = 'STALE';
    expect(evaluateGridSafety({ state: stale, connectionFailed: false, previouslySeen: { N01: true } }).offlineTargets).toEqual([]);

    expect(evaluateGridSafety({ state: simState({ gateway_connected: false }), connectionFailed: false, previouslySeen: { N01: true } }).canDispatch).toBe(false);
    expect(evaluateGridSafety({ state: simState(), connectionFailed: true, previouslySeen: { N01: true } }).canDispatch).toBe(false);
  });

  it('surfaces offline target but blocks dispatch on emergency latch, concurrent control, obstacle, hidden tab, or hardware mode', () => {
    const latched = evaluateGridSafety({ state: simState({ control: { emergency_latched: true } }), connectionFailed: false, previouslySeen: { N01: true } });
    expect(latched.offlineTargets).toEqual([{ id: 'N01', source: 'telemetry' }]);
    expect(latched.canDispatch).toBe(false);
    expect(latched.abortReason).toMatch(/Emergency stop latched/);

    expect(evaluateGridSafety({ state: simState(), connectionFailed: false, armed: true, previouslySeen: { N01: true } }).canDispatch).toBe(false);
    expect(evaluateGridSafety({ state: simState(), connectionFailed: false, tabHidden: true, previouslySeen: { N01: true } }).canDispatch).toBe(false);

    const obstacle = simState();
    obstacle.devices.R01.sensors.distance_cm = 18;
    expect(evaluateGridSafety({ state: obstacle, connectionFailed: false, previouslySeen: { N01: true } }).abortReason).toMatch(/Obstacle/);

    const hw = simState({ mode: 'hardware' });
    const hwRes = evaluateGridSafety({ state: hw, connectionFailed: false, previouslySeen: { N01: true }, localDrillTarget: 'N02' });
    expect(hwRes.canDispatch).toBe(false);
    expect(hwRes.drillActive).toBe(false);
    expect(hwRes.abortReason).toMatch(/Hardware mode/);
  });

  it('supports explicit local drill only in simulator mode with healthy gateway', () => {
    const s = simState();
    s.devices.N01.health = 'OK';
    const drilled = evaluateGridSafety({ state: s, connectionFailed: false, previouslySeen: { N01: true }, localDrillTarget: 'N01' });
    expect(drilled.canDispatch).toBe(true);
    expect(drilled.drillActive).toBe(true);
    expect(drilled.offlineTargets).toEqual([{ id: 'N01', source: 'local_drill' }]);
  });
});
