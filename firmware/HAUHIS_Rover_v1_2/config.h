#pragma once
// HAUHIS — Hybrid Autonomous Underground Hazard Intelligence System
// Standalone Rover Firmware v1.0 — Configuration & Default Calibration
// Target: ESP32-WROOM-32 (verify non-PSRAM before using GPIO16/17!)

#include <Arduino.h>

// Firmware metadata
#define HAUHIS_FW_NAME        "HAUHIS_Rover"
#define HAUHIS_FW_VERSION     "1.2.0"
#define HAUHIS_CAL_SCHEMA_VER 2
#define HAUHIS_ROVER_ID       "R01"

// ---------------------------------------------------------------------------
// 1. Verified Hardware Pin Assignments (Measured on E1 COM6, MAC [redacted])
//    Physical layout looking from above (front at top):
//      m1 (FL, GPIO18/19, inv=1)    m2 (FR, GPIO21/22, inv=0)
//      m3 (RL, GPIO16/17, inv=0)    m4 (RR, GPIO25/26, inv=1)
// ---------------------------------------------------------------------------
// DRV8833 D1 (Left side)
#define PIN_FL_IN1 18  // m1: Front Left  IN1 (VERIFIED on rover)
#define PIN_FL_IN2 19  // m1: Front Left  IN2 (VERIFIED on rover)
#define PIN_RL_IN1 16  // m3: Rear Left   IN1 (VERIFIED on rover; wheel replaced & passing)
#define PIN_RL_IN2 17  // m3: Rear Left   IN2 (VERIFIED on rover)

// DRV8833 D2 (Right side)
#define PIN_FR_IN1 21  // m2: Front Right IN1 (VERIFIED on rover; blocks default I2C SDA)
#define PIN_FR_IN2 22  // m2: Front Right IN2 (VERIFIED on rover; blocks default I2C SCL)
#define PIN_RR_IN1 25  // m4: Rear Right  IN1 (VERIFIED on rover)
#define PIN_RR_IN2 26  // m4: Rear Right  IN2 (VERIFIED on rover)

// Optional DRV8833 nSLEEP control (both boards reported open; verify first!)
// Set to 23 (documented unused GPIO) ONLY after wiring both nSLEEP pins there.
#define PIN_DRV_SLEEP_DEFAULT -1  // -1 = not controlled by firmware (external pull-up)

// Movement Sensors
#define PIN_I2C_SDA   32  // MPU6050 SDA (custom I2C; avoids motor pins 21/22)
#define PIN_I2C_SCL   33  // MPU6050 SCL (AD0 low -> address 0x68)
#define MPU6050_ADDR  0x68

#define PIN_SONAR_TRIG 27 // HC-SR04 TRIG (output)
#define PIN_SONAR_ECHO 34 // HC-SR04 ECHO (input-only! REQUIRES 2.2k/3.3k divider)

// Local Operator Interface
// Rover has no external button; uses ESP32 onboard BOOT button (GPIO0, active-LOW).
// Safe once booted: hold 0.65 s to start route, tap anytime to abort immediately.
#define PIN_START_STOP_BTN  0 // Onboard BOOT button (active-LOW, INPUT_PULLUP)
#define PIN_STATUS_LED      2 // Standard ESP32 DevKit onboard LED (active-high)
#define STATUS_LED_ENABLED  1 // Set 0 if E1 board has no LED on GPIO2

// Deferred / Excluded from standalone movement v1 (do NOT touch here):
//   GPIO4  = DHT11 (deferred)
//   GPIO35 = HC-SR501 PIR (deferred)
//   GPIO13 = Spare button (deferred)
//   MQ-7, E2, OV7670 = disconnected / deferred

// ---------------------------------------------------------------------------
// 2. PWM Configuration (ESP32 Arduino core 3.x / 4.x ledcAttach API)
// ---------------------------------------------------------------------------
#define MOTOR_PWM_FREQ_HZ   20000 // Quiet 20 kHz PWM (above audible range)
#define MOTOR_PWM_RES_BITS  8     // 0..255 duty range

// ---------------------------------------------------------------------------
// 3. Default Route (Matches straight-line N01 demo: 3 x 10 cm = 30 cm -> STOP)
//    Can be updated via serial SETROUTE or wireless POST /dispatch.
//    Inverted-L demo is still supported: "F3\nR\nF2\nSTOP"
// ---------------------------------------------------------------------------
#define DEFAULT_ROUTE_TEXT  "F3\nSTOP"
#define MAX_ROUTE_STEPS     32
#define MAX_ROUTE_TEXT_LEN  256
#define GRID_CELL_CM        10.0f

// ---------------------------------------------------------------------------
// 3B. Wireless Telemetry & Dispatch Settings (persisted in NVS, never hardcoded!)
// ---------------------------------------------------------------------------
#define DEFAULT_WIFI_SSID       ""
#define DEFAULT_WIFI_PASS       ""
#define DEFAULT_BACKEND_URL     ""      // e.g. http://192.168.4.2:8000
#define NET_HTTP_PORT           80
#define NET_HEARTBEAT_MS        1000    // Send heartbeat every 1.0 s when connected
#define NET_RECONNECT_MS        5000    // Non-blocking Wi-Fi reconnect retry interval
#define DEFAULT_COMM_TIMEOUT_MS 4500    // Abort remote run if link lost > 4.5 s

