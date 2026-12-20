// ============================================================================
// HAUHIS — Hybrid Autonomous Underground Hazard Intelligence System
// Standalone Rover Firmware v1.0.0
//
// Primary objective:
//   Execute an onboard, NVS-stored 10 cm grid pathway completely untethered
//   (no USB, laptop, Wi-Fi, Bluetooth, gateway, or website required).
//
// Default onboard route (Inverted-L, matches HAUHIS-CORE grid-routes.js):
//   F3 -> R -> F2 -> STOP  (Forward 30 cm, Right 90 deg, Forward 20 cm, STOP)
//
// Safety invariants:
//   - All 8 motor pins forced LOW at boot before PWM attach or sensor init.
//   - Boots into IDLE; NEVER moves automatically after reset or power-on.
//   - Deliberate button hold (650 ms) starts 1.5 s hands-clear countdown +
//     stationary gyro calibration.
//   - ANY button press during motion stops motors immediately and latches FAULT.
//   - Hard timeouts, obstacle stop (<= 25 cm default), IMU/sonar fault stops.
//   - NO auto-restart after completion, abort, or fault.
// ============================================================================

#include <Arduino.h>
#include "config.h"
#include "types.h"
#include "route_parser.h"
#include "motor_control.h"
#include "sensors.h"
#include "storage.h"
#include "net_link.h"

// Global subsystems
static MotorControl    motors;
static RoverSensors    sensors;
static RoverNetLink    netLink;
static CalibrationData cal;
static ParsedRoute     route;
static char            routeText[MAX_ROUTE_TEXT_LEN];

// Wireless dispatch tracking (zero auto-start on boot/reconnect!)
static char            activeDispatchId[48]     = {0};
static char            lastDispatchId[48]       = {0};
static char            dispatchStatus[24]       = "IDLE";
static bool            remoteRun                = false;
static uint32_t        estimatedCmX10           = 0; // tenths of cm (estimated)
static uint32_t        legStartEstCmX10         = 0;
static bool            forceHeartbeat           = false;

// State machine
static RoverState state         = STATE_IDLE;
static FaultCode  lastFault     = FAULT_NONE;
static uint32_t   stateStartMs  = 0;
static uint8_t    stepIndex     = 0;

// Active move/turn tracking
static uint32_t moveTargetMs    = 0;
static uint32_t moveTimeoutMs   = 0;
static float    moveTargetYaw   = 0.0f;
static float    turnStartYaw    = 0.0f;
static float    turnTargetDeg   = 90.0f;
static uint32_t turnTargetMs    = 0;
static bool     turnUseGyro     = false;
static int8_t   turnDirSign     = 1;   // +1 = CCW (left), -1 = CW (right)
static uint32_t turnTimeoutMs   = MAX_TURN_90_TIMEOUT_MS;

// Bench pulse tracking (serial-only wheels-raised tests)
static uint32_t benchDurationMs = 0;

// Button debounce & hold tracking (active-low on PIN_START_STOP_BTN)
static bool     btnRawPrev      = false;
static bool     btnStable       = false;
static uint32_t btnLastEdgeMs   = 0;
static uint32_t btnPressedAtMs  = 0;
static bool     btnStartFired   = false;

// Serial CLI buffer
static char     cliBuf[300];
static size_t   cliLen          = 0;

// Status LED state
static bool     ledLevel        = false;

// ---------------------------------------------------------------------------
// Helpers: State Transitions & Safety Stop
// ---------------------------------------------------------------------------
static void setState(RoverState next) {
  state        = next;
  stateStartMs = millis();
}

static void emergencyStopAndLatch(FaultCode fault, const char* detail = nullptr) {
  motors.setEnabled(false);
  lastFault = fault;
  if (remoteRun) {
    strncpy(dispatchStatus, "ABORTED", sizeof(dispatchStatus) - 1);
    forceHeartbeat = true;
  }
  remoteRun = false;
  setState(STATE_FAULT);
  Serial.print("[STOP] FAULT=");
  Serial.print(faultName(fault));
  if (detail && *detail) {
    Serial.print(" (");
    Serial.print(detail);
    Serial.print(')');
  }
  Serial.println();
}

static void finishRoute() {
  motors.setEnabled(false);
  if (remoteRun) {
    strncpy(dispatchStatus, "COMPLETED", sizeof(dispatchStatus) - 1);
    forceHeartbeat = true;
  }
  remoteRun = false;
  setState(STATE_DONE);
  Serial.println("[DONE] Route completed. Motors OFF permanently until reset/clear.");
}

static void beginRouteRun(bool isRemote = false) {
  if (!route.ok || route.count == 0) {
    emergencyStopAndLatch(FAULT_INVALID_ROUTE, route.error);
    return;
  }
  lastFault        = FAULT_NONE;
  stepIndex        = 0;
  remoteRun        = isRemote;
  estimatedCmX10   = 0;
  legStartEstCmX10 = 0;
  if (isRemote) {
    strncpy(dispatchStatus, "RUNNING", sizeof(dispatchStatus) - 1);
    forceHeartbeat = true;
  } else {
    activeDispatchId[0] = '\0';
    strncpy(dispatchStatus, "STANDALONE_RUN", sizeof(dispatchStatus) - 1);
  }
  sensors.resetObstacleCount();
  sensors.resetSonarFreshness();

  Serial.println(isRemote ? "[RUN] Starting WIRELESS dispatched route..." : "[RUN] Starting STANDALONE route sequence...");
  if (sensors.isImuReady()) {
    Serial.println("[CAL] Stationary gyro bias calibration (keep rover still)...");
    sensors.startGyroCal();
    setState(STATE_GYRO_CAL);
  } else if (cal.requireImu) {
    emergencyStopAndLatch(FAULT_IMU_INIT, "MPU6050 missing on SDA=32/SCL=33");
  } else {
    Serial.println("[WARN] IMU missing (requireImu=0); timed movement countdown.");
    setState(STATE_COUNTDOWN);
  }
}

