# Integration contract

This document describes the dashboard’s gateway and rover interface. Verify each endpoint and safety behavior against the installed firmware before connecting devices.

## Preserved network and strings

- G01: `http://192.168.4.1:80`, C01: `http://192.168.4.100:8000`.
- Gateway events: `GET /api/v1/events?after=501`.
- Commands: `POST /api/v1/commands`.
- Existing gateway endpoint names retained in mock: telemetry, events, devices, commands, commands/R01, commands/R01-CAM, ack, alarm, status under `/api/v1`.
- IDs N01, N02, G01, C01, R01, R01-CAM; protocol `v: 1`; `node_telemetry`, `rover_telemetry`, `camera_heartbeat`, `hazard_assessment`, `inspection_mission`, `command`.
- `NORMAL`, `WATCH`, `WARNING`, `CRITICAL`, `AWAITING_AUTHORIZATION`, `ENVIRONMENTAL_INSPECTION`, `CAPTURE_IMAGE`, `START_MISSION`, `MOVE`, `STOP`, `EMERGENCY_STOP`, `DEMO_RULES_V1`.
- Poll every 500 ms target, held MOVE refresh every 100 ms, TTL ≤300 ms, mission/operator heartbeat every 200 ms, timeout 1 s. These are event-loop/browser targets rather than hard real-time timing guarantees. Rover independent watchdogs are mandatory.

## Gateway event envelope

```json
{
  "v": 1,
  "gateway_id": "G01",
  "gateway_boot_id": "g01b39",
  "next_cursor": 501,
  "data_loss": false,
  "events": [{
    "cursor": 501,
    "received_uptime_ms": 125120,
    "payload": {
      "v": 1,
      "type": "node_telemetry",
      "device_id": "N01",
      "boot_id": "a71f02",
      "zone_id": "ZONE_A",
      "seq": 125,
      "uptime_ms": 125000,
      "sensors": {
        "gas_raw": 1450,
        "gas_deviation_pct": 12.5,
        "temperature_c": 29.5,
        "humidity_pct": 65.2,
        "roll_deg": 1.2,
        "pitch_deg": 0.8,
        "vibration_rms_g": 0.045,
        "displacement_pct": 18.0
      },
      "valid": {"gas": true, "dht": true, "imu": true, "displacement": true},
      "flags": [],
      "local_state": "NORMAL"
    }
  }]
}
```

Events must be sorted with unique positive cursors. `next_cursor` equals the final returned event cursor; empty pages leave the cursor unchanged. An empty page that unexpectedly advances is recorded as a data gap. Shared gateway returns up to 16 events; the core hard-bounds acceptance at 64. Original packets are retained. Deduplication keys: `(gateway_boot_id, cursor)` for events and `(device_id, boot_id, seq)` for telemetry. Out-of-order device sequences are audited and do not refresh health. Previously retired boot IDs cannot become current again.

Gateway `/api/v1/status` supplies `v`, `gateway_id`, `gateway_boot_id`, `uptime_ms`. Core samples status after the event page for age accounting and verifies the boot matches. Boot changes reset polling to zero, report possible data loss, revoke control and latch emergency stop. Gateway buffer overflow flags, detected cursor gaps and gateway restarts remain visible in persisted diagnostics. There is no inferred claim of recovery of overwritten data. Gateway uptime must be monotonic within a boot; counter wrap/reuse requires a new boot ID or matching firmware handling before long-duration operation. Nodes' uptime fields are never treated as laptop wall-clock timestamps.

## Rover / camera telemetry

Rover uses the same identity/boot/zone/seq/uptime envelope with type `rover_telemetry`. Supported rover sensors: `temperature_c`, `humidity_pct`, `co_raw`, `distance_cm`, `pir`, nullable `bumper`, optional `battery_v`. Flags: `dht`, `co`, `ultrasonic`, `pir`, optional `bumper`, optional `battery`. Original extra fields are retained but unrecognized sensor channels are unavailable to decision logic; add reviewed adapters if actual firmware uses other names.

MQ-7 operation is deferred: `co_raw: null`, `valid.co: false`. Bumper may be null if absent. When `valid.bumper` is omitted, a genuine boolean bumper reading is recognized for compatibility; null is unavailable. Explicit `valid.bumper: false` always invalidates it. Data acceptance does not grant motion permission.

`camera_heartbeat` accepts the same identity envelope with `device_id: R01-CAM`, empty sensors/validity maps. Mock devices include `simulated: true` and unverified pose quality. Telemetry values remain raw/demo values; there is no gas concentration conversion, human identification or verified navigation claim.

## Manual movement command

```json
{
  "v": 1, "type": "command", "command_id": "CMD-000125",
  "source": "C01", "target": "R01", "action": "MOVE",
  "ttl_ms": 300, "mission_id": null,
  "params": {"direction": "FORWARD", "speed_pct": 40}
}
```

