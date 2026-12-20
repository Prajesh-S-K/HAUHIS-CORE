// Deterministic 10 cm grid mapping, validated local persistence, and 4-neighbor BFS planner.
// Strictly planning/simulation only: never issues hardware commands or claims live localization.

export const GRID_MAP_VERSION = 1;
export const GRID_STORAGE_KEY = 'hauhis-grid-map-v1';
export const CELL_SIZE_CM = 10;
export const DEFAULT_WIDTH = 10;
export const DEFAULT_HEIGHT = 8;
export const TARGET_IDS = ['N01', 'N02'];
export const HEADINGS = ['N', 'E', 'S', 'W'];

const HEADING_VECTORS = {
  N: { dx: 0, dy: -1, name: 'north' },
  E: { dx: 1, dy: 0, name: 'east' },
  S: { dx: 0, dy: 1, name: 'south' },
  W: { dx: -1, dy: 0, name: 'west' },
};

const DIR_FROM_DELTA = {
  '0,-1': 'N',
  '1,0': 'E',
  '0,1': 'S',
  '-1,0': 'W',
};

export function cellKey(x, y) {
  return `${x},${y}`;
}

export function parseCellKey(key) {
  if (typeof key !== 'string') return null;
  const match = /^(\d+),(\d+)$/.exec(key);
  if (!match) return null;
  const x = Number(match[1]);
  const y = Number(match[2]);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  return { x, y };
}

export function inBounds(x, y, width, height) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height;
}

export function headingName(heading) {
  return HEADING_VECTORS[heading]?.name || 'unknown';
}

export function createEmptyMap(width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  return {
    version: GRID_MAP_VERSION,
    width,
    height,
    cellSizeCm: CELL_SIZE_CM,
    tiles: [],
    start: null,
    targets: { N01: null, N02: null },
  };
}

// Inverted-L example: start (2,5) facing N -> 3 up to (2,2) -> 2 right to N01 (4,2) = 30 cm, right 90°, 20 cm.
// Branch extends right/down to N02 (6,5) so both nodes are reachable along connected drawn tiles.
export function createExampleMap() {
  const tiles = [
    [2, 5], [2, 4], [2, 3], [2, 2],
    [3, 2], [4, 2],
    [5, 2], [6, 2],
    [6, 3], [6, 4], [6, 5],
  ].map(([x, y]) => cellKey(x, y)).sort();
  return {
    version: GRID_MAP_VERSION,
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
    cellSizeCm: CELL_SIZE_CM,
    tiles,
    start: { x: 2, y: 5, heading: 'N' },
    targets: {
      N01: { x: 4, y: 2 },
      N02: { x: 6, y: 5 },
    },
  };
}

export function validateGridMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Map data must be an object.' };
  }
  if (raw.version !== GRID_MAP_VERSION) {
    return { ok: false, error: `Unsupported map version: ${String(raw.version)}.` };
  }
  if (raw.cellSizeCm !== CELL_SIZE_CM) {
    return { ok: false, error: `Expected ${CELL_SIZE_CM} cm grid cells.` };
  }
  const { width, height } = raw;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 4 || width > 16 || height < 4 || height > 16) {
    return { ok: false, error: 'Grid dimensions must be integers between 4 and 16.' };
  }
  if (!Array.isArray(raw.tiles)) {
    return { ok: false, error: 'Tiles list must be an array.' };
  }
  const tileSet = new Set();
  for (const key of raw.tiles) {
    const pos = parseCellKey(key);
    if (!pos || !inBounds(pos.x, pos.y, width, height)) {
      return { ok: false, error: `Invalid or out-of-bounds tile: ${String(key)}.` };
    }
    tileSet.add(cellKey(pos.x, pos.y));
  }

  let start = null;
  if (raw.start != null) {
    if (
      typeof raw.start !== 'object' ||
      !inBounds(raw.start.x, raw.start.y, width, height) ||
      !HEADINGS.includes(raw.start.heading)
    ) {
      return { ok: false, error: 'Invalid rover start position or heading.' };
    }
    start = { x: raw.start.x, y: raw.start.y, heading: raw.start.heading };
  }

  if (!raw.targets || typeof raw.targets !== 'object' || Array.isArray(raw.targets)) {
    return { ok: false, error: 'Targets map is required.' };
  }
  const targets = {};
  for (const id of TARGET_IDS) {
    const t = raw.targets[id];
    if (t == null) {
      targets[id] = null;
    } else if (typeof t === 'object' && inBounds(t.x, t.y, width, height)) {
      targets[id] = { x: t.x, y: t.y };
    } else {
      return { ok: false, error: `Invalid target position for ${id}.` };
    }
  }

  return {
    ok: true,
    map: {
      version: GRID_MAP_VERSION,
      width,
      height,
      cellSizeCm: CELL_SIZE_CM,
      tiles: [...tileSet].sort(),
      start,
      targets,
    },
  };
}