static String buildStatusJson() {
  String s = "{";
  s += "\"rover_id\":\"" HAUHIS_ROVER_ID "\",";
  s += "\"fw\":\"" HAUHIS_FW_NAME " v" HAUHIS_FW_VERSION "\",";
  s += "\"mac\":\"" + netLink.macAddress() + "\",";
  s += "\"ip\":\"" + netLink.localIp() + "\",";
  s += "\"rssi\":" + String(netLink.rssi()) + ",";
  s += "\"wifi_connected\":" + String(netLink.isConnected() ? "true" : "false") + ",";
  s += "\"state\":\"" + String(stateName(state)) + "\",";
  s += "\"fault\":\"" + String(faultName(lastFault)) + "\",";
  s += "\"remote_run\":" + String(remoteRun ? "true" : "false") + ",";
  s += "\"dispatch_id\":\"" + jsonEscape(activeDispatchId[0] ? activeDispatchId : lastDispatchId) + "\",";
  s += "\"dispatch_status\":\"" + jsonEscape(dispatchStatus) + "\",";
  s += "\"route\":\"" + jsonEscape(routeText) + "\",";
  s += "\"step\":" + String(stepIndex) + ",";
  s += "\"total_steps\":" + String(route.count) + ",";
  s += "\"estimated_cm\":" + String((float)estimatedCmX10 / 10.0f, 1) + ",";
  s += "\"verified_arrival\":false,";
  s += "\"localization\":\"ESTIMATED_TIMED_NO_ENCODERS\",";
  s += "\"imu_ok\":" + String(sensors.isImuReady() ? "true" : "false") + ",";
  s += "\"sonar_ok\":" + String(sensors.isSonarValid() ? "true" : "false") + ",";
  s += "\"sonar_cm\":" + String(sensors.isSonarValid() ? String(sensors.sonarCm(), 1) : "null") + ",";
  s += "\"uptime_ms\":" + String(millis());
  s += "}";
  return s;
}

static bool handleNetDispatch(const char* dispId, const char* routeStr, char* errBuf, size_t errLen) {
  if (state != STATE_IDLE) {
    snprintf(errBuf, errLen, "Rover busy or latched (%s). Reset first.", stateName(state));
    return false;
  }
  if (lastDispatchId[0] != '\0' && strcmp(dispId, lastDispatchId) == 0) {
    snprintf(errBuf, errLen, "Duplicate dispatch_id already executed");
    return false;
  }
  ParsedRoute parsed = RouteParser::parse(routeStr);
  if (!parsed.ok) {
    snprintf(errBuf, errLen, "Invalid route: %s", parsed.error);
    return false;
  }
  strncpy(routeText, routeStr, sizeof(routeText) - 1);
  routeText[sizeof(routeText) - 1] = '\0';
  route = parsed;
  RoverStorage::saveRouteText(routeText);

  strncpy(activeDispatchId, dispId, sizeof(activeDispatchId) - 1);
  activeDispatchId[sizeof(activeDispatchId) - 1] = '\0';
  strncpy(lastDispatchId, dispId, sizeof(lastDispatchId) - 1);
  lastDispatchId[sizeof(lastDispatchId) - 1] = '\0';
  RoverStorage::saveStringKey(RoverStorage::KEY_LAST_DISP, lastDispatchId);

  netLink.touchWatchdog();
  beginRouteRun(true);
  return true;
}

static void handleNetStop() {
  emergencyStopAndLatch(FAULT_REMOTE_STOP, "Wireless STOP command");
}

static void handleNetReset() {
  motors.setEnabled(false);
  remoteRun = false;
  lastFault = FAULT_NONE;
  strncpy(dispatchStatus, "IDLE", sizeof(dispatchStatus) - 1);
  setState(STATE_IDLE);
  forceHeartbeat = true;
  Serial.println("[NET] Reset -> IDLE (disarmed, waiting for deliberate start/dispatch)");
}

// ---------------------------------------------------------------------------
// Status LED (non-blocking blink codes for untethered operation)
// ---------------------------------------------------------------------------
static void updateStatusLed() {
#if STATUS_LED_ENABLED
  uint32_t now = millis();
  bool desired = false;
  switch (state) {
    case STATE_IDLE:
      desired = ((now % 2000) < 80); // Slow heartbeat
      break;
    case STATE_GYRO_CAL:
    case STATE_COUNTDOWN:
      desired = ((now % 250) < 125); // Rapid arming blink
      break;
    case STATE_STEP_START:
    case STATE_MOVING_FWD:
    case STATE_TURNING:
    case STATE_STEP_SETTLE:
    case STATE_BENCH_PULSE:
      desired = true;                // Solid ON while active
      break;
    case STATE_DONE:
      desired = ((now % 1600) < 800); // Slow symmetric toggle
      break;
    case STATE_FAULT:
      desired = ((now % 220) < 90);  // Fast alarm blink
      break;
  }
  if (desired != ledLevel) {
    ledLevel = desired;
    digitalWrite(PIN_STATUS_LED, ledLevel ? HIGH : LOW);
  }
#endif
}

