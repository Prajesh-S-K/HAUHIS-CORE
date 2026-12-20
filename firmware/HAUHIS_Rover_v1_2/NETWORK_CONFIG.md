# HAUHIS Rover v1.2.0 — Wireless Network & API Reference

## 1. Serial Configuration Commands (`115200` baud, newline)
All network credentials are saved to ESP32 NVS (`Preferences` namespace `hauhis_r1`) and **never hardcoded in source files**.

```text
SET wifi_ssid <GATEWAY_AP_SSID>
SET wifi_pass <GATEWAY_AP_PASSWORD>
SET backend_url http://<LAPTOP_IP>:8000
WIFI
STATUS
```

Additional commands:
- `CLEARDISP` — clears remembered `last_dispatch_id` (prevents accidental replay across reboots otherwise)
- `SETROUTE F3;STOP` — sets default onboard route for standalone `BOOT` button runs
- `SAVE` / `LOAD` / `RESETCAL` — calibration persistence
- `TEST <1-4> <FWD|REV> <ms<=1500> [pwm]` / `DRIVE <FWD|REV|LEFT|RIGHT> <ms<=3000> [pwm]`
- `STOP` (or `X`) — immediate motor cutoff + latch
- `CLEAR` — clear fault back to `IDLE`

---

## 2. Rover HTTP Server Endpoints (Port `80`)

| Endpoint | Method | Purpose |
|---|---|---|
| `/status` | `GET` | Returns JSON telemetry (`rover_id`, `fw`, `mac`, `ip`, `rssi`, `state`, `fault`, `dispatch_id`, `dispatch_status`, `route`, `step`, `total_steps`, `estimated_cm`, `verified_arrival: false`, `imu_ok`, `sonar_ok`, `sonar_cm`, `uptime_ms`) |
| `/dispatch` | `POST` | JSON `{"dispatch_id":"...","route":"F3;STOP","arm":true}`. Rejects if `arm != true`, missing/duplicate `dispatch_id`, invalid route, or rover not `IDLE` |
| `/ping` | `POST` | Refreshes comm-loss watchdog during active wireless run (`DEFAULT_COMM_TIMEOUT_MS = 4500 ms`) |
| `/stop` | `POST` | Immediate motor cutoff + `FAULT=REMOTE_STOP` latch (always allowed) |
| `/reset` | `POST` | Clears `DONE` / `FAULT` → `IDLE` (never auto-starts) |

---

## 3. Outbound Heartbeat (`1.0 s` interval when Wi-Fi connected)
`POST <backend_url>/api/v1/demo/rover/heartbeat` with the same JSON payload as `GET /status`.

---

## 4. Safety Invariants
1. **Boots strictly `IDLE`**, all 8 motor pins forced `LOW` before PWM attach.
2. **Zero automatic movement** on boot, Wi-Fi reconnect, or `POST /reset`.
3. **Dispatch deduplication:** `last_dispatch_id` persisted in NVS rejects replayed dispatches even across power cycles.
4. **Comm-loss stop:** If a **wireless-dispatched** run loses contact with the backend for `> 4.5 s`, motors stop immediately and latch `FAULT=COMM_LOST`.
5. **Standalone fallback:** Holding onboard **`BOOT` (`GPIO0`)** for `0.65 s` runs the stored route offline with zero Wi-Fi/backend dependency.
