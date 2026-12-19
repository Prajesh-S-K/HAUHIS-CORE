# Verification record — 18 December 2026

This records the original implementation milestone. For the subsequent graphite/teal UI, component dependencies and latest UI/browser checks, see [UI_REDESIGN.md](UI_REDESIGN.md).

## Automated backend and integration tests

Command from the project root:

```sh
.venv/bin/python -m pytest tests -q
```

Actual result: **59 passed, 1 warning**, approximately 3.7 seconds. The remaining warning is the installed Starlette test client's deprecation notice for its httpx integration; tests complete successfully. No additional client dependency was added just to suppress that notice.

Coverage includes:

- Strict identities, version, sequences, validity booleans, finite/ranged sensors, missing data, nullable bumper, omitted valid.bumper, explicit invalid bumper and deferred co_raw.
- Distinct-sample persistence, transient rejection, severe single-sensor escalation, multi-modality risk, fixed geometry correlation, confidence separation and stale hazard preservation.
- SQLite rollback, transactional event/cursor deduplication, gateway and device boot scopes, retired boot replay, out-of-order packets without freshness renewal, cursor gaps, buffer overflow, restart reporting and persisted recovery.
- Buffered observation age, impossible gateway receipt-time quarantine and validated graph gaps.
- Initial lock, explicit arm, expiring MOVE, TTL cap, no synthetic heartbeats, operator timeout, manual deadman, stale/unsafe rover gating, emergency latch and priority over queued motion.
- Authorized bounded missions, abort without auto-resume, explicit new inspection recommendation, matched execution acknowledgements, terminal completion and harmless late virtual heartbeats.
- Incident resolution rules, multipart image size/signature checks, generated storage paths, image hash/id deduplication, incident/mission association and reports.
- Same-origin checks, hardware-mode opt-in and keys with a fake transport, simulator-only endpoint separation, API documentation and WebSocket disconnect behavior.
- A real scheduled ASGI integration test drives the virtual inspection via actual operator WebSocket frames, observes COMPLETED, requests the virtual camera, receives its multipart PNG upload and verifies the evidence link.

Every test uses temporary databases. Test setup forces simulator defaults, diverts import-time application storage to a temporary directory, and patches both network HTTP transport implementations to fail if a test attempts an external request. The hardware authorization test replaces its transport with a memory fake. **No live motion or physical gateway traffic was sent during tests.**

## Frontend production build

Command:

```sh
cd frontend
npm run build
```

Actual result: **success**, Vite 6.4.1, 23 transformed modules, about 0.38 seconds. Generated assets:

- `dist/index.html`: 0.41 kB
- CSS: 5.88 kB (1.95 kB gzip)
- JavaScript: 210.34 kB (66.17 kB gzip)

React 19.2.0 and React DOM 19.2.0. Native SVG handles charts and the schematic map, so no external plotting or map runtime is required. Package lock is included; Python direct dependencies and the full tested environment are pinned separately.

## Local running application and browser check

Started Uvicorn on **127.0.0.1:8000**, mode **simulator**. Checked the production React page with the in-app browser:

- Correct isolated-simulator label, connected gateway and independently displayed device health.
- Live validated sensor history and selectable sensor channels; layout inspected at the browser's narrow viewport.
- Sustained hazard produced a WARNING, separate risk/confidence and unique incident/mission IDs.
- Explicit reset and arm established a real operator WebSocket connection.
- Observed fail-safe aborts during development, retained their audit history, repaired polling/freshness and virtual completion-heartbeat races, and added regression tests.
- Final browser inspection **MSN-9deac17c24fd completed**, linked to **INC-689a161b927d**.
- Automatic camera request uploaded **IMG-50d5dff17e09**, shown as **SIMULATED CAMERA FIXTURE**, with timeline entries CAMERA_REQUESTED and IMAGE_ATTACHED and stored SHA-256.
- Emergency stop was deliberately applied after verification. No movement authorization remains. The local simulator is left running for review; the default simulator database contains synthetic verification history, including preserved aborts and gateway restarts. Its persisted data-loss banner is expected evidence of those restart/overflow checks, not an active hardware connection.

## Remaining limitations

- Physical ESP32 firmware, real sensor packets, camera encoding, electrical interlocks, stopping distance, local motor watchdog and radio/network timing have **not** been tested. Hardware remains opt-in and needs deliberate operator authorization.
- Browser/server loops provide scheduling targets, not hard real-time guarantees. The gateway/rover must independently expire MOVE at 300 ms and mission/operator authority within 1 s. No software running on the laptop can guarantee physical stop after network loss.
- The map uses configured fixed-node geometry. The rover has **no verified localization**; only the bounded timed demonstration route is supported.
- Gas and displacement channels, risk/confidence indices and synthetic images are demonstration evidence, not calibrated accident probabilities or field validation.
- Image checks validate signatures/size and association, not full codec correctness or image understanding. Failed/unavailable evidence remains visible; it cannot resolve an incident.
- One process/one operator. HTTP and shared keys assume a trusted isolated laboratory network; no multi-user identity, TLS termination or production security certification is claimed.
- Disk retention/archival is manual; raw event/telemetry/audit history grows over time. The mock is a deterministic integration aid, not a faithful RF/electromechanical model.

No remote repository was configured or pushed. A new local Git repository was initialized in the reported project directory; source files remain uncommitted for review.
