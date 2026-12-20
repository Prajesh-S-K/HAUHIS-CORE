# HAUHIS-CORE

**Testing the ESP32-S3?** Open the [Antigravity test guide and report template](docs/S3_TEST.md) first.

Offline laboratory command centre for two fixed monitoring nodes, an ESP32-S3 gateway, a rover and an independent camera. FastAPI + SQLite + React/Vite. Seven deterministic intelligence modules; no paid services, cloud inference, map tiles or runtime internet dependency.

## Run locally

1. Install [Python 3.11+](https://www.python.org/downloads/) and [Node.js 22+ with npm](https://nodejs.org/). Open a new terminal.
2. Choose **Code → Download ZIP** on GitHub, extract it and open a terminal in the folder containing `start.py`. Alternatively run `git clone --branch test/s3-telemetry https://github.com/Prajesh-S-K/HAUHIS-CORE.git` and `cd HAUHIS-CORE`.
3. Run **`py start.py` on Windows** or **`python3 start.py` on macOS/Linux**. The first run needs internet to install dependencies and build the dashboard.
4. Open [the dashboard](http://127.0.0.1:8000). Keep the terminal open. Stop with Ctrl+C. Repeat the same command to restart offline. Add `--setup` after updates to reinstall and rebuild.

## Test the gateway and rover

The launcher defaults to the simulated gateway and rover. Check [live state](http://127.0.0.1:8000/api/v1/state) for `"mode":"simulator"`, then follow the [demo](#try-an-integrated-demonstration). Check that releasing a direction stops the virtual rover and that emergency stop blocks further movement.

For physical tests, see [hardware setup](#real-hardware-mode--deliberate-opt-in) and the [gateway protocol](docs/PROTOCOL.md). Device firmware is separate. Verify telemetry with motor power disconnected before any movement test.

If port 8000 is busy, stop the previous server. On Linux, install your distribution’s Python venv package if environment creation fails.

## Live S3 read-only telemetry mode (`HAUHIS_MODE=telemetry`)

Use this mode when connecting to the ESP32-S3 gateway for **read-only** observation of `N01` and `N02` without enabling rover control, incidents, or simulated data.

- **macOS / Linux:** `python3 start.py --telemetry`
- **Windows:** `py start.py --telemetry`
- **Manual:** `HAUHIS_MODE=telemetry HAUHIS_DATA_DIR=data/telemetry .venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000`
- **Dashboard:** <http://127.0.0.1:8000> (API state: <http://127.0.0.1:8000/api/v1/state>).
- **Gateway default URL:** `http://192.168.4.1` (override only via `HAUHIS_GATEWAY_URL` for local testing).
- **Separate database:** `data/telemetry/core.sqlite3` (never mixes with `data/simulator` or `data/hardware`).
- **Behavior:** Polls **`GET /latest/N01` and `GET /latest/N02` concurrently every 1 s**. Expects `node_id` `NODE_01`/`NODE_02`, integer `packet`, `dht_valid`, `temperature_c`, `humidity_percent` (mapped to `humidity_pct`), `mq2_raw` (mapped to `gas_raw` and `mq2_raw`), `potentiometer_raw`, `mpu_valid`, and `accel_g` / `gyro_dps` `{x, y, z}`. Keeps 120 samples per node for `GET /api/v1/history/N01` and `/N02`.
- **Safety:** Strictly **read-only** — blocks all `POST`/`PUT`/`PATCH`/`DELETE` routes (including `/api/v1/control/stop`, reset, arm, config, scenario, and uploads) with HTTP `403`, closes `/api/v1/control/ws` with `1008`, never sends gateway POSTs, marks `R01`/`R01-CAM` `UNAVAILABLE`, suppresses risk/incidents, and sets the Route planner to planning-only with local drills hidden.
- **Troubleshooting:**
  - *Gateway unreachable:* Confirm your laptop can reach `http://192.168.4.1/latest/N01` and `/latest/N02` on the gateway network; if all polls fail with network errors, `gateway_connected` reports `false`.
  - *Gateway reachable but node `STALE` or `OFFLINE`:* Identical repeated `packet` payloads do not refresh freshness (past 3 s = `STALE`, past 10 s = `OFFLINE`). Check node power/link or inspect `last_error` in **Devices & sensors** for identity/JSON/HTTP errors.
  - *`FAULT` on `N01`/`N02`:* Link is fresh, but `dht_valid` / `mpu_valid` is `false` or a value is missing/non-finite (`dht`, `mpu`, `mq2_raw`, `potentiometer_raw`).
  - *`403` on control/config actions:* Expected in `LIVE S3 READ ONLY` mode; restart with `python3 start.py` to return to simulator mode.
  - *Port 8000 busy:* Stop the existing server on port 8000 before starting telemetry mode.

## Manual installation

From the repository root on macOS or Linux run the following commands.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-lock.txt
cd frontend
npm ci
npm run build
cd ..
HAUHIS_MODE=simulator .venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000>. API documentation: <http://127.0.0.1:8000/docs>.

The build is served by FastAPI on the same origin. All application assets are bundled locally. `HAUHIS_MODE` defaults to `simulator`, which uses an in-process HTTP ASGI transport. It cannot send network commands to the physical gateway. Simulator and hardware databases are separate (`data/simulator` and `data/hardware`). Override storage using `HAUHIS_DATA_DIR`.

Frontend development, if needed (second terminal):

```sh
cd frontend
npm run dev
```

The Vite proxy forwards `/api` including WebSockets to port 8000. Use the production build for demonstrations. Browser timers can be throttled, and developer refreshes intentionally disconnect and disarm control.

## Try an integrated demonstration

1. Open Engineering → **hazard**. After at least two seconds and three distinct observations, the system creates an explainable WARNING incident and a mission awaiting authorization. **severe** demonstrates an immediate single-channel CRITICAL rule.
2. Review the separate risk and confidence indices, sensor readings, fixed node map, explanations and incident history. Raw gas responses and potentiometer displacement emulation are not calibrated physical hazard measurements.
3. Select **Reset latch**, then **Authorize operator**. No motion occurs on reset or arm.
4. Select **Authorize bounded inspection**. This explicitly authorizes the fixed `ROUTE_A` timed demonstration, at 20% speed, with an eight-second hard upper bound. Stay in the active browser. Actual operator messages arrive every 200 ms; no background server process invents them.
5. The virtual rover completes its 1.5-second demonstration, reports its acknowledgement, and the core requests an image from `R01-CAM`. A procedural PNG is uploaded through the same multipart API and linked to the mission and incident. Select the incident to see its timeline, report and **SIMULATED CAMERA FIXTURE**. This is synthetic evidence, not a real camera photo.
6. Manual controls require holding a pointer on a direction. The browser sends a MOVE every 100 ms, each with a 300 ms lifetime. Release/cancel/lost capture, tab blur/hide, page exit, socket disconnect, explicit stop or timeout stops and disarms. Select Authorize operator again before another movement. Emergency stop stays latched until deliberate reset.
7. Select **offline** during a hazard: after 3 seconds node health becomes stale and after 10 seconds offline. The previous hazard remains; confidence decreases. **fault**, **obstacle**, **restart** and **overflow** exercise other failure paths. Restart also revokes control and requires reset/authorization again.
8. Select **normal**, wait for fresh valid normal node data, then open the incident and **Confirm resolution**. Resolution rejects stale/faulty/current abnormal or pending anomalous evidence and active inspections. It closes the incident and cancels an unstarted recommendation. Inspections and recovery alone never close incidents.

The simulator publishes fixed-node/camera observations at 1 Hz and rover telemetry at 5 Hz. Gateway polling targets 500 ms. It runs independently of the browser and never generates operator heartbeats.

## Seven intelligence modules

| Module | File | Behavior |
| --- | --- | --- |
| C-A01 Data validation & health | `backend/agents/validation.py` | Identity/version/sequence checks, finite/ranged values and validity flags; missing values stay null; independent data health |
| C-A02 Anomaly detection | `backend/agents/anomaly.py` | Baseline deviations, distinct sample counts, receipt-time persistence and continuity; device boot changes reset accumulation |
| C-A03 Sensor fusion & spatial correlation | `backend/agents/fusion.py` | Registered fixed-node geometry, proximity/time windows, corroborating and non-supporting healthy nodes |
| C-A04 Risk assessment | `backend/agents/risk.py` | NORMAL/WATCH/WARNING/CRITICAL, IMU axes treated as one modality; single severe channel can escalate |
| C-A05 Confidence & explainability | `backend/agents/confidence.py` | Independent evidence index and readable reasons/limitations; stale/faulty evidence limits confidence |
| C-A06 Incident & inspection | `backend/agents/incident.py` | Unique incidents, one open incident per zone, proposed missions; never authorizes movement |
| C-A07 Evidence & reporting | `backend/agents/evidence.py` | Stored telemetry assessments, command/ack evidence, image hashes, timelines and downloadable JSON reports |

SQLite stores events, device telemetry, rules, anomaly memory, assessments, incidents, missions, commands, image metadata and audit history. Telemetry insertion, duplicate rejection, assessment changes and gateway cursor advancement commit in the same transaction. Invalid individual packets are quarantined in audit and do not stall the cursor. A malformed envelope rolls back the whole batch. No motion outbox is replayed on restart. Running missions become ABORTED on server restart.

## Demonstration settings

Configurable through Engineering or validated `PUT /api/v1/config`. Baselines are explicit manual settings; the system does not silently learn from hazardous data. Full baseline/delta maps are required when changing those maps. Rules and audit history persist; changing rules resets persistence accumulation and keeps existing incident latches.

| Sensor | Baseline | Absolute departure threshold |
| --- | ---: | ---: |
| gas_deviation_pct | 0 | 30 percentage points |
| temperature_c | 25 | 12 °C |
| humidity_pct | 50 | 30 percentage points |
| roll_deg / pitch_deg | 0 | 5 degrees |
| vibration_rms_g | 0 | 0.15 g |
| displacement_pct | 18 | 15 percentage points |

Default persistence: at least 2 seconds AND 3 distinct samples, no gap over 3 seconds. Severe indication: 3 times the departure threshold. Spatial support: registered same-zone nodes within 3 m, evidence window 5 seconds. These values are illustrative laboratory settings and have no validated accident-probability meaning. Snapshot refreshes and duplicate packets do not increase persistence counts. Old buffered data is aged using gateway receipt uptime and current gateway uptime, rather than being relabelled fresh on retrieval.

Risk: 0 NORMAL, 40 WATCH for a persistent single modality, 75 WARNING for multiple supporting modalities, 95 CRITICAL for a severe indication. Nearby-node evidence affects confidence independently. Confidence is a bounded heuristic using data availability, supporting observations, persistence, correlation and conflicting evidence; see the small C-A05 implementation for the exact arithmetic. Hazards latch until operator resolution.

Map positions are configured N01=(2,2), N02=(4,2) metres. The displayed course is schematic. No encoders, GPS, SLAM or verified rover localization is claimed. `ROUTE_A` is bounded timed motion, not arbitrary coordinate navigation. No user-supplied unbounded routes are accepted.

## Real hardware mode — deliberate opt-in

Do this only after matching the protocol with the firmware developers and testing the local motor watchdog, bumper/obstacle handling and physical cutoff. This project has not been connected to or tested on the actual rover. The software is an educational laboratory prototype, not a certified mine-safety system.

Join the isolated HAUHIS_MVP network and configure the laptop's reserved address as **192.168.4.100**. Gateway remains **192.168.4.1:80**. Do not use simulator mode for physical control. Use a single server worker: controller leases are process-local. Set unique keys in the terminal environment; do not commit them. The gateway firmware must implement the corresponding Bearer token authorization.

```sh
export HAUHIS_MODE=hardware
export HAUHIS_ENABLE_HARDWARE=YES
# Set HAUHIS_GATEWAY_TOKEN, HAUHIS_OPERATOR_KEY and HAUHIS_CAMERA_KEY
# to your own nonempty secrets in this terminal, using your normal secret workflow.
.venv/bin/python -m uvicorn backend.app:app --host 192.168.4.100 --port 8000 --workers 1
```

The process refuses hardware mode if enablement or any key is missing. Browse <http://192.168.4.100:8000>, enter the operator key for reset/arm/configuration/resolution, deliberately reset both latches and authorize control. Camera uploads use `X-Camera-Key`; outgoing gateway requests use `Authorization: Bearer …`. Sessions are short lived, single owner and never put in a URL. Emergency stop does not require a key. Same-origin checks reject cross-origin HTTP/WS requests. This is intended for a trusted isolated lab LAN; HTTP does not provide transport encryption or a multi-user identity system.

`MOVE` lifetime is at most 300 ms, refreshed by actual browser held-input messages every 100 ms. Mission heartbeat is 200 ms with a 1 s operator timeout. No server, simulator or gateway may refresh motion authority on behalf of a disconnected operator. Stop/disconnect invalidates the operator session; reconnection never resumes motion. Commands are not retried after uncertain delivery. Stop revokes authorization before waiting on a pending send; queued movement rechecks the session generation. Gateway errors, fresh unsafe rover observations or missing rover telemetry revoke motion; send failure leaves an audit record. A failed stop delivery relies on the independently implemented gateway/rover watchdogs; the laptop cannot physically guarantee a halt over a broken network.

Motion requires fresh R01 telemetry (≤1 second), a valid distance over 25 cm, `bumper: false`, and no reported rover SAFE/fault flags. `bumper: null` or invalid bumper data is accepted as telemetry but blocks movement. Legacy `bumper: false` without `valid.bumper` is compatible. An explicitly false `valid.bumper` overrides the reading. The unpowered experimental MQ-7 (`co_raw: null`, `valid.co: false`) is displayed as unavailable and does not itself block the obstacle/bumper motion gate.

See `docs/PROTOCOL.md` for exact wire fields and extensions that need firmware agreement.

## Verification

```sh
.venv/bin/python -m pytest tests -q
cd frontend
npm run build
```

All tests use temporary databases plus memory/ASGI transports, including hardware-mode authorization tests. No test can send live motor commands. Read `docs/TEST_RESULTS.md` for actual results and remaining limits.

Source references used for framework behavior: [FastAPI multipart uploads](https://fastapi.tiangolo.com/tutorial/request-files/), [SQLite transaction semantics](https://www.sqlite.org/lang_transaction.html), [Vite guide](https://vite.dev/guide/). They are development references; the running application does not fetch them.

After an aborted or completed inspection, open the incident and select **Recommend new inspection** to create a fresh proposal; reset/arm/authorization remain separate deliberate actions. The included verification database contains synthetic history with earlier aborts and gateway restarts. Its latched hazard and data-loss history are deliberately preserved.

## Underground operations console

The dashboard now uses adapted **shadcn/ui** components, **Lucide** icons and **Recharts**, with locally bundled Tailwind styles and Fira fonts. The mineral green, chalk and ochre console replaces the earlier graphite/teal design. Use the sun, moon and monitor buttons in the top bar for Light, Dark and System themes. The preference is saved locally. The left sidebar collapses on desktop; on narrow screens, open it with the menu button.

**Overview** leads with the configured monitoring plan and active incident evidence, followed by the device register and sensor trends. Risk and confidence remain separate demonstration scores. **Devices & sensors** includes selectable graph channels, baseline/departure lines, timestamps, unavailable-data gaps and channel health. **Rover operations** retains explicit reset, authorization, held driving, bounded inspection and stop controls. **Incident history** supports searchable records, camera evidence, export and resolution; its selected report refreshes automatically. **Engineering** retains scenarios, rules and gateway diagnostics. Navigation away from rover operations disarms control.

UI tests: `cd frontend && npm test`. UI check details: [docs/OPERATIONS_CONSOLE.md](docs/OPERATIONS_CONSOLE.md). Dependency/component licences: [frontend/THIRD_PARTY_NOTICES.md](frontend/THIRD_PARTY_NOTICES.md).

## Comparing sensors and tracing an inspection

In Overview or Devices & sensors, choose a device, a primary sensor and **Compare sensor**. Both graphs share timestamps and show separate scales. Red vertical lines indicate incident openings within the visible history. Select Single sensor to return.

In Rover operations, the latest mission shows recorded milestones. An inspection can complete before a camera image arrives. In Incident history, select an incident and choose **Trace evidence**. The drawer shows the detection explanation, the nearest stored readings at or before detection for contributing nodes, and the images linked to each mission. These readings provide context and may differ from the exact samples that triggered persistence. Escape closes the drawer. The emergency control stays above it. Motion is bundled locally and respects reduced motion.

Verified with 22 frontend tests, 59 backend tests and a production build. Safety checks use simulated transports only.

## Exploring the monitoring plan and archive

On Overview select a sensor layer, use Zoom in and the directional buttons, or select a fixed node. Its small trend uses up to 40 recent observations. Compare N01 and N02 shows the latest values and health for the chosen channel. Online describes the device, while Contributing identifies a node involved in the current assessment. The plan is schematic.

The seven buttons under How the console reached its decision show the live assessment and rules. For historical evidence use Incident history → select a record → Replay incident. Scrub, play, step or select a milestone to see recorded details. Replay reads up to 180 samples per fixed node between 30 seconds before and 60 seconds after opening, plus later incident milestones. Playback uses a fixed interval per record, not real elapsed time. Miniature traces use independent scales and break across gaps over three seconds. Full acknowledgements remain in the original timeline. Replay never authorizes or sends movement commands.

Verification for this update included 24 frontend and 60 backend tests and a production build. The simulator browser check opened the saved image milestone and verified its ID against the incident gallery.

## Operator workspace and simulator guide

- Open **Find** with Cmd+K or Ctrl+K to jump to a page, device, sensor or incident. Search cannot issue rover commands.
- On Overview, pin up to six sensor channels. Adjust **Map width** on wide screens. These settings stay in this browser. Focus on the map, trends or decision panel and use **Full overview** to restore the layout.
- In simulator mode choose **Start guide**. Observe normal readings, choose **Simulate hazard**, wait for an incident and inspect its decision. The guide never starts a mission. Use the usual operator and route authorizations in Rover operations and stay there until the mission finishes. Disarm before continuing to the report and camera evidence. Choose **Restore readings** and verify recovery before resolving the incident. Ending the guide leaves the current scenario unchanged.
- Sound starts off. Enable it for a test tone and alerts. **Exhibition** requests full screen and uses an in-page layout if the browser declines. Use **Exit exhibition** to return.
