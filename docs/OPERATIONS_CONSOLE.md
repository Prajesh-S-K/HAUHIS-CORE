# Underground operations console

Implemented 18 December 2026. Mineral green, chalk and ochre with flat joins, an authored strata mark, local Fira Sans for interface text and Fira Code for telemetry/IDs. Dark, light and system themes retain local preference. Fonts and dashboard assets work offline after installation/build.

## Product behavior

Overview pairs configured fixed-node geometry with the current incident and evidence. Select either node on the keyboard-accessible schematic or in the device register to inspect its graph. The tunnel outline is illustrative; rover position and route are unverified. Health, unavailable channels, stale observations, separate demo risk/confidence, mission authorization and camera association remain explicit. Devices, Rover operations, Incident history and Engineering retain their prior functions.

Safety handling remains in the unchanged core hook and backend: held MOVE refresh 100 ms / TTL at most 300 ms, mission heartbeat 200 ms / timeout 1 s, disarm on release/blur/hidden/disconnect/navigation, emergency-stop priority, deliberate reset/authorization and no auto-resume. The mobile drawer includes its own emergency button while the main workspace is inert. The backend's 17 Python files and frontend use-core.js match the pre-redesign backup byte for byte.

## Actual verification

- Backend: 59 tests passed (one existing Starlette/httpx deprecation warning).
- Frontend: 18 tests passed, including map keyboard selection, direct evidence navigation, mobile emergency/Escape handling and existing fail-closed control tests.
- Vite production build succeeded (existing Lucide use-client bundling notices only).
- Browser: isolated simulator hazard produced INC-3bd44b41dc51; deliberate reset and operator authorization enabled a 250 ms manual hold. Release visibly returned Motion locked. Reauthorization and bounded inspection completed MSN-2456c2158431. Incident report contained IMG-111597396acb, labelled SIMULATED CAMERA FIXTURE and associated with that mission; timeline included authorization, camera request and image attachment. Emergency stop was latched after checking.
- Browser widths: 1440, 768, 390, 375 CSS px; no document overflow at the three smaller widths. Both themes captured. Mobile Escape restored the workspace, and drawer emergency control was accessible. Browser console returned no errors.
- Final independent design review: disposition ship following the responsive-map correction; tablet empty space and phone microprint resolved. Design tokens and component guidance saved in DESIGN.md and .impeccable/design.json.

No physical hardware was contacted. Automated checks and the simulator do not establish physical stopping performance, calibrated hazard probabilities or verified localization. This pass is not a full assistive-technology certification. The preview is stopped after review.

## Start locally

From the project directory, after setup:

```sh
HAUHIS_MODE=simulator .venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000. For a clean install and frontend rebuild, follow README.md. Stop the process with Ctrl+C.