// ---------------------------------------------------------------------------
// Physical Start / Stop Button (Active-Low with INPUT_PULLUP)
// ---------------------------------------------------------------------------
static void updateButton() {
  uint32_t now = millis();
  bool rawPressed = (digitalRead(PIN_START_STOP_BTN) == LOW);
  if (rawPressed != btnRawPrev) {
    btnRawPrev    = rawPressed;
    btnLastEdgeMs = now;
  }
  if ((now - btnLastEdgeMs) < BTN_DEBOUNCE_MS) return;

  bool prevStable = btnStable;
  btnStable = rawPressed;

  // Rising edge (button just pressed)
  if (btnStable && !prevStable) {
    btnPressedAtMs = now;
    btnStartFired  = false;

    // Immediate abort if ANY active/arming state is running
    if (state == STATE_GYRO_CAL || state == STATE_COUNTDOWN ||
        state == STATE_STEP_START || state == STATE_MOVING_FWD ||
        state == STATE_TURNING || state == STATE_STEP_SETTLE ||
        state == STATE_BENCH_PULSE) {
      emergencyStopAndLatch(FAULT_BUTTON_ABORT, "Physical button pressed");
      btnStartFired = true;
      return;
    }

    // From DONE or FAULT, a single deliberate press clears back to IDLE
    if (state == STATE_DONE || state == STATE_FAULT) {
      lastFault = FAULT_NONE;
      setState(STATE_IDLE);
      btnStartFired = true; // Require release + fresh hold to start
      Serial.println("[BTN] Cleared to IDLE. Hold button again to start.");
      return;
    }
  }

  // Sustained hold from IDLE triggers route run
  if (state == STATE_IDLE && btnStable && !btnStartFired) {
    if ((now - btnPressedAtMs) >= BTN_START_HOLD_MS) {
      btnStartFired = true;
      beginRouteRun();
    }
  }
}

// ---------------------------------------------------------------------------
// Route Execution State Machine (strictly non-blocking)
// ---------------------------------------------------------------------------
static void startNextStep() {
  if (stepIndex >= route.count) {
    finishRoute();
    return;
  }

  const RouteStep& step = route.steps[stepIndex];
  char label[32];
  Serial.print("[STEP ");
  Serial.print(stepIndex + 1);
  Serial.print('/');
  Serial.print(route.count);
  Serial.print("] ");
  Serial.println(RouteParser::opLabel(step, label, sizeof(label)));

  switch (step.op) {
    case OP_STOP:
      finishRoute();
      break;

    case OP_FORWARD: {
      moveTargetMs  = (uint32_t)cal.baseStartMs + (uint32_t)step.cells * (uint32_t)cal.msPer10cm;
      moveTimeoutMs = (uint32_t)((float)moveTargetMs * 1.5f) + 1500u;
      if (moveTimeoutMs > MAX_MOVE_TIMEOUT_MS) moveTimeoutMs = MAX_MOVE_TIMEOUT_MS;
      legStartEstCmX10 = estimatedCmX10;
      moveTargetYaw = sensors.yawDeg();
      sensors.resetObstacleCount();
      sensors.resetSonarFreshness();
      motors.setEnabled(true);
      setState(STATE_MOVING_FWD);
      break;
    }

    case OP_LEFT:
    case OP_RIGHT:
    case OP_UTURN: {
      if (cal.requireImu && !sensors.isImuReady()) {
        emergencyStopAndLatch(FAULT_IMU_INIT, "Turn requires MPU6050");
        return;
      }
      turnUseGyro  = sensors.isImuReady();
      turnStartYaw = sensors.yawDeg();
      if (step.op == OP_LEFT) {
        turnDirSign   = +1;
        turnTargetDeg = cal.leftTurnDeg;
        turnTargetMs  = cal.turnLeftMs;
        turnTimeoutMs = MAX_TURN_90_TIMEOUT_MS;
      } else if (step.op == OP_RIGHT) {
        turnDirSign   = -1;
        turnTargetDeg = cal.rightTurnDeg;
        turnTargetMs  = cal.turnRightMs;
        turnTimeoutMs = MAX_TURN_90_TIMEOUT_MS;
      } else {
        turnDirSign   = -1; // Default U-turn CW
        turnTargetDeg = cal.rightTurnDeg * 2.0f;
        turnTargetMs  = (uint32_t)cal.turnRightMs * 2u;
        turnTimeoutMs = MAX_TURN_180_TIMEOUT_MS;
      }
      if (!turnUseGyro) {
        Serial.print("[TURN] Timed fallback (no IMU): ");
        Serial.print(turnTargetMs);
        Serial.println(" ms");
      }
      motors.setEnabled(true);
      setState(STATE_TURNING);
      break;
    }
  }
}

