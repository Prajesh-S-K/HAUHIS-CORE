import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoutePlanner } from './route-planner';
import { GRID_STORAGE_KEY } from '../lib/grid-routes';

function makeState(overrides = {}) {
  return {
    mode: 'simulator',
    gateway_connected: true,
    control: { emergency_latched: false, armed: false, active_mission: null },
    devices: {
      N01: { health: 'OK', age_s: 0.3, received: 1000, sensors: {}, faults: [] },
      N02: { health: 'OK', age_s: 0.4, received: 1000, sensors: {}, faults: [] },
      R01: { health: 'FAULT', age_s: 0.2, received: 1000, sensors: { distance_cm: 100, bumper: false }, packet: { mode: 'IDLE', flags: [] } },
    },
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('RoutePlanner', () => {
  it('opens from compact summary, shows inverted-L route and explicit planned/simulated/actual labels', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const user = userEvent.setup();
    render(<RoutePlanner core={{ state: makeState(), connectionFailed: false, armed: false }} />);

    expect(screen.getByText('SIMULATION ONLY')).toBeVisible();
    expect(screen.getByText('No live localization')).toBeVisible();
    expect(screen.getByText(/Planned 50 cm \(1 turn\)/)).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Open planner' }));
    expect(screen.getByText('Forward 30 cm')).toBeVisible();
    expect(screen.getByText('Turn right 90°')).toBeVisible();
    expect(screen.getByText('Forward 20 cm')).toBeVisible();
    expect(screen.getByText('PLANNED')).toBeVisible();
    expect(screen.getByText('SIMULATED')).toBeVisible();
    expect(screen.getByText('ACTUAL')).toBeVisible();
    expect(screen.getByText('No hardware commands')).toBeVisible();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('draws/erases cells via keyboard and saves versioned map locally', async () => {
    const user = userEvent.setup();
    render(<RoutePlanner core={{ state: makeState(), connectionFailed: false, armed: false }} />);
    await user.click(screen.getByRole('button', { name: 'Open planner' }));

    const cell = screen.getByRole('gridcell', { name: /Cell 0,0, blocked/ });
    cell.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('gridcell', { name: /Cell 0,0, traversable/ })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Save map' }));
    expect(screen.getByText(/Saved local map \(version 1\)/)).toBeVisible();
    const saved = JSON.parse(localStorage.getItem(GRID_STORAGE_KEY));
    expect(saved.version).toBe(1);
    expect(saved.tiles).toContain('0,0');
  });

  it('runs isolated simulated walkthrough on local drill, locks edits, arrives, and never calls fetch', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(<RoutePlanner core={{ state: makeState(), connectionFailed: false, armed: false }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open planner' }));
    fireEvent.click(screen.getByRole('button', { name: 'Drill N01 offline' }));
    expect(screen.getByText(/LOCAL SIM DRILL \(NOT REAL TELEMETRY\)/)).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Dispatch simulated inspection' }));
    expect(screen.getByText(/Map editing is locked/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Draw' })).toBeDisabled();

    // 6 atomic actions (3 moves + 1 turn + 2 moves) * 320 ms + completion tick.
    for (let i = 0; i < 8; i += 1) {
      act(() => {
        vi.advanceTimersByTime(350);
      });
    }

    expect(screen.getByText('COMPLETED')).toBeVisible();
    expect(screen.getByText(/Simulated rover arrived at N01 \(local drill\) at \(4, 2\) facing E/)).toBeVisible();
    expect(screen.getAllByText(/Simulated rover is already at N01/).length).toBeGreaterThanOrEqual(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('halts active walkthrough on emergency latch or obstacle and requires deliberate reset', () => {
    vi.useFakeTimers();
    const okState = makeState();
    const { rerender } = render(<RoutePlanner core={{ state: okState, connectionFailed: false, armed: false }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open planner' }));
    fireEvent.click(screen.getByRole('button', { name: 'Drill N01 offline' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dispatch simulated inspection' }));

    act(() => {
      vi.advanceTimersByTime(350);
    });

    const latchedState = makeState({ control: { emergency_latched: true, armed: false, active_mission: null } });
    rerender(<RoutePlanner core={{ state: latchedState, connectionFailed: false, armed: false }} />);

    expect(screen.getAllByText('ABORTED').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Emergency stop latched/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: 'Reset run' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Dispatch simulated inspection' })).toBeNull();
  });

  it('auto-surfaces real previously-seen OFFLINE node with healthy gateway', () => {
    const s = makeState();
    s.devices.N01 = { health: 'OFFLINE', age_s: 12, received: 990, sensors: {}, faults: [] };
    render(<RoutePlanner core={{ state: s, connectionFailed: false, armed: false }} />);
    expect(screen.getByText(/N01 OFFLINE — SIMULATED GATEWAY TELEMETRY/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Dispatch simulated inspection' })).toBeEnabled();
  });

  it('keeps hardware mode strictly planning-only with no drill or dispatch', async () => {
    const user = userEvent.setup();
    const hw = makeState({ mode: 'hardware' });
    hw.devices.N01 = { health: 'OFFLINE', age_s: 12, received: 990, sensors: {}, faults: [] };
    render(<RoutePlanner core={{ state: hw, connectionFailed: false, armed: false }} />);

    expect(screen.getByText('PLANNING ONLY')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Dispatch simulated inspection' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Open planner' }));
    expect(screen.queryByRole('button', { name: 'Drill N01 offline' })).toBeNull();
  });

  it('guards LIVE S3 READ ONLY mode as planning-only with no drills or dispatch', async () => {
    const user = userEvent.setup();
    const s3 = makeState({ mode: 'telemetry', read_only: true });
    s3.devices.N01 = { health: 'OFFLINE', age_s: 12, received: 990, sensors: {}, faults: [] };
    render(<RoutePlanner core={{ state: s3, connectionFailed: false, armed: false }} />);

    expect(screen.getByText('PLANNING ONLY')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Dispatch simulated inspection' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Open planner' }));
    expect(screen.queryByRole('button', { name: 'Drill N01 offline' })).toBeNull();
    expect(screen.getAllByText(/LIVE S3 READ ONLY mode — planning only/).length).toBeGreaterThanOrEqual(1);
  });
});