Unique command IDs, source, target, action, TTL, mission ID and params are preserved. Dashboard default speed is 20%, server caps manual speed at 40%. Directions: FORWARD/BACKWARD/LEFT/RIGHT. The rover/gateway must enforce remaining TTL from gateway acceptance, reject expired commands, never refresh duplicate IDs and prioritize STOP/EMERGENCY_STOP over queued motion. The core never replays a persisted command on startup.

## Explicit integration extensions to verify with rover firmware

The bounded previews did not expose authoritative full payloads for these operations. These are documented implementation choices, not claims that existing firmware already supports them:

- `RESET_EMERGENCY_STOP`: deliberate latch reset command; never sent automatically on reconnect.
- `MISSION_HEARTBEAT`: `mission_id` plus `params.operator_present: true`, forwarded only for an actual incoming authorized browser heartbeat. The local gateway/rover must expire mission authorization within 1 s without it.
- `START_MISSION.params`: `route_id`, bounded `route` object, `tasks`. ROUTE_A has FORWARD/20%/1000 ms and STOP/0%/500 ms, max_duration_s=8, localization=`UNVERIFIED_TIMED_DEMO`. No route extension is accepted from browser input.
- `CAPTURE_IMAGE` to R01-CAM: mission_id plus `params.event_id`, `params.image_id`, `params.device_id`, `params.upload_url`. Core requests it after a matched START_MISSION completion acknowledgement.
- Acknowledgement event payload: `{"v":1,"type":"ack","device_id":"R01","command_id":"CMD-…","mission_id":"MSN-…","status":"COMPLETED"}`. `command_ack` is also accepted. Core verifies command ownership and resolves the mission ID from its stored command; an unsolicited/mismatched ack cannot complete an inspection. Terminal statuses COMPLETED/FAILED/ABORTED apply only to the originating START_MISSION, and do not revive an aborted mission.
- Hardware authentication: outgoing Bearer gateway key, X-Operator-Key for privileged core actions, X-Camera-Key for camera uploads. Provision the same values in counterpart firmware. No credentials are committed.

Core route timeout is 8 s. Local rover must also enforce route bounds, obstacles, bumper, telemetry and mission-heartbeat expiry. Failed/aborted missions require a new deliberate workflow and never auto-resume. No hardware actuation was performed during implementation or tests.

## Camera multipart upload

POST `http://192.168.4.100:8000/api/v1/camera/upload` (alias `/api/v1/images`).

Multipart fields: `event_id`, `mission_id`, `device_id=R01-CAM`, `image_id`, `file` (JPEG or PNG, ≤2 MB). Hardware also requires `X-Camera-Key`. The association must match a stored mission/incident. Filename is generated by the server, not trusted from the upload. SHA-256 and upload time are stored. A repeated image_id with identical bytes and association is idempotent; a collision returns 409. Signature validation is limited to JPEG/PNG signatures/end markers, not a complete image codec validation or visual interpretation.

GET `/api/v1/evidence/{image_id}` returns the stored image; GET `/api/v1/incidents/{event_id}` returns a timeline/report with evidence hashes and command/ack history. Pending/unavailable camera evidence is explicit. Camera failures never clear a hazard. Large images are streamed into a bounded read; requests exceeding the declared body limit are rejected early.

## Core operator control

1. POST `/api/v1/control/reset`, then `/api/v1/control/arm` (hardware requires operator key).
2. Arm returns a random short-lived session; browser opens `/api/v1/control/ws` and sends `{"session":"…"}` as its first frame. No token is placed in the URL.
3. Browser sends `OPERATOR_HEARTBEAT` every 200 ms only while the page is active/focused; MOVE every 100 ms only while held. START_MISSION includes mission_id and `confirm_bounded_demo: true` from the explicit authorization button.
4. STOP/EMERGENCY_STOP revokes the session before any network wait. Socket close, one-second silence, browser blur/hide/release or unsafe/stale rover observations stop/disarm. No server-generated authorization heartbeat exists.
5. POST `/api/v1/control/stop` with `{"emergency":true}` always remains available. Reset does not arm; arm does not move. A new connection never resumes prior motion.

For normal mission completion, the virtual rover accepts a late heartbeat for a known completed mission as a no-op; it never restarts motion. Counterpart firmware should define equivalent idempotent terminal behavior, since completion acknowledgements and operator heartbeats can cross in transit. Unknown/aborted missions must not acquire authorization from a heartbeat.

POST `/api/v1/incidents/{event_id}/missions` explicitly creates a new recommendation after a completed/failed/aborted inspection. It refuses a second pending/running recommendation, requires an open incident, and never arms the rover.