static void updateStateMachine() {
  uint32_t elapsed = millis() - stateStartMs;

  switch (state) {
    case STATE_IDLE:
    case STATE_DONE:
    case STATE_FAULT:
      // Motors stay strictly OFF
      break;

    case STATE_GYRO_CAL: {
      int8_t rc = sensors.pollGyroCal();
      if (rc == 1) {
        Serial.print("[CAL] Gyro Z bias = ");
        Serial.print(sensors.gyroZBiasDegS(), 3);
        Serial.print(" deg/s, spread = ");
        Serial.print(sensors.calSpreadDegS(), 3);
        Serial.println(" deg/s");
        Serial.println("[ARM] Hands clear! Moving in 1.5 s (press button to cancel)...");
        setState(STATE_COUNTDOWN);
      } else if (rc == -1) {
        emergencyStopAndLatch(FAULT_IMU_UNSTABLE, "Keep rover completely still during cal");
      }
      break;
    }

    case STATE_COUNTDOWN:
      if (elapsed >= START_COUNTDOWN_MS) {
        sensors.resetYaw(0.0f);
        setState(STATE_STEP_START);
      }
      break;

    case STATE_STEP_START:
      startNextStep();
      break;

    case STATE_MOVING_FWD: {
      // Safety interlocks
      if (remoteRun && !netLink.isCommFresh(DEFAULT_COMM_TIMEOUT_MS)) {
        emergencyStopAndLatch(FAULT_COMM_LOST, "Backend link lost during wireless dispatch");
        return;
      }
      if (cal.requireImu && !sensors.isImuFresh()) {
        emergencyStopAndLatch(FAULT_IMU_STALE, "No fresh MPU6050 data");
        return;
      }
      if (sensors.isObstacleConfirmed()) {
        char buf[32];
        snprintf(buf, sizeof(buf), "%.1f cm <= %.1f cm", sensors.sonarCm(), cal.obstacleStopCm);
        emergencyStopAndLatch(FAULT_OBSTACLE, buf);
        return;
      }
      if (cal.requireSonar && !sensors.isSonarFresh()) {
        emergencyStopAndLatch(FAULT_SONAR_TIMEOUT, "No valid HC-SR04 echo");
        return;
      }
      if (elapsed >= moveTimeoutMs) {
        emergencyStopAndLatch(FAULT_MOVE_TIMEOUT, "Forward segment exceeded timeout");
        return;
      }

      if (elapsed >= moveTargetMs) {
        motors.setEnabled(false);
        estimatedCmX10 = legStartEstCmX10 + (uint32_t)route.steps[stepIndex].cells * 100u;
        ++stepIndex;
        forceHeartbeat = remoteRun;
        setState(STATE_STEP_SETTLE);
        return;
      }
      // Update honest timed progress estimate
      if (moveTargetMs > 0) {
        uint32_t segCmX10 = (uint32_t)route.steps[stepIndex].cells * 100u;
        estimatedCmX10 = legStartEstCmX10 + (uint32_t)(((uint64_t)segCmX10 * elapsed) / moveTargetMs);
      }

      // Smooth end-of-segment slowdown during last 15% of move
      uint32_t remainMs = moveTargetMs - elapsed;
      int16_t basePwm = (int16_t)cal.drivePwm;
      if (remainMs < 140 && cal.minPwm < cal.drivePwm) {
        basePwm = (int16_t)cal.minPwm;
      }

      // Gyro heading correction (positive error = drifted CW, need CCW -> boost right)
      int16_t corr = 0;
      if (sensors.isImuReady()) {
        float errDeg = moveTargetYaw - sensors.yawDeg();
        float raw    = errDeg * cal.kpYaw;
        if (raw >  (float)cal.maxYawCorrPwm) raw =  (float)cal.maxYawCorrPwm;
        if (raw < -(float)cal.maxYawCorrPwm) raw = -(float)cal.maxYawCorrPwm;
        corr = (int16_t)roundf(raw);
      }

      // CCW (positive yaw) requires right > left
      int16_t leftPwm  = basePwm - corr;
      int16_t rightPwm = basePwm + corr;
      motors.setDifferentialTarget(leftPwm, rightPwm, cal);
      break;
    }

    case STATE_TURNING: {
      if (remoteRun && !netLink.isCommFresh(DEFAULT_COMM_TIMEOUT_MS)) {
        emergencyStopAndLatch(FAULT_COMM_LOST, "Backend link lost during wireless turn");
        return;
      }
      if (cal.requireImu && !sensors.isImuFresh()) {
        emergencyStopAndLatch(FAULT_IMU_STALE, "Lost MPU6050 during turn");
        return;
      }
      if (elapsed >= turnTimeoutMs) {
        emergencyStopAndLatch(FAULT_TURN_TIMEOUT, "Turn exceeded timeout");
        return;
      }

      if (turnUseGyro) {
        float deltaDeg = (sensors.yawDeg() - turnStartYaw) * (float)turnDirSign;
        if (deltaDeg < -TURN_OPPOSITE_ABORT_DEG) {
          emergencyStopAndLatch(FAULT_GYRO_WRONG_SIGN, "Check gyro_sign or motor direction");
          return;
        }
        float targetCut = turnTargetDeg - cal.turnLeadDeg;
        if (targetCut < 15.0f) targetCut = 15.0f;
        if (deltaDeg >= targetCut) {
          motors.setEnabled(false);
          Serial.print("[TURN] Gyro cut at ");
          Serial.print(deltaDeg, 1);
          Serial.print(" deg (target ");
          Serial.print(turnTargetDeg, 1);
          Serial.println(" deg)");
          ++stepIndex;
          setState(STATE_STEP_SETTLE);
          return;
        }
        float remainDeg = turnTargetDeg - deltaDeg;
        int16_t pwm = (remainDeg <= cal.turnSlowWinDeg) ? (int16_t)cal.turnMinPwm
                                                        : (int16_t)cal.turnPwm;
        int16_t leftPwm  = (turnDirSign > 0) ? -pwm :  pwm;
        int16_t rightPwm = (turnDirSign > 0) ?  pwm : -pwm;
        motors.setDifferentialTarget(leftPwm, rightPwm, cal);
      } else {
        // Open-loop timed turn fallback (motors-only mode without MPU6050)
        if (elapsed >= turnTargetMs) {
          motors.setEnabled(false);
          Serial.print("[TURN] Timed done at ");
          Serial.print(elapsed);
          Serial.println(" ms");
          ++stepIndex;
          setState(STATE_STEP_SETTLE);
          return;
        }
        int16_t pwm = ((turnTargetMs - elapsed) < 120 && cal.turnMinPwm < cal.turnPwm)
                      ? (int16_t)cal.turnMinPwm : (int16_t)cal.turnPwm;
        int16_t leftPwm  = (turnDirSign > 0) ? -pwm :  pwm;
        int16_t rightPwm = (turnDirSign > 0) ?  pwm : -pwm;
        motors.setDifferentialTarget(leftPwm, rightPwm, cal);
      }
      break;
    }

    case STATE_STEP_SETTLE:
      if (elapsed >= STEP_SETTLE_MS) {
        setState(STATE_STEP_START);
      }
      break;

    case STATE_BENCH_PULSE:
      if (elapsed >= benchDurationMs) {
        motors.setEnabled(false);
        setState(STATE_IDLE);
        Serial.println("[BENCH] Pulse complete -> IDLE");
      }
      break;
  }
}

// ---------------------------------------------------------------------------
// Serial Bench & Calibration CLI (115200 baud; inert when untethered)
// ---------------------------------------------------------------------------
static void printRoute() {
  Serial.print("Route text: ");
  for (size_t i = 0; routeText[i]; ++i) {
    Serial.print(routeText[i] == '\n' ? ';' : routeText[i]);
  }
  Serial.println();
  if (!route.ok) {
    Serial.print("Route INVALID: ");
    Serial.println(route.error);
    return;
  }
  Serial.print("Steps (");
  Serial.print(route.count);
  Serial.print(", total forward ");
  Serial.print(route.totalCm);
  Serial.println(" cm):");
  for (uint8_t i = 0; i < route.count; ++i) {
    char buf[32];
    Serial.print("  ");
    Serial.print(i + 1);
    Serial.print(". ");
    Serial.println(RouteParser::opLabel(route.steps[i], buf, sizeof(buf)));
  }
}