// ---------------------------------------------------------------------------
// 4. Safety & Timing Defaults
// ---------------------------------------------------------------------------
#define SERIAL_BAUD            115200
#define BTN_DEBOUNCE_MS        45
#define BTN_START_HOLD_MS      650    // Deliberate hold from IDLE to begin arming
#define START_COUNTDOWN_MS     1500   // Hands-clear countdown before motors move
#define STEP_SETTLE_MS         250    // Pause between steps with motors coasting
#define MIN_LOOP_IMU_TIMEOUT   200    // Fault if no IMU read for >200 ms during move
#define SONAR_PING_INTERVAL_MS 75     // ~13 Hz ultrasonic polling
#define SONAR_ECHO_TIMEOUT_US  25000  // ~4.2 m max range (25 ms)
#define SONAR_STALE_TIMEOUT_MS 1200   // Fault if zero valid echoes while moving
#define SONAR_OBS_CONSECUTIVE  2      // Require 2 consecutive hits <= threshold
#define MAX_MOVE_TIMEOUT_MS    20000  // Hard ceiling per straight segment
#define MAX_TURN_90_TIMEOUT_MS 4500   // Hard ceiling per 90° turn
#define MAX_TURN_180_TIMEOUT_MS 8000  // Hard ceiling per 180° turn
#define TURN_OPPOSITE_ABORT_DEG 20.0f // Abort if gyro detects turn going backwards
#define MAX_BENCH_PULSE_MS     1500   // Safety bound for single-motor TEST command
#define MAX_BENCH_DRIVE_MS     3000   // Safety bound for wheels-raised DRIVE command

// ---------------------------------------------------------------------------
// 5. Default Calibration Values (UNCALIBRATED STARTING ESTIMATES!)
//    Must be calibrated physically on the marked floor (Stage 5) & saved to NVS.
// ---------------------------------------------------------------------------
#define DEFAULT_DRIVE_PWM         165   // 0..255 cruise duty for straight moves
#define DEFAULT_MIN_PWM           110   // Minimum duty near start/slowdown
#define DEFAULT_TURN_PWM          170   // 0..255 normal turn duty
#define DEFAULT_TURN_MIN_PWM      125   // Slowdown turn duty near target angle
#define DEFAULT_RAMP_PWM_PER_SEC  600   // Duty units/sec slew rate (gradual accel)

#define DEFAULT_LEFT_TRIM_PCT     100   // 50..150 % speed multiplier
#define DEFAULT_RIGHT_TRIM_PCT    100   // 50..150 % speed multiplier

// Individual motor direction inversions (VERIFIED on E1 rover 2026-12-20)
//   m1 (FL, 18/19) -> raw backward -> inv = 1
//   m2 (FR, 21/22) -> raw forward  -> inv = 0
//   m3 (RL, 16/17) -> raw forward  -> inv = 0
//   m4 (RR, 25/26) -> raw backward -> inv = 1
#define DEFAULT_INV_FL            1
#define DEFAULT_INV_RL            0
#define DEFAULT_INV_FR            0
#define DEFAULT_INV_RR            1

// Distance timing model: duration_ms = baseStartMs + cells * msPer10cm
#define DEFAULT_MS_PER_10CM       420   // UNCALIBRATED floor estimate for 10 cm block
#define DEFAULT_BASE_START_MS     120   // UNCALIBRATED startup inertia offset (ms)

// Timed 90-degree turn fallback (used automatically when MPU6050 is not connected)
#define DEFAULT_TURN_LEFT_MS      550   // UNCALIBRATED floor estimate for 90 deg left
#define DEFAULT_TURN_RIGHT_MS     550   // UNCALIBRATED floor estimate for 90 deg right

// Gyro-assisted turn & heading parameters (active automatically when MPU6050 detected)
#define DEFAULT_GYRO_Z_SIGN       1     // +1 if CCW = positive deg/s, -1 to flip
#define DEFAULT_KP_YAW            2.2f  // Heading correction PWM per degree error
#define DEFAULT_MAX_YAW_CORR_PWM  45    // Clamp steering correction PWM
#define DEFAULT_LEFT_TURN_DEG     90.0f // Target yaw change for L
#define DEFAULT_RIGHT_TURN_DEG    90.0f // Target yaw change for R
#define DEFAULT_TURN_SLOW_WIN_DEG 24.0f // Start slowing turn within this angle
#define DEFAULT_TURN_LEAD_DEG     4.0f  // Cut power slightly early for coasting

// Obstacle & sensor interlocks
// Motors-first mode (v1.1 default): 0 = run open-loop timed route if sensors unplugged.
// Set req_imu=1 / req_sonar=1 via serial + SAVE once MPU6050 / HC-SR04 are wired!
#define DEFAULT_OBSTACLE_STOP_CM  25.0f // Matches HAUHIS-CORE README (<= 25 cm)
#define DEFAULT_REQUIRE_IMU       0     // Motors-first default (gyro still used if detected)
#define DEFAULT_REQUIRE_SONAR     0     // Motors-first default (sonar still stops if valid <= 25 cm)