export function loadGridMap(storage = typeof window !== 'undefined' ? window.localStorage : null) {
  if (!storage) return { map: createExampleMap(), source: 'example', error: '' };
  try {
    const rawText = storage.getItem(GRID_STORAGE_KEY);
    if (!rawText) return { map: createExampleMap(), source: 'example', error: '' };
    const parsed = JSON.parse(rawText);
    const checked = validateGridMap(parsed);
    if (!checked.ok) {
      return { map: createExampleMap(), source: 'example', error: `Saved map ignored: ${checked.error}` };
    }
    return { map: checked.map, source: 'saved', error: '' };
  } catch {
    return { map: createExampleMap(), source: 'example', error: 'Saved map could not be parsed; loaded example.' };
  }
}

export function saveGridMap(map, storage = typeof window !== 'undefined' ? window.localStorage : null) {
  const checked = validateGridMap(map);
  if (!checked.ok) return { ok: false, error: checked.error };
  if (!storage) return { ok: false, error: 'Browser storage unavailable.' };
  try {
    storage.setItem(GRID_STORAGE_KEY, JSON.stringify(checked.map));
    return { ok: true, map: checked.map };
  } catch {
    return { ok: false, error: 'Unable to save map to browser storage.' };
  }
}

export function describeTurn(fromHeading, toHeading) {
  const fromIdx = HEADINGS.indexOf(fromHeading);
  const toIdx = HEADINGS.indexOf(toHeading);
  const diff = (toIdx - fromIdx + 4) % 4;
  if (diff === 0) return null;
  if (diff === 1) return { type: 'turn', direction: 'RIGHT', degrees: 90, from: fromHeading, to: toHeading, label: 'Turn right 90°' };
  if (diff === 2) return { type: 'turn', direction: 'U_TURN', degrees: 180, from: fromHeading, to: toHeading, label: 'U-turn 180°' };
  return { type: 'turn', direction: 'LEFT', degrees: 90, from: fromHeading, to: toHeading, label: 'Turn left 90°' };
}

export function compressPath(path, startHeading) {
  const steps = [];
  const animationSteps = [];
  let heading = startHeading;
  let pendingMove = null;

  const flushMove = () => {
    if (pendingMove) {
      steps.push({
        type: 'move',
        direction: pendingMove.direction,
        cells: pendingMove.cells,
        lengthCm: pendingMove.cells * CELL_SIZE_CM,
        label: `Forward ${pendingMove.cells * CELL_SIZE_CM} cm`,
      });
      pendingMove = null;
    }
  };

  for (let i = 1; i < path.length; i += 1) {
    const prev = path[i - 1];
    const curr = path[i];
    const dir = DIR_FROM_DELTA[`${curr.x - prev.x},${curr.y - prev.y}`];
    if (!dir) continue;

    const turn = describeTurn(heading, dir);
    if (turn) {
      flushMove();
      const stepIndex = steps.length;
      steps.push(turn);
      animationSteps.push({ ...turn, x: prev.x, y: prev.y, heading: dir, stepIndex });
      heading = dir;
    }

    if (!pendingMove || pendingMove.direction !== dir) {
      flushMove();
      pendingMove = { direction: dir, cells: 0 };
    }
    const moveStepIndex = steps.length;
    pendingMove.cells += 1;
    animationSteps.push({
      type: 'step',
      direction: dir,
      fromX: prev.x,
      fromY: prev.y,
      toX: curr.x,
      toY: curr.y,
      heading: dir,
      lengthCm: CELL_SIZE_CM,
      label: `Move ${CELL_SIZE_CM} cm ${headingName(dir)}`,
      stepIndex: moveStepIndex,
    });
  }
  flushMove();

  return { steps, animationSteps, finalHeading: heading };
}