static void printCalibration() {
  Serial.println("--- Calibration (RAM) ---");
  Serial.print("  pwm=");          Serial.print(cal.drivePwm);
  Serial.print(" min_pwm=");       Serial.print(cal.minPwm);
  Serial.print(" turn_pwm=");      Serial.print(cal.turnPwm);
  Serial.print(" turn_min_pwm=");  Serial.print(cal.turnMinPwm);
  Serial.print(" ramp=");          Serial.println(cal.rampPwmPerSec);

  Serial.print("  l_trim=");       Serial.print(cal.leftTrimPct);
  Serial.print("% r_trim=");       Serial.print(cal.rightTrimPct);
  Serial.print("% inv=[FL:");      Serial.print(cal.invMotor[0]);
  Serial.print(" RL:");            Serial.print(cal.invMotor[1]);
  Serial.print(" FR:");            Serial.print(cal.invMotor[2]);
  Serial.print(" RR:");            Serial.print(cal.invMotor[3]);
  Serial.println("]");

  Serial.print("  ms_10cm=");      Serial.print(cal.msPer10cm);
  Serial.print(" start_ms=");      Serial.print(cal.baseStartMs);
  Serial.print(" turn_l_ms=");     Serial.print(cal.turnLeftMs);
  Serial.print(" turn_r_ms=");     Serial.print(cal.turnRightMs);
  Serial.print(" obs_cm=");        Serial.println(cal.obstacleStopCm, 1);

  Serial.print("  gyro_sign=");    Serial.print(cal.gyroZSign);
  Serial.print(" kp_yaw=");        Serial.print(cal.kpYaw, 2);
  Serial.print(" max_yaw_corr=");  Serial.print(cal.maxYawCorrPwm);
  Serial.print(" left_deg=");      Serial.print(cal.leftTurnDeg, 1);
  Serial.print(" right_deg=");     Serial.print(cal.rightTurnDeg, 1);
  Serial.print(" turn_lead=");     Serial.println(cal.turnLeadDeg, 1);

  Serial.print("  req_imu=");      Serial.print(cal.requireImu);
  Serial.print(" req_sonar=");     Serial.print(cal.requireSonar);
  Serial.print(" sleep_pin=");     Serial.println(cal.sleepPin);
}

static void printStatus() {
  Serial.print("FW: "); Serial.print(HAUHIS_FW_NAME);
  Serial.print(" v");   Serial.println(HAUHIS_FW_VERSION);
  Serial.print("State: "); Serial.print(stateName(state));
  Serial.print(" | Fault: "); Serial.print(faultName(lastFault));
  Serial.print(" | Step: "); Serial.print(stepIndex);
  Serial.print('/'); Serial.println(route.count);
  Serial.print("IMU: "); Serial.print(sensors.isImuReady() ? "OK" : "MISSING");
  Serial.print(" yaw="); Serial.print(sensors.yawDeg(), 2);
  Serial.print(" gz=");  Serial.print(sensors.gyroZDegS(), 2);
  Serial.print(" bias="); Serial.println(sensors.gyroZBiasDegS(), 3);
  Serial.print("Sonar: ");
  if (sensors.isSonarValid()) {
    Serial.print(sensors.sonarCm(), 1);
    Serial.print(" cm");
  } else {
    Serial.print("INVALID/TIMEOUT");
  }
  Serial.print(" | Btn(BOOT/GPIO0)=");
  Serial.println(digitalRead(PIN_START_STOP_BTN) == LOW ? "PRESSED" : "RELEASED");
  Serial.print("WiFi: ");
  Serial.print(netLink.isConnected() ? "CONNECTED" : "DISCONNECTED");
  Serial.print(" ssid="); Serial.print(netLink.ssid());
  Serial.print(" ip=");   Serial.print(netLink.localIp());
  Serial.print(" rssi="); Serial.print(netLink.rssi());
  Serial.print(" mac=");  Serial.println(netLink.macAddress());
  Serial.print("Backend: "); Serial.print(netLink.backendUrl());
  Serial.print(" | Dispatch: "); Serial.print(dispatchStatus);
  Serial.print(" id="); Serial.println(activeDispatchId[0] ? activeDispatchId : lastDispatchId);
  printCalibration();
  printRoute();
}

static void printHelp() {
  Serial.println("Commands (115200 baud, newline):");
  Serial.println("  HELP | STATUS | SENSORS | CALGYRO | ROUTE | CLEAR | STOP (or X)");
  Serial.println("  TEST <1-4> <FWD|REV> <ms<=1500> [pwm]");
  Serial.println("  DRIVE <FWD|REV|LEFT|RIGHT> <ms<=3000> [pwm]");
  Serial.println("  SET <key> <val>   (pwm,min_pwm,turn_pwm,turn_min_pwm,ramp,l_trim,r_trim,");
  Serial.println("                     inv_fl,inv_rl,inv_fr,inv_rr,ms_10cm,start_ms,turn_l_ms,");
  Serial.println("                     turn_r_ms,gyro_sign,kp_yaw,max_yaw_corr,left_deg,");
  Serial.println("                     right_deg,turn_slow,turn_lead,obs_cm,req_imu,req_sonar,sleep_pin)");
  Serial.println("  SAVE | LOAD | RESETCAL");
  Serial.println("  SETROUTE <F3;R;F2;STOP> | RESETROUTE");
  Serial.println("  SET wifi_ssid <ssid> | SET wifi_pass <pass> | SET backend_url <http://ip:8000>");
  Serial.println("  WIFI | CLEARDISP");
  Serial.println("Note: Standalone runs use BOOT (GPIO0). Wireless runs require armed POST /dispatch.");
}

