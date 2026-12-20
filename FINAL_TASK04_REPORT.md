# Field report · ESP32-S3 and rover v1.2

Team observations from the demonstration. This public copy omits the device MAC address. Route lengths and angles are commanded values. The stored settings describe one chassis and are not recommended defaults.

- **Date:** 2026-12-20
- **Branch Basis:** `test/s3-telemetry` (`5403962`)
- **Firmware:** `HAUHIS_Rover v1.2.0` (flashed & verified on E1, MAC `[redacted]`, last USB port `COM7`, previously `COM6`)
- **Deliverable ZIPs:**
  - `HAUHIS-CORE-Demo-v1.zip` (website + backend + demo panel + docs + tests)
  - `HAUHIS-Rover-v1.2.zip` (complete ESP32 wireless dispatch firmware + pinmap + calibration + network docs)
- **Credentials Notice:** Zero Wi-Fi passwords are stored in source files, docs, or ZIPs. Credentials live only in E1 ESP32 NVS.

---

## 1. Verified Live Hardware Results (Measured)

### A. Automated Software Verification
| Suite | Result | Details |
|---|---|---|
| Backend `pytest` (including `tests/test_demo_dispatch.py`) | **PASS** | **`68/68` passed** |
| Frontend Vitest (`--localstorage-file` on Node 26) | **PASS** | **`65/65` passed (`6/6` files)** |
| Frontend production build (`vite build`) | **PASS** | Built cleanly in `12.40 s` |
| `HAUHIS_Rover_v1_2` ESP32 compile (`core 4.0.0`, `--warnings all`) | **PASS** | `0` errors, `0` warnings; Flash `1,193,103 B` (`91%`), RAM `55,268 B` (`16%`) |

### B. Live Wireless & Node-Failure Integration (`HAUHIS_GATEWAY`)
- **ESP32-S3 Gateway (`192.168.4.1`):** `HAUHIS_GATEWAY`, `connected_clients: 4` max (client-to-client communication confirmed working!)
- **Nodes Observed Live:**
  - `N01` (`NODE_01`): Live packets confirmed (`DHT`, `MQ2`, `MPU6050`), physically unplugged & restarted twice (`NODE_RESTART_DETECTED` logged at `22:39:57` and `22:43:16`)
  - `N02` (`NODE_02`): Live packets confirmed continuously throughout demo (`seq` > `1174`)
- **Rover E1 (`R01`, `192.168.4.6`, RSSI `-21` to `-37 dBm`):**
  - Periodic heartbeat to `http://192.168.4.5:8000/api/v1/demo/rover/heartbeat` (`age ~0.1–0.8 s`)
  - Bidirectional HTTP `/status`, `/dispatch`, `/stop`, `/reset`, `/ping` verified live
- **Total SQLite audit events recorded:** **`64`** (`17` ACKed wireless dispatches, `0` failed dispatches, `0` duplicate dispatches after reconnect)

### C. Three Genuine `AUTO_NODE_OFFLINE` Dispatches Verified Live
| Time | Dispatch ID | Trigger | Route | Result |
|---|---|---|---|---|
| `22:36:38` | `DSP-N01-63a74462` | `AUTO_NODE_OFFLINE` | `F3;STOP` | **ACK → `RUNNING` → `COMPLETED`** |
| `22:42:50` | `DSP-N01-3f854048` | `AUTO_NODE_OFFLINE` | `F3;STOP` | **ACK → `RUNNING` → `COMPLETED`** |
| `22:47:36` | `DSP-N01-d130f8a1` | `AUTO_NODE_OFFLINE` | `F3;STOP` | **ACK → `RUNNING` → `COMPLETED`** |

### D. Full Live Showcase Movements Verified (`PWM 255` Final Take)
- `22:46:40` — `DSP-N01-ab025443` — **`F1;STOP`** (`Forward 10 cm`) → `COMPLETED` (`2.5 s`)
- `22:46:45` — `DSP-N01-655406aa` — **`L;STOP`** (`Left 90°`) → `COMPLETED` (`3.1 s`)
- `22:46:51` — `DSP-N01-b0e9c94e` — **`R;STOP`** (`Right 90°`) → `COMPLETED` (`3.1 s`)
- `22:46:57` — `DSP-N01-57ce3b66` — **`F3;R;F2;STOP`** (`Inverted-L`) → `COMPLETED` (`5.6 s`, `est 50.0 cm`)
- `22:47:05` — **`DEMO_STOP`** (`FINAL_TAKE_ESTOP`) → `latched=True`, `rover=FAULT/REMOTE_STOP`

---

## 2. Verified Final Rover Pin Map & NVS Calibration Saved on E1

| Wheel | Position | `IN1, IN2` GPIOs | Raw Dir | Invert | Final Status |
|---|---|---|---|---:|---|
| `m1` | Front-Left | `18, 19` | Backward | `1` | Verified |
| `m2` | Front-Right | `21, 22` | Forward | `0` | Verified *(blocks default I2C — use `Wire.begin(32, 33)`)* |
| `m3` | Rear-Left | `16, 17` | Forward | `0` | Verified *(wheel replaced & wiring checked)* |
| `m4` | Rear-Right | `25, 26` | Backward | `1` | Verified |

**Final NVS Calibration Values Saved Live on E1 (via `SAVE` on `COM7`):**
```text
pwm=255  min_pwm=230  turn_pwm=255  turn_min_pwm=230  ramp=3000
l_trim=100%  r_trim=100%  inv=[FL:1 RL:0 FR:0 RR:1]
ms_10cm=450  start_ms=100  turn_l_ms=600  turn_r_ms=600  obs_cm=25.0
req_imu=0  req_sonar=0  sleep_pin=-1  route=F3;STOP
```
The sketch defaults differ from the saved settings. Recalibrate each chassis independently.

---

## 3. Root Causes Found & Remaining Limitations

### Key Findings Resolved During Live Integration
1. **ESP32-S3 SoftAP `max_connection = 4` limit:** When a 4th extra device (`192.168.4.7`) joined `HAUHIS_GATEWAY`, Rover E1 was blocked from connecting until that device disconnected. *(Recommended gateway update: `WiFi.softAP(ssid, pass, 1, 0, 8)`.)*
2. **Motor mapping & mechanical issues:** `m1`/`m3` were physically swapped vs. initial docs; `m1`/`m4` required software inversion (`inv=1`); `m3` originally stalled mechanically (fixed by replacing wheel and checking leads); low initial `pwm=165` was raised to `255` in NVS for reliable torque.
3. **Reset-to-arm timing:** Backend `/demo/reset` updates rover via HTTP; wait ~`1 s` for cached heartbeat to flip `DONE → IDLE` before calling `/demo/arm`.
4. **No external Start/Stop button installed:** Mapped to ESP32 onboard `BOOT` button (`GPIO0`).

### Honest Remaining Limitations / Unverified Items
- **No wheel encoders / MPU6050 / HC-SR04 wired yet:** Localization is timed open-loop (`ESTIMATED_TIMED_NO_ENCODERS`, `verified_arrival: false`). Actual floor distances/angles were not tape-measured across 3 trials.
- **Physical demo video:** Operator recorded locally on screen/camera; video file is not bundled in the ZIPs.
- **Untethered power:** Final live run used USB connected to E1 (`COM7`). Re-verify onboard battery regulation/fuse/cutoff before untethered floor runs.
- **Intermittent `m3` contact:** Re-check `m3` motor jumper leads/DRV8833 D1 solder joints before long floor demos.
