import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Cable, X } from 'lucide-react';
import { Button } from './ui/button';
import { buildConnections } from '../lib/connections';

export function ConnectionsMenu({ core }) {
  const [open, setOpen] = useState(false);
  const [topOffset, setTopOffset] = useState(76);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  const panelId = useId();
  const titleId = useId();

  const model = buildConnections(core.state, core.connectionFailed);

  useEffect(() => {
    if (!open) return;
    const updateOffset = () => {
      const header = triggerRef.current?.closest('header');
      if (header) {
        const rect = header.getBoundingClientRect();
        setTopOffset(Math.max(52, Math.round(rect.bottom + 6)));
      }
    };
    updateOffset();
    closeRef.current?.focus();

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (e) => {
      if (
        panelRef.current &&
        !panelRef.current.contains(e.target) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', updateOffset);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', updateOffset);
    };
  }, [open]);

  const dismiss = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const countText = model.freshCount == null ? `—/${model.total}` : `${model.freshCount}/${model.total}`;
  const ariaLabel = `${model.buttonLabel}, ${model.summary}${model.simulated ? ', simulated' : ''}`;

  return (
    <div className="connections-menu">
      <Button
        ref={triggerRef}
        variant="outline"
        className={`connections-trigger tone-${model.tone}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="connections-dot" aria-hidden="true" />
        <span className="connections-label-text">Connections </span>
        <span className="connections-count">{countText}</span>
        {model.faultCount > 0 && !model.apiFailed && (
          <AlertTriangle className="connections-fault-icon" aria-hidden="true" />
        )}
      </Button>

      {open && (
        <section
          ref={panelRef}
          id={panelId}
          className="connections-panel"
          style={{ top: `${topOffset}px`, maxHeight: `calc(100dvh - ${topOffset + 12}px)` }}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
        >
          <div className="connections-header">
            <div>
              <div className="connections-title-row">
                <Cable size={16} aria-hidden="true" />
                <h2 id={titleId}>Connections</h2>
                <span className={`connections-mode-tag ${model.apiFailed ? 'error' : model.simulated ? 'sim' : 'hw'}`}>
                  {model.modeLabel}
                </span>
              </div>
              <p className={`connections-summary tone-${model.tone}`}>{model.summary}</p>
            </div>
            <Button ref={closeRef} variant="ghost" size="icon" aria-label="Close connections" onClick={dismiss}>
              <X />
            </Button>
          </div>

          {model.dataLoss && !model.apiFailed && (
            <div className="connections-alert" role="status">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>Gateway data loss recorded in database.</span>
            </div>
          )}

          <ul className="connections-list">
            {model.items.map((item) => (
              <li key={item.id} className={`connections-row status-border-${item.status.toLowerCase()}`}>
                <div className="connections-row-top">
                  <div className="connections-device">
                    <strong>{item.id}</strong>
                    <span>{item.name}</span>
                  </div>
                  <div className="connections-badges">
                    <span className={`status-badge status-${item.status.toLowerCase()}`}>
                      <span className="status-dot" />
                      {item.statusLabel}
                    </span>
                    {item.fault && (
                      <span className="status-badge status-fault">
                        <span className="status-dot" />
                        Fault
                      </span>
                    )}
                    {item.simulated && <span className="connections-sim-tag">Simulated</span>}
                  </div>
                </div>
                <dl className="connections-meta">
                  <div>
                    <dt>Last seen</dt>
                    <dd>{item.lastSeen}</dd>
                  </div>
                  <div>
                    <dt>Transport</dt>
                    <dd>{item.transport}</dd>
                  </div>
                </dl>
                {item.note && <p className="connections-note">{item.note}</p>}
              </li>
            ))}
          </ul>

          <p className="connections-footer">
            Read-only link status from existing state poll. No pairing or controls. Simulator labels do not verify physical radio or hardware links.
          </p>
        </section>
      )}
    </div>
  );
}