static void handleSet(const char* key, const char* valStr) {
  long  iv = atol(valStr);
  float fv = (float)atof(valStr);

  if      (!strcasecmp(key, "pwm"))          cal.drivePwm       = (uint16_t)constrain(iv, 0, 255);
  else if (!strcasecmp(key, "min_pwm"))      cal.minPwm         = (uint16_t)constrain(iv, 0, 255);
  else if (!strcasecmp(key, "turn_pwm"))     cal.turnPwm        = (uint16_t)constrain(iv, 0, 255);
  else if (!strcasecmp(key, "turn_min_pwm")) cal.turnMinPwm     = (uint16_t)constrain(iv, 0, 255);
  else if (!strcasecmp(key, "ramp"))         cal.rampPwmPerSec  = (uint16_t)constrain(iv, 0, 5000);
  else if (!strcasecmp(key, "l_trim"))       cal.leftTrimPct    = (uint16_t)constrain(iv, 50, 150);
  else if (!strcasecmp(key, "r_trim"))       cal.rightTrimPct   = (uint16_t)constrain(iv, 50, 150);
  else if (!strcasecmp(key, "inv_fl"))       cal.invMotor[0]    = iv ? 1 : 0;
  else if (!strcasecmp(key, "inv_rl"))       cal.invMotor[1]    = iv ? 1 : 0;
  else if (!strcasecmp(key, "inv_fr"))       cal.invMotor[2]    = iv ? 1 : 0;
  else if (!strcasecmp(key, "inv_rr"))       cal.invMotor[3]    = iv ? 1 : 0;
  else if (!strcasecmp(key, "ms_10cm"))      cal.msPer10cm      = (uint16_t)constrain(iv, 50, 5000);
  else if (!strcasecmp(key, "start_ms"))     cal.baseStartMs    = (uint16_t)constrain(iv, 0, 2000);
  else if (!strcasecmp(key, "turn_l_ms"))    cal.turnLeftMs     = (uint16_t)constrain(iv, 50, 5000);
  else if (!strcasecmp(key, "turn_r_ms"))    cal.turnRightMs    = (uint16_t)constrain(iv, 50, 5000);
  else if (!strcasecmp(key, "gyro_sign"))    cal.gyroZSign      = (iv < 0) ? -1 : 1;
  else if (!strcasecmp(key, "kp_yaw"))       cal.kpYaw          = constrain(fv, 0.0f, 15.0f);
  else if (!strcasecmp(key, "max_yaw_corr")) cal.maxYawCorrPwm  = (uint16_t)constrain(iv, 0, 120);
  else if (!strcasecmp(key, "left_deg"))     cal.leftTurnDeg    = constrain(fv, 30.0f, 150.0f);
  else if (!strcasecmp(key, "right_deg"))    cal.rightTurnDeg   = constrain(fv, 30.0f, 150.0f);
  else if (!strcasecmp(key, "turn_slow"))    cal.turnSlowWinDeg = constrain(fv, 5.0f, 60.0f);
  else if (!strcasecmp(key, "turn_lead"))    cal.turnLeadDeg    = constrain(fv, 0.0f, 25.0f);
  else if (!strcasecmp(key, "obs_cm"))       cal.obstacleStopCm = constrain(fv, 5.0f, 150.0f);
  else if (!strcasecmp(key, "req_imu"))      cal.requireImu     = iv ? 1 : 0;
  else if (!strcasecmp(key, "req_sonar"))    cal.requireSonar   = iv ? 1 : 0;
  else if (!strcasecmp(key, "sleep_pin")) {
    cal.sleepPin = (int8_t)constrain(iv, -1, 33);
    motors.configureSleepPin(cal);
  } else {
    Serial.print("Unknown key: ");
    Serial.println(key);
    return;
  }
  Serial.println("OK (in RAM - run SAVE to persist in NVS)");
}

