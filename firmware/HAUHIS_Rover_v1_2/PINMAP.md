# HAUHIS Standalone Rover v1.1.0 — Verified Pin Map & Wiring

> **Updated 2026-12-20 with live measured motor verification on E1 (`COM6`, MAC `[redacted]`).**

---

## 1. Verified E1 Motor Pin Assignments

Physical layout viewed from above (front pointing up):
```text
   m1 (Front-Left)        m2 (Front-Right)

   m3 (Rear-Left)         m4 (Rear-Right)
```

| Physical Wheel | Position | Driver Channel | `IN1` GPIO | `IN2` GPIO | Raw Dir | Default `inv_*` | Status |
|---|---|---|---:|---:|---|---:|---|
| **`m1`** | Front-Left | DRV8833 D1 Ch B | **`18`** | **`19`** | Backward | **`1`** | **VERIFIED** |
| **`m2`** | Front-Right | DRV8833 D2 Ch A | **`21`** | **`22`** | Forward | **`0`** | **VERIFIED** |
| **`m3`** | Rear-Left | DRV8833 D1 Ch A | **`16`** | **`17`** | Forward | **`0`** | **VERIFIED** *(wheel replaced)* |
| **`m4`** | Rear-Right | DRV8833 D2 Ch B | **`25`** | **`26`** | Backward | **`1`** | **VERIFIED** |

---

## 2. Control & Deferred Sensor Pins

| GPIO | Direction | Component | Status in `v1.1.0` | Notes |
|---:|---|---|---|---|
| **`0`** | IN (`INPUT_PULLUP`) | **Onboard `BOOT` button** | **ACTIVE** | Hold `0.65 s` to start route (`1.5 s` countdown); tap to abort/clear |
| **`2`** | OUT | Onboard Status LED | **ACTIVE** | `IDLE`=slow blip, `COUNTDOWN`=fast blink, `ACTIVE`=solid, `DONE`=slow toggle, `FAULT`=alarm blink |
| `32` | I2C SDA | MPU6050 (`0x68`) | Deferred (auto-used if wired) | **MUST use `Wire.begin(32, 33)` — GPIO21/22 belong to `m2`!** |
| `33` | I2C SCL | MPU6050 (`0x68`) | Deferred (auto-used if wired) | Enable strict check later via `SET req_imu 1` + `SAVE` |
| `27` | OUT | HC-SR04 `TRIG` | Deferred | Optional obstacle sensor |
| `34` | IN (ISR) | HC-SR04 `ECHO` | Deferred | Input-only! Requires **`2.2k / 3.3k` divider** (`~3.00 V`). Enable later via `SET req_sonar 1` + `SAVE` |
| `23` | Spare | Unused (`nSLEEP` option) | Unused | Set `SET sleep_pin 23` + `SAVE` only if wired |

See the [demo setup and operating limits](../../DEMO_SETUP.md).
