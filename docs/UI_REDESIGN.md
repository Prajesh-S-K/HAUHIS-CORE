# Graphite & teal dashboard redesign

Implemented 18 December 2026 in the existing HAUHIS-CORE frontend. All existing backend Python files were verified against SHA-256 hashes taken before the redesign; none changed. Existing SQLite history and camera evidence were preserved.

## Design and components

- Dark theme: graphite #0B1119, cards #121D28, text #E4EDF2 and teal #2DD4BF.
- Light theme: background #F8FAFC, white cards, text #0F172A and teal #0F766E.
- Light / Dark / System controls persist the choice in local storage. An early theme initializer avoids a wrong-theme flash. System mode follows subsequent operating-system theme changes; invalid/unavailable saved preferences fall back safely.
- Collapsible desktop sidebar and mobile navigation drawer: Overview, Devices & sensors, Rover operations, Incident history and Engineering. Hash links preserve back/forward navigation. Closed mobile navigation is inert.
- Device cards show identity, role, source health, last receipt age, relevant reading and unavailable-channel count. Selected devices feed the graph and channel-health panel.
- Actual shadcn/ui Button/Card source patterns were adapted to JSX with local style tokens. Radix Slot, class-variance-authority, clsx and tailwind-merge support these components. Lucide supplies consistent SVG icons, and Tailwind compiles local styles.
- Recharts provides responsive sensor graphs, timestamps, hover inspection, fixed percentage axes, baseline/departure references, min/max summaries and a latest-observations table. Invalid readings remain null; communication gaps are explicitly broken. Stale/offline history is marked as last-known data.
- The incident workspace includes search/status filters, report export, manual resolution, explicit new inspection recommendations, image previews, multipart simulator uploads and an automatically refreshing evidence/timeline view.
- All assets and dependencies are bundled locally; no CDN, remote font, cloud API or runtime internet dependency was added.

Full component and dependency notices, including the adapted shadcn MIT notice, are in `frontend/THIRD_PARTY_NOTICES.md`. Direct versions and transitive dependencies are locked in `frontend/package-lock.json`.

## Preserved safety behavior

The existing API and controller contract remain intact. The frontend retains 500 ms state polling, 100 ms held MOVE refresh with 300 ms TTL, 200 ms operator heartbeats while focused, and stop/disarm on release, pointer cancellation, lost capture, blur, hidden tab, disconnect and emergency stop. Navigation away from rover control also disarms deliberately; changing theme does not reconnect or authorize the rover. Emergency stop stays in the header on every screen and mobile size. Reset and arm do not generate movement.

Only the isolated simulator was used for browser checks. No hardware mode was enabled and no physical rover command was sent.

## Automated checks

From `frontend/`:

```sh
npm test
npm run build
```

UI suite: **15 passing tests**. These exercise theme persistence/fallback, independent transport/error status, stale graph labelling, null and communication-gap handling, graph scale selection, sidebar/device/sensor selection, scenario injection, configuration updates, image evidence, resolution, explicit authorization, MOVE refresh/TTL, release stop, emergency stop and navigation disarm. Network requests and WebSockets are mocked in UI tests.

Existing backend suite: **59 passing tests**, one existing Starlette/httpx test-client deprecation warning. Network transports remain blocked in those tests.

Production build succeeds. Recharts is split into its own chart bundle. Vite emits informational warnings that Lucide's `use client` directives are ignored in this client-only application; they do not prevent the build.

## Running-browser checks

Verified the production application at http://127.0.0.1:8000:

- Dark and light theme appearance; dark preference persisted across reload.
- Desktop sidebar and graphs at 1440 px, mobile menu/cards/graphs at 390 px. Document width equalled viewport width at both sizes; no horizontal page overflow observed. Temporary viewport overrides were reset afterward.
- Existing incident INC-689a161b927d and its earlier history remained available.
- Manual held FORWARD in the virtual rover stopped and disarmed on release.
- After deliberate reauthorization, virtual mission **MSN-23748fa30c72** completed and automatically attached **IMG-894bf9077ab4** to the existing incident. Both the old and new camera images remained available.
- Browser console reported no errors during this inspection.
- Emergency stop was applied after verification. The simulator is left running on Overview with the latch active.

Physical firmware interoperability and hard real-time timing retain the limitations documented in README.md and PROTOCOL.md. This redesign does not establish verified localization or calibrated hazard probabilities.