static void processCliLine(char* line) {
  while (*line == ' ' || *line == '\t') ++line;
  if (!*line) return;

  // Immediate cancel anywhere
  if (!strcasecmp(line, "X") || !strcasecmp(line, "STOP")) {
    emergencyStopAndLatch(FAULT_SERIAL_STOP, "Serial command");
    return;
  }

  // Handle SET wifi_ssid / wifi_pass / backend_url preserving spaces in SSID/pass
  if (!strncasecmp(line, "SET wifi_ssid ", 14)) {
    RoverStorage::saveStringKey(RoverStorage::KEY_WIFI_SSID, line + 14);
    netLink.configure(String(line + 14),
                      RoverStorage::loadStringKey(RoverStorage::KEY_WIFI_PASS, DEFAULT_WIFI_PASS),
                      RoverStorage::loadStringKey(RoverStorage::KEY_BACKEND_URL, DEFAULT_BACKEND_URL));
    Serial.println("wifi_ssid SAVED to NVS (type WIFI to reconnect).");
    return;
  }
  if (!strncasecmp(line, "SET wifi_pass ", 14)) {
    RoverStorage::saveStringKey(RoverStorage::KEY_WIFI_PASS, line + 14);
    netLink.configure(RoverStorage::loadStringKey(RoverStorage::KEY_WIFI_SSID, DEFAULT_WIFI_SSID),
                      String(line + 14),
                      RoverStorage::loadStringKey(RoverStorage::KEY_BACKEND_URL, DEFAULT_BACKEND_URL));
    Serial.println("wifi_pass SAVED to NVS (type WIFI to reconnect).");
    return;
  }
  if (!strncasecmp(line, "SET backend_url ", 16)) {
    RoverStorage::saveStringKey(RoverStorage::KEY_BACKEND_URL, line + 16);
    netLink.configure(RoverStorage::loadStringKey(RoverStorage::KEY_WIFI_SSID, DEFAULT_WIFI_SSID),
                      RoverStorage::loadStringKey(RoverStorage::KEY_WIFI_PASS, DEFAULT_WIFI_PASS),
                      String(line + 16));
    Serial.println("backend_url SAVED to NVS.");
    return;
  }

  // Handle SETROUTE <text> preserving remainder
  if (!strncasecmp(line, "SETROUTE ", 9)) {
    const char* raw = line + 9;
    ParsedRoute test = RouteParser::parse(raw);
    if (!test.ok) {
      Serial.print("Route rejected: ");
      Serial.println(test.error);
      return;
    }
    strncpy(routeText, raw, sizeof(routeText) - 1);
    routeText[sizeof(routeText) - 1] = '\0';
    route = test;
    bool saved = RoverStorage::saveRouteText(routeText);
    Serial.println(saved ? "Route validated and SAVED to NVS." : "Route valid in RAM, NVS SAVE failed!");
    printRoute();
    return;
  }

  // Tokenize
  char* tok[6] = {nullptr};
  int argc = 0;
  char* s = line;
  while (*s && argc < 6) {
    while (*s == ' ' || *s == '\t') ++s;
    if (!*s) break;
    tok[argc++] = s;
    while (*s && *s != ' ' && *s != '\t') ++s;
    if (*s) *s++ = '\0';
  }
  if (argc == 0) return;

  if (!strcasecmp(tok[0], "HELP")) {
    printHelp();
  } else if (!strcasecmp(tok[0], "STATUS")) {
    printStatus();
  } else if (!strcasecmp(tok[0], "ROUTE")) {
    printRoute();
  } else if (!strcasecmp(tok[0], "WIFI")) {
    netLink.reconnectNow();
  } else if (!strcasecmp(tok[0], "CLEARDISP")) {
    activeDispatchId[0] = '\0';
    lastDispatchId[0]   = '\0';
    RoverStorage::saveStringKey(RoverStorage::KEY_LAST_DISP, "");
    strncpy(dispatchStatus, "IDLE", sizeof(dispatchStatus) - 1);
    Serial.println("Last dispatch_id cleared.");
  } else if (!strcasecmp(tok[0], "CLEAR")) {
    handleNetReset();
    Serial.println("Cleared -> IDLE");
  } else if (!strcasecmp(tok[0], "SENSORS")) {
    Serial.print("IMU="); Serial.print(sensors.isImuReady() ? "OK" : "MISSING");
    Serial.print(" yaw="); Serial.print(sensors.yawDeg(), 2);
    Serial.print(" gz=");  Serial.print(sensors.gyroZDegS(), 2);
    Serial.print(" ax=");  Serial.print(sensors.accelX(), 2);
    Serial.print(" ay=");  Serial.print(sensors.accelY(), 2);
    Serial.print(" az=");  Serial.print(sensors.accelZ(), 2);
    Serial.print(" | Sonar=");
    if (sensors.isSonarValid()) { Serial.print(sensors.sonarCm(), 1); Serial.print("cm"); }
    else Serial.print("INVALID");
    Serial.println();
  } else if (!strcasecmp(tok[0], "CALGYRO")) {
    if (state != STATE_IDLE) {
      Serial.println("Must be in IDLE to run CALGYRO.");
      return;
    }
    Serial.println("Keep rover still (~1 s)...");
    sensors.startGyroCal();
    uint32_t t0 = millis();
    int8_t rc = 0;
    while ((rc = sensors.pollGyroCal()) == 0 && (millis() - t0) < 3500) delay(5);
    if (rc == 1) {
      Serial.print("OK bias="); Serial.print(sensors.gyroZBiasDegS(), 3);
      Serial.print(" deg/s spread="); Serial.print(sensors.calSpreadDegS(), 3);
      Serial.println(" deg/s");
    } else {
      Serial.println("FAIL (IMU missing or rover moved)");
    }
  } else if (!strcasecmp(tok[0], "SET") && argc >= 3) {
    handleSet(tok[1], tok[2]);
  } else if (!strcasecmp(tok[0], "SAVE")) {
    Serial.println(RoverStorage::saveCalibration(cal) ? "Calibration SAVED to NVS." : "NVS SAVE FAILED!");
  } else if (!strcasecmp(tok[0], "LOAD")) {
    Serial.println(RoverStorage::loadCalibration(cal) ? "Calibration LOADED from NVS." : "No valid NVS cal; defaults loaded.");
    motors.configureSleepPin(cal);
  } else if (!strcasecmp(tok[0], "RESETCAL")) {
    cal = RoverStorage::defaultCalibration();
    motors.configureSleepPin(cal);
    Serial.println("Defaults loaded into RAM (run SAVE to overwrite NVS).");
  } else if (!strcasecmp(tok[0], "RESETROUTE")) {
    strncpy(routeText, DEFAULT_ROUTE_TEXT, sizeof(routeText) - 1);
    routeText[sizeof(routeText) - 1] = '\0';
    route = RouteParser::parse(routeText);
    Serial.println(RoverStorage::saveRouteText(routeText) ? "Default inverted-L route restored & SAVED." : "Default restored in RAM only.");
  } else if (!strcasecmp(tok[0], "TEST") && argc >= 4) {
    if (state != STATE_IDLE) { Serial.println("Clear to IDLE first."); return; }
    int num = atoi(tok[1]);
    if (num < 1 || num > 4) { Serial.println("Motor must be 1..4."); return; }
    int16_t dir = !strcasecmp(tok[2], "FWD") ? 1 : (!strcasecmp(tok[2], "REV") ? -1 : 0);
    if (!dir) { Serial.println("Dir must be FWD or REV."); return; }
    uint32_t ms = (uint32_t)constrain(atol(tok[3]), 50, MAX_BENCH_PULSE_MS);
    int16_t pwm = (argc >= 5) ? (int16_t)constrain(atol(tok[4]), 0, 255) : (int16_t)cal.drivePwm;

    Serial.print("[BENCH] Motor "); Serial.print(num);
    Serial.print(dir > 0 ? " FWD " : " REV ");
    Serial.print(ms); Serial.print(" ms pwm="); Serial.println(pwm);
    benchDurationMs = ms;
    motors.setEnabled(true);
    motors.setSingleTarget((MotorId)(num - 1), dir * pwm, cal);
    setState(STATE_BENCH_PULSE);
  } else if (!strcasecmp(tok[0], "DRIVE") && argc >= 3) {
    if (state != STATE_IDLE) { Serial.println("Clear to IDLE first."); return; }
    uint32_t ms = (uint32_t)constrain(atol(tok[2]), 50, MAX_BENCH_DRIVE_MS);
    int16_t pwm = (argc >= 4) ? (int16_t)constrain(atol(tok[3]), 0, 255) : (int16_t)cal.drivePwm;
    int16_t lp = 0, rp = 0;
    if      (!strcasecmp(tok[1], "FWD"))   { lp =  pwm; rp =  pwm; }
    else if (!strcasecmp(tok[1], "REV"))   { lp = -pwm; rp = -pwm; }
    else if (!strcasecmp(tok[1], "LEFT"))  { lp = -pwm; rp =  pwm; }
    else if (!strcasecmp(tok[1], "RIGHT")) { lp =  pwm; rp = -pwm; }
    else { Serial.println("Use FWD, REV, LEFT, or RIGHT."); return; }

    Serial.print("[BENCH] DRIVE "); Serial.print(tok[1]);
    Serial.print(" "); Serial.print(ms); Serial.print(" ms pwm="); Serial.println(pwm);
    benchDurationMs = ms;
    motors.setEnabled(true);
    motors.setDifferentialTarget(lp, rp, cal);
    setState(STATE_BENCH_PULSE);
  } else {
    Serial.println("Unknown command. Type HELP.");
  }
}

