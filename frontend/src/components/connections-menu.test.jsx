import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectionsMenu } from './connections-menu';

const SIM_STATE = {
  mode: 'simulator',
  gateway_connected: true,
  gateway: { boot: 'gw-sim', cursor: 42, received: Date.now() / 1000 - 0.2 },
  data_loss: false,
  rules: { stale_s: 3, offline_s: 10 },
  devices: {
    N01: { health: 'OK', age_s: 0.3, faults: [], packet: { simulated: true } },
    N02: { health: 'OK', age_s: 0.4, faults: [], packet: { simulated: true } },
    R01: { health: 'FAULT', age_s: 0.2, faults: ['co_raw'], packet: { simulated: true } },
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ConnectionsMenu', () => {
  it('opens read-only responsive details for G01, R01, N01 and N02 without extra polling', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const user = userEvent.setup();
    render(
      <header>
        <ConnectionsMenu core={{ state: SIM_STATE, connectionFailed: false }} />
      </header>,
    );

    const trigger = screen.getByRole('button', { name: /Connections 4\/4/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const dialog = screen.getByRole('dialog', { name: 'Connections' });
    expect(dialog).toBeVisible();
    for (const id of ['G01', 'R01', 'N01', 'N02']) {
      expect(dialog).toHaveTextContent(id);
    }
    expect(dialog).toHaveTextContent('In-process simulator');
    expect(dialog).toHaveTextContent('Via gateway G01 (simulated)');
    expect(dialog).toHaveTextContent('Fault');
    expect(dialog).toHaveTextContent('CO sensor deferred/unavailable');
    expect(dialog).toHaveTextContent('No pairing or controls');
    expect(dialog.textContent).not.toMatch(/wi-?fi|bluetooth/i);
    // Only the Close button exists inside the read-only panel.
    expect(dialog.querySelectorAll('button')).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('closes on Escape and returns focus to the trigger button', async () => {
    const user = userEvent.setup();
    render(
      <header>
        <ConnectionsMenu core={{ state: SIM_STATE, connectionFailed: false }} />
      </header>,
    );

    const trigger = screen.getByRole('button', { name: /Connections 4\/4/ });
    await user.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Connections' })).toBeVisible();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Connections' })).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('closes on outside pointerdown and via close button', async () => {
    const user = userEvent.setup();
    render(
      <div>
        <header>
          <ConnectionsMenu core={{ state: SIM_STATE, connectionFailed: false }} />
        </header>
        <button>Outside target</button>
      </div>,
    );

    const trigger = screen.getByRole('button', { name: /Connections 4\/4/ });
    await user.click(trigger);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside target' }));
    expect(screen.queryByRole('dialog', { name: 'Connections' })).toBeNull();

    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: 'Close connections' }));
    expect(screen.queryByRole('dialog', { name: 'Connections' })).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('shows unavailable state with no green or stale count on API failure', async () => {
    const user = userEvent.setup();
    render(
      <header>
        <ConnectionsMenu core={{ state: SIM_STATE, connectionFailed: true }} />
      </header>,
    );

    const trigger = screen.getByRole('button', { name: /Connections —\/4/ });
    expect(trigger).toHaveClass('tone-error');
    expect(trigger).not.toHaveClass('tone-ok');
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Connections' });
    expect(dialog).toHaveTextContent('API unavailable');
    expect(dialog).toHaveTextContent('No cached link count is treated as live.');
  });

  it('updates on gateway loss and recovery with downstream marked Unknown', async () => {
    const { rerender } = render(
      <header>
        <ConnectionsMenu core={{ state: SIM_STATE, connectionFailed: false }} />
      </header>,
    );
    expect(screen.getByRole('button', { name: /Connections 4\/4/ })).toBeVisible();

    const lost = { ...SIM_STATE, gateway_connected: false, gateway: { boot: 'gw-sim', cursor: 42, received: Date.now() / 1000 - 15 } };
    rerender(
      <header>
        <ConnectionsMenu core={{ state: lost, connectionFailed: false }} />
      </header>,
    );
    const trigger = screen.getByRole('button', { name: /Connections 0\/4/ });
    expect(trigger).toHaveClass('tone-error');
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Connections' });
    expect(dialog).toHaveTextContent('Gateway G01 offline');
    expect(dialog).toHaveTextContent('Unknown');

    rerender(
      <header>
        <ConnectionsMenu core={{ state: SIM_STATE, connectionFailed: false }} />
      </header>,
    );
    expect(screen.getByRole('button', { name: /Connections 4\/4/ })).toBeVisible();
  });
});
