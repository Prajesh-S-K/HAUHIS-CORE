# Grid Route Planner & Simulated Inspection Walkthrough

> **Notice (Vishwakarma Stage 3 team):** This feature is **strictly planning and isolated client-side simulation only**. It **never** sends `MOVE`, `START_MISSION`, or any other hardware command, never disables existing safety latches, and does **not** claim live rover localization. Four motors are reported wired; physical integration has not been verified, and simulation cannot prove hardware performance or mine safety.

## What It Does

1. **Compact Overview Route Planner (`frontend/src/components/route-planner.jsx`):**
   - Expandable directly from **Overview** on desktop and mobile while keeping the existing **Connections** menu, zone plan, and **EMERGENCY STOP** button intact.
   - Grid represents **`10 × 8` square tiles at `10 cm` per tile edge** (North is up).
   - **Tools:** `Draw` (tap/drag), `Erase` (tap/drag), `Set rover` + `Heading` (`N`/`E`/`S`/`W`), `Place N01`, `Place N02`. Keyboard activation (`Enter`/`Space`) works on every cell.
   - **Only drawn tiles are traversable.** Undrawn cells are treated as blocked.
   - **Versioned persistence (`hauhis-grid-map-v1` in `localStorage`):** `Save map` validates schema version (`1`), bounds (`4..16`), cell size (`10 cm`), tile keys, headings, and targets before saving; corrupt or outdated stored maps safely fall back to the built-in example with a status notice.
   - **`Load example`:** Loads the inverted-L corridor (`(2,5)` facing North → 3 up to `(2,2)` → 2 right to `N01 (4,2)` = **`Forward 30 cm`, `Turn right 90°`, `Forward 20 cm`**) with an extension branch to `N02 (6,5)`.
   - **`Reset map`:** Clears all drawn tiles, rover pose, and targets.

2. **Deterministic 4-Neighbor BFS (`frontend/src/lib/grid-routes.js`):**
   - Searches strictly in `N, E, S, W` order across drawn traversable tiles only.
   - Compresses consecutive edges into straight distances (`10 cm` per edge) and explicit turns (`Turn left 90°`, `Turn right 90°`, `U-turn 180°`).
   - Rejects invalid maps, missing start/target, off-map start/target, disconnected paths, and `ALREADY_THERE`.

3. **Offline Dropout Detection & Isolated Simulated Walkthrough:**
   - Reuses existing `core.state` and `core.connectionFailed` with **zero extra polling**.
   - Surfaces a target + planned route banner automatically when a **previously seen** `N01` or `N02` reports `OFFLINE` while `gateway_connected` is `true`.
   - Never triggers on initial unknown (never-seen nodes), `STALE` readings, global gateway disconnect, or backend API failure.
   - **Exercising dropout in simulator mode:**
     - Real simulated-gateway dropout: use **Engineering → `offline`** (wait ~10 s for `N01`/`N02` to transition to `OFFLINE` while `G01` stays healthy).
     - Single-node quick drill: click **`Drill N01 offline`** or **`Drill N02 offline`** inside the planner (explicitly labeled **`LOCAL SIM DRILL — NOT REAL TELEMETRY`**; UI-only and never touches the backend).
   - **One-click simulated dispatch safety gates:** Requires `simulator` mode, healthy API & gateway, emergency stop latch reset (via **Rover operations → Reset latch**), no concurrent armed/mission control, no `R01` obstacle/bumper/SAFE/flag condition, visible browser tab, offline/drilled target, valid route, and idle state (no duplicate dispatch).
   - **Hardware mode:** **Planning only** — simulated dispatch and local drills are disabled.
   - **Travel locks & auto-stop:** Editing is locked while running. Cancelling or hitting an emergency latch, disconnect, obstacle, hidden tab, concurrent control, or invalid route immediately stops the walkthrough (`ABORTED`), logs the reason, and requires deliberate **`Reset run`** before restarting.
   - **Labels:** Side-by-side **`PLANNED`** (BFS steps/distance), **`SIMULATED`** (local virtual rover pose/status), and **`ACTUAL`** (`No motion · No hardware commands`).

## Limitations

- **No live localization:** The displayed rover triangle tracks only the local simulated grid walkthrough and does not reflect real rover encoders, odometry, SLAM, or physical position.
- **No hardware execution:** Planned routes cannot be sent to `R01` or `G01` over the network or WebSocket.
- **Single-zone local map:** Grid geometry is stored per browser in `localStorage` (`hauhis-grid-map-v1`) and is not synchronized with the backend SQLite database or `rules.nodes` meter coordinates.
- **Timed animation only:** Step playback (`~320 ms` per turn or `10 cm` step) illustrates sequence order and does not model motor acceleration, wheel slip, battery sag, turning radius, or radio latency.
- **Pre-existing `missions.detail` status drift** remains out of scope for this task.