static void pollSerialCli() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      cliBuf[cliLen] = '\0';
      processCliLine(cliBuf);
      cliLen = 0;
    } else if (cliLen + 1 < sizeof(cliBuf)) {
      cliBuf[cliLen++] = c;
    }
  }
}

// ---------------------------------------------------------------------------
// Arduino Entry Points
// ---------------------------------------------------------------------------
void setup() {
  // 1. SAFETY FIRST: Force all 8 motor pins LOW before anything else!
  cal = RoverStorage::defaultCalibration();
  motors.begin(cal);

  // 2. Status LED & Start/Stop button
#if STATUS_LED_ENABLED
  pinMode(PIN_STATUS_LED, OUTPUT);
  digitalWrite(PIN_STATUS_LED, LOW);
#endif
  pinMode(PIN_START_STOP_BTN, INPUT_PULLUP);

  // 3. Serial diagnostics (optional; zero effect when untethered)
  Serial.begin(SERIAL_BAUD);
  Serial.println();
  Serial.print(HAUHIS_FW_NAME);
  Serial.print(" v");
  Serial.println(HAUHIS_FW_VERSION);

  // 4. Load persisted calibration & route from ESP32 NVS
  bool calLoaded = RoverStorage::loadCalibration(cal);
  motors.configureSleepPin(cal);
  bool routeLoaded = RoverStorage::loadRouteText(routeText, sizeof(routeText));
  route = RouteParser::parse(routeText);
  if (!route.ok) {
    Serial.print("[WARN] Stored route invalid (");
    Serial.print(route.error);
    Serial.println("); falling back to default inverted-L.");
    strncpy(routeText, DEFAULT_ROUTE_TEXT, sizeof(routeText) - 1);
    routeText[sizeof(routeText) - 1] = '\0';
    route = RouteParser::parse(routeText);
  }

  // 5. Initialize movement sensors (custom I2C 32/33 + non-blocking HC-SR04)
  bool imuOk = sensors.begin();

  // 5B. Restore last dispatch ID + start non-blocking Wi-Fi / HTTP server
  String prevDisp = RoverStorage::loadStringKey(RoverStorage::KEY_LAST_DISP, "");
  strncpy(lastDispatchId, prevDisp.c_str(), sizeof(lastDispatchId) - 1);
  lastDispatchId[sizeof(lastDispatchId) - 1] = '\0';
  netLink.configure(
    RoverStorage::loadStringKey(RoverStorage::KEY_WIFI_SSID, DEFAULT_WIFI_SSID),
    RoverStorage::loadStringKey(RoverStorage::KEY_WIFI_PASS, DEFAULT_WIFI_PASS),
    RoverStorage::loadStringKey(RoverStorage::KEY_BACKEND_URL, DEFAULT_BACKEND_URL)
  );
  netLink.setCallbacks(buildStatusJson, handleNetDispatch, handleNetStop, handleNetReset);
  netLink.begin();

  // 6. Boot summary — strictly IDLE until deliberate button hold or armed dispatch
  Serial.print("Cal: ");   Serial.println(calLoaded ? "NVS" : "DEFAULTS (uncalibrated!)");
  Serial.print("Route: "); Serial.println(routeLoaded ? "NVS" : "DEFAULT (F3;STOP)");
  Serial.print("IMU: ");   Serial.println(imuOk ? "MPU6050 OK (SDA=32, SCL=33)" : "NOT DETECTED");
  Serial.println("State: IDLE. Motors OFF. Hold BOOT button (GPIO0) 0.65 s or send armed POST /dispatch.");
  Serial.println("Type HELP for serial bench/calibration/Wi-Fi commands.");
  setState(STATE_IDLE);
}

void loop() {
  bool integrateYaw = (state == STATE_MOVING_FWD || state == STATE_TURNING);
  sensors.update(cal, integrateYaw);
  updateButton();
  pollSerialCli();
  bool sendNow = forceHeartbeat;
  forceHeartbeat = false;
  netLink.update(sendNow);
  updateStateMachine();
  motors.update(cal);
  updateStatusLed();
}