export function planRoute(map, fromPose, targetId) {
  const checked = validateGridMap(map);
  if (!checked.ok) {
    return { ok: false, code: 'INVALID_MAP', error: checked.error };
  }
  const valid = checked.map;
  if (!TARGET_IDS.includes(targetId)) {
    return { ok: false, code: 'INVALID_TARGET', error: `Unsupported target: ${String(targetId)}.` };
  }
  if (!fromPose || !inBounds(fromPose.x, fromPose.y, valid.width, valid.height) || !HEADINGS.includes(fromPose.heading)) {
    return { ok: false, code: 'MISSING_START', error: 'Set a valid rover start cell and heading first.' };
  }
  const target = valid.targets[targetId];
  if (!target) {
    return { ok: false, code: 'MISSING_TARGET', error: `Place ${targetId} on the grid first.` };
  }

  const tileSet = new Set(valid.tiles);
  const startKey = cellKey(fromPose.x, fromPose.y);
  const targetKey = cellKey(target.x, target.y);

  if (!tileSet.has(startKey)) {
    return { ok: false, code: 'START_NOT_TRAVERSABLE', error: 'Rover position must be on a drawn traversable tile.' };
  }
  if (!tileSet.has(targetKey)) {
    return { ok: false, code: 'TARGET_NOT_TRAVERSABLE', error: `${targetId} must be placed on a drawn traversable tile.` };
  }
  if (startKey === targetKey) {
    return { ok: false, code: 'ALREADY_THERE', error: `Simulated rover is already at ${targetId}.` };
  }

  // Deterministic 4-neighbor BFS: N, E, S, W order.
  const queue = [{ x: fromPose.x, y: fromPose.y }];
  const cameFrom = new Map([[startKey, null]]);
  let found = false;

  while (queue.length > 0) {
    const current = queue.shift();
    if (current.x === target.x && current.y === target.y) {
      found = true;
      break;
    }
    for (const dir of HEADINGS) {
      const { dx, dy } = HEADING_VECTORS[dir];
      const nx = current.x + dx;
      const ny = current.y + dy;
      const nKey = cellKey(nx, ny);
      if (!inBounds(nx, ny, valid.width, valid.height)) continue;
      if (!tileSet.has(nKey) || cameFrom.has(nKey)) continue;
      cameFrom.set(nKey, current);
      queue.push({ x: nx, y: ny });
    }
  }

  if (!found) {
    return { ok: false, code: 'DISCONNECTED', error: `No connected path from rover to ${targetId} on drawn tiles.` };
  }

  const path = [];
  let cursor = { x: target.x, y: target.y };
  while (cursor) {
    path.push(cursor);
    cursor = cameFrom.get(cellKey(cursor.x, cursor.y));
  }
  path.reverse();

  const { steps, animationSteps, finalHeading } = compressPath(path, fromPose.heading);
  const edgeCount = path.length - 1;
  const turnCount = steps.filter((s) => s.type === 'turn').length;

  return {
    ok: true,
    code: 'OK',
    targetId,
    path,
    edgeCount,
    lengthCm: edgeCount * CELL_SIZE_CM,
    turnCount,
    steps,
    animationSteps,
    finalHeading,
    finalPose: { x: target.x, y: target.y, heading: finalHeading },
  };
}

export function checkRoverSafetyBlock(state) {
  const rover = state?.devices?.R01;
  if (!rover) return '';
  const sensors = rover.sensors || {};
  const packet = rover.packet || {};
  if (typeof sensors.distance_cm === 'number' && Number.isFinite(sensors.distance_cm) && sensors.distance_cm <= 25) {
    return `Obstacle detected on R01 (${sensors.distance_cm} cm)`;
  }
  if (sensors.bumper === true) {
    return 'Rover bumper triggered on R01';
  }
  if (packet.mode === 'SAFE') {
    return 'Rover R01 reported SAFE mode';
  }
  if (Array.isArray(packet.flags) && packet.flags.length > 0) {
    return `Rover R01 fault flag: ${packet.flags.join(', ')}`;
  }
  return '';
}

export function evaluateGridSafety({
  state,
  connectionFailed,
  armed = false,
  previouslySeen = {},
  localDrillTarget = null,
  tabHidden = false,
}) {
  if (connectionFailed || !state) {
    return {
      canDispatch: false,
      abortReason: connectionFailed ? 'Backend API unavailable' : 'Waiting for backend state',
      mode: 'unknown',
      gatewayHealthy: false,
      offlineTargets: [],
      drillActive: false,
    };
  }
  const gatewayHealthy = state.gateway_connected === true;
  const offlineTargets = [];
  let drillActive = false;
  if (gatewayHealthy) {
    for (const id of TARGET_IDS) {
      const dev = state.devices?.[id];
      const seen = Boolean(previouslySeen[id] || dev?.received != null || dev?.age_s != null);
      if (seen && dev?.health === 'OFFLINE') {
        offlineTargets.push({ id, source: 'telemetry' });
      }
    }
    if (
      state.mode === 'simulator' &&
      localDrillTarget &&
      TARGET_IDS.includes(localDrillTarget) &&
      !offlineTargets.some((t) => t.id === localDrillTarget)
    ) {
      const dev = state.devices?.[localDrillTarget];
      const seen = Boolean(previouslySeen[localDrillTarget] || dev?.received != null || dev?.age_s != null);
      if (seen) {
        offlineTargets.push({ id: localDrillTarget, source: 'local_drill' });
        drillActive = true;
      }
    }
  }

  let abortReason = '';
  if (tabHidden) {
    abortReason = 'Browser tab hidden';
  } else if (state.mode === 'telemetry') {
    abortReason = 'LIVE S3 READ ONLY mode — planning only (simulated dispatch and drills disabled)';
  } else if (state.mode !== 'simulator') {
    abortReason = 'Hardware mode — planning only (simulated dispatch disabled)';
  } else if (!gatewayHealthy) {
    abortReason = 'Gateway G01 disconnected — downstream node status unknown';
  } else if (state.control?.emergency_latched) {
    abortReason = 'Emergency stop latched — reset latch in Rover operations before simulated dispatch';
  } else if (armed || state.control?.armed || state.control?.active_mission) {
    abortReason = 'Concurrent rover control or mission active';
  } else {
    abortReason = checkRoverSafetyBlock(state);
  }

  return {
    canDispatch: !abortReason && offlineTargets.length > 0,
    abortReason,
    mode: state.mode || 'unknown',
    gatewayHealthy,
    offlineTargets,
    drillActive,
  };
}
