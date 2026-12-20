# HAUHIS Standalone Rover v1 — Calibration Guide & Record

> **Status:** **UNCALIBRATED.** All default values in `config.h` are starting estimates only. Perform physical calibration in Stage 5 with a measuring tape and marked floor **after** Stages 1–3 pass safely. Store final measured values in ESP32 NVS (`SAVE`) and record them below.

---

## 1. Default Starting Parameters (`config.h` — Uncalibrated)

| CLI Key | Default Value | Units | Purpose |
|---|---:|---|---|
| `pwm` | `165` | `0..255` | Cruise PWM for straight moves |
| `min_pwm` | `110` | `0..255` | End-of-segment slowdown PWM |
| `turn_pwm` | `170` | `0..255` | Normal turn PWM |
| `turn_min_pwm` | `125` | `0..255` | Slowdown PWM near target angle |
| `ramp` | `600` | `PWM/s` | Gradual acceleration slew rate |
| `l_trim` | `100` | `%` | Left-side motor speed multiplier (`50..150`) |
| `r_trim` | `100` | `%` | Right-side motor speed multiplier (`50..150`) |
| `inv_fl`, `inv_rl`, `inv_fr`, `inv_rr` | `0, 0, 0, 0` | `0/1` | Individual wheel direction inversion |
| `ms_10cm` | `420` | `ms` | Duration per `10 cm` grid block |
| `start_ms` | `120` | `ms` | Static-friction / ramp startup offset |
| `gyro_sign` | `1` | `+1 / -1` | `+1` if CCW rotation produces positive gyro Z |
| `kp_yaw` | `2.2` | `PWM/deg` | Straight-line heading correction gain |
| `max_yaw_corr` | `45` | `PWM` | Maximum heading steering correction |
| `left_deg` | `90.0` | `deg` | Target angle for `L` turn |
| `right_deg` | `90.0` | `deg` | Target angle for `R` turn |
| `turn_slow` | `24.0` | `deg` | Begin slowing down turn inside this window |
| `turn_lead` | `4.0` | `deg` | Cut motor power early to absorb coasting |
| `obs_cm` | `25.0` | `cm` | HC-SR04 obstacle stop threshold (2 consecutive hits) |
| `req_imu` | `1` | `0/1` | Require fresh MPU6050 during motion |
| `req_sonar` | `1` | `0/1` | Require fresh HC-SR04 echoes during forward motion |
| `sleep_pin` | `-1` | GPIO / `-1` | Optional DRV8833 `nSLEEP` control (`23` if wired) |

---

## 2. Step-by-Step Calibration Procedure (Serial `115200` baud)

### Step A — Wheels-Raised Motor Mapping & Direction Inversion (Stage 2)
Secure chassis with **all 4 wheels clear of the ground** and keep hand on the independent motor cutoff switch.

1. Run each wheel individually:
   - `TEST 1 FWD 400 150` → verify **Front Left** spins forward
   - `TEST 2 FWD 400 150` → verify **Rear Left** spins forward
   - `TEST 3 FWD 400 150` → verify **Front Right** spins forward
   - `TEST 4 FWD 400 150` → verify **Rear Right** spins forward
2. If any wheel spins backward, invert it in firmware without rewiring:
   - `SET inv_fl 1` (or `inv_rl`, `inv_fr`, `inv_rr`)
3. Re-test `DRIVE FWD 500 160`, `DRIVE REV 500 160`, `DRIVE LEFT 500 160`, `DRIVE RIGHT 500 160`.
4. Confirm minimum PWM that reliably spins all 4 loaded wheels smoothly, then `SAVE`.

### Step B — MPU6050 Gyro Sign & Bias Verification (Stage 3)
1. Place rover flat and still on the bench; run `CALGYRO`. Confirm spread `< 2 deg/s`.
2. Run `SENSORS`, rotate rover **counter-clockwise (left)** by hand ~90°, check `gz` / `yaw`:
   - If CCW gives **positive** yaw: keep `SET gyro_sign 1`.
   - If CCW gives **negative** yaw: set `SET gyro_sign -1`.
3. `SAVE`.

### Step C — Straight-Line Distance Model (`start_ms`, `ms_10cm`)
Mark `0 cm`, `10 cm`, `30 cm`, `50 cm` on the floor with masking tape and a measuring tape.
Use the same battery charge level and floor surface that will be used for the untethered demo!

For each distance (`F1`, `F3`, `F5`), temporarily set a test route:
- `SETROUTE F1;STOP` → run 3 trials with the physical button → measure actual cm
- `SETROUTE F3;STOP` → run 3 trials → measure actual cm
- `SETROUTE F5;STOP` → run 3 trials → measure actual cm

Compute a linear fit of `total_ms = start_ms + cells × ms_10cm`:
- `ms_10cm_new = (total_ms_50cm - total_ms_10cm) / 4` *(or scale: `ms_10cm_new = ms_10cm_old × (target_cm / measured_cm)`)*
- Apply `SET start_ms <val>`, `SET ms_10cm <val>`, `SAVE`, and re-verify!

### Step D — Straight-Line Drift Correction (`l_trim`, `r_trim`, `kp_yaw`)
- Run `F5` (`50 cm`) and measure lateral deviation from centerline:
  - Drifts **right**: slightly reduce `l_trim` (e.g., `97`) or increase `r_trim` (e.g., `103`).
  - Drifts **left**: slightly reduce `r_trim` or increase `l_trim`.
- Tune `kp_yaw` (`1.5–4.0`) only after open-loop trim is close; too high causes zig-zagging.

### Step E — 90° Left / Right Turn Calibration (`turn_lead`, `left_deg`, `right_deg`)
- Test `SETROUTE L;STOP` (3 trials) and `SETROUTE R;STOP` (3 trials) with a protractor / floor corner square:
  - Consistently **overshoots** (e.g., `97°`): increase `turn_lead` (e.g., `4 → 8`) or lower `turn_min_pwm`.
  - Consistently **undershoots** (e.g., `83°`): decrease `turn_lead` or raise `turn_min_pwm`.
  - Left/right asymmetry: adjust `left_deg` / `right_deg` independently.
- For v1.2, `RESETROUTE` restores `F3;STOP`. Use `SETROUTE F3;R;F2;STOP` for the inverted-L example.

---

## 3. Blank Calibration Trial Log *(Fill with Real Measured Data Only)*

| Test | Trial 1 | Trial 2 | Trial 3 | Mean | Deviation | Final Setting |
|---|---:|---:|---:|---:|---:|---|
| `F1` (`10 cm`) | UNTESTED | UNTESTED | UNTESTED | — | — | `ms_10cm =` |
| `F3` (`30 cm`) | UNTESTED | UNTESTED | UNTESTED | — | — | `start_ms =` |
| `F5` (`50 cm`) | UNTESTED | UNTESTED | UNTESTED | — | — | `l_trim / r_trim =` |
| `L` (`90°` CCW) | UNTESTED | UNTESTED | UNTESTED | — | — | `left_deg / turn_lead =` |
| `R` (`90°` CW) | UNTESTED | UNTESTED | UNTESTED | — | — | `right_deg / turn_lead =` |

### Final Saved NVS Values *(Paste output of `STATUS` after Stage 5)*
```text
UNTESTED — pending physical calibration on verified onboard supply.
```

> **Note on Encoder-Free Accuracy:** Because this rover has no wheel encoders, distance depends on battery voltage, floor friction, and motor load. Always report measured deviations honestly and recalibrate if the battery chemistry or floor surface changes.
