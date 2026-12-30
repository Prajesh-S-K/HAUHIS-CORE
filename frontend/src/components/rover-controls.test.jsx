import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { RoverControls } from './rover-controls';

function makeCore(stateOverrides = {}) {
  return {
    state: {
      mode: 'simulator',
      control: { emergency_latched: true },
      missions: [],
      ...stateOverrides,
    },
    armed: false,
    operatorKey: '',
    setOperatorKey: vi.fn(),
    act: vi.fn(),
    api: vi.fn(),
    arm: vi.fn(),
    stop: vi.fn(),
    command: vi.fn(),
    held: { current: null },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('RoverControls live hotspot rover entry', () => {
  it('shows a same-tab /rover-v2/ link only when manual-rover config returns enabled: true and keeps simulator controls separate', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ enabled: true }),
    });

    render(<RoverControls core={makeCore()} />);

    const link = await screen.findByRole('link', { name: /Open live rover controller/i });
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/manual-rover/config',
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(link).toHaveAttribute('href', '/rover-v2/');
    expect(link).not.toHaveAttribute('target', '_blank');
    expect(screen.getByText(/Manual driving & supervised timed sequences/i)).toBeVisible();
    expect(screen.getByText(/Separate from simulator controls/i)).toBeVisible();
    // Existing simulator motion controls stay locked and separate.
    expect(screen.getByRole('button', { name: 'Hold FORWARD' })).toBeDisabled();
  });

  it('hides the /rover-v2/ link when config returns enabled: false', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ enabled: false }),
    });

    render(<RoverControls core={makeCore()} />);

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('link', { name: /Open live rover controller/i })).toBeNull();
    expect(screen.queryByText(/Live hotspot rover/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Hold FORWARD' })).toBeDisabled();
  });

  it('hides the /rover-v2/ link on non-boolean enabled, HTTP error, or fetch rejection', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({ enabled: 'true' }),
    });
    const { unmount } = render(<RoverControls core={makeCore()} />);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('link', { name: /Open live rover controller/i })).toBeNull();
    unmount();

    fetchSpy.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({ enabled: true }) });
    const view2 = render(<RoverControls core={makeCore()} />);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('link', { name: /Open live rover controller/i })).toBeNull();
    view2.unmount();

    fetchSpy.mockRejectedValueOnce(new Error('network error'));
    render(<RoverControls core={makeCore()} />);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('link', { name: /Open live rover controller/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Hold FORWARD' })).toBeDisabled();
  });

  it('does not fetch manual-rover config or show the link in read-only telemetry mode', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    render(<RoverControls core={makeCore({ mode: 'telemetry' })} />);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByText('Rover operations unavailable')).toBeVisible();
    expect(screen.queryByRole('link', { name: /Open live rover controller/i })).toBeNull();
  });
});
