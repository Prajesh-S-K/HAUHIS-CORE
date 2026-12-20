#pragma once
// HAUHIS Standalone Rover v1.0 — Shared Types & Constants

#include <stdint.h>

enum MotorId : uint8_t {
  MOTOR_FL = 0, // Wheel 1: Front left  (16, 17)
  MOTOR_RL = 1, // Wheel 2: Rear left   (18, 19)
  MOTOR_FR = 2, // Wheel 3: Front right (21, 22)
  MOTOR_RR = 3, // Wheel 4: Rear right  (25, 26)
  MOTOR_COUNT = 4
};

enum RoverState : uint8_t {
  STATE_IDLE = 0,         // Boot state: motors OFF, waiting for start button
  STATE_GYRO_CAL,         // Stationary gyro bias calibration before run
  STATE_COUNTDOWN,        // Hands-clear delay before first movement
  STATE_STEP_START,       // Initialize current route step
  STATE_MOVING_FWD,       // Timed forward move with gyro heading trim
  STATE_TURNING,          // Gyro-assisted L / R / U turn
  STATE_STEP_SETTLE,      // Brief coast pause between route steps
  STATE_DONE,             // Route complete, motors OFF permanently until reset
  STATE_FAULT,            // Fault/abort latch, motors OFF permanently until cleared
  STATE_BENCH_PULSE       // Serial-commanded bounded wheels-raised test
};

enum FaultCode : uint8_t {
  FAULT_NONE = 0,
  FAULT_BUTTON_ABORT,
  FAULT_SERIAL_STOP,
  FAULT_OBSTACLE,
  FAULT_IMU_INIT,
  FAULT_IMU_STALE,
  FAULT_IMU_UNSTABLE,
  FAULT_SONAR_TIMEOUT,
  FAULT_MOVE_TIMEOUT,
  FAULT_TURN_TIMEOUT,
  FAULT_GYRO_WRONG_SIGN,
  FAULT_INVALID_ROUTE,
  FAULT_REMOTE_STOP,
  FAULT_COMM_LOST
};

enum RouteOp : uint8_t {
  OP_FORWARD = 0, // F<N> where N = 1..99 (10 cm per block)
  OP_LEFT,        // L (90° left)
  OP_RIGHT,       // R (90° right)
  OP_UTURN,       // U (180° turn — matches HAUHIS-CORE grid-routes.js U_TURN)
  OP_STOP         // STOP (terminate route)
};

struct RouteStep {
  RouteOp op;
  uint8_t cells; // Valid for OP_FORWARD (1..99); 0 otherwise
};

struct CalibrationData {
  uint16_t schemaVersion;
  uint16_t drivePwm;
  uint16_t minPwm;
  uint16_t turnPwm;
  uint16_t turnMinPwm;
  uint16_t rampPwmPerSec;
  uint16_t leftTrimPct;
  uint16_t rightTrimPct;
  uint8_t  invMotor[MOTOR_COUNT]; // 0=normal, 1=inverted
  uint16_t msPer10cm;
  uint16_t baseStartMs;
  uint16_t turnLeftMs;            // Timed 90 deg left fallback (when IMU absent)
  uint16_t turnRightMs;           // Timed 90 deg right fallback (when IMU absent)
  int8_t   gyroZSign;             // +1 or -1
  float    kpYaw;
  uint16_t maxYawCorrPwm;
  float    leftTurnDeg;
  float    rightTurnDeg;
  float    turnSlowWinDeg;
  float    turnLeadDeg;
  float    obstacleStopCm;
  uint8_t  requireImu;
  uint8_t  requireSonar;
  int8_t   sleepPin;              // -1 if unmanaged, else GPIO (e.g., 23)
  uint8_t  sleepActiveHigh;       // DRV8833 nSLEEP is HIGH=enabled (1)
  uint32_t checksum;
};

inline const char* stateName(RoverState s) {
  switch (s) {
    case STATE_IDLE:        return "IDLE";
    case STATE_GYRO_CAL:    return "GYRO_CAL";
    case STATE_COUNTDOWN:   return "COUNTDOWN";
    case STATE_STEP_START:  return "STEP_START";
    case STATE_MOVING_FWD:  return "MOVING_FWD";
    case STATE_TURNING:     return "TURNING";
    case STATE_STEP_SETTLE: return "STEP_SETTLE";
    case STATE_DONE:        return "DONE";
    case STATE_FAULT:       return "FAULT";
    case STATE_BENCH_PULSE: return "BENCH_PULSE";
    default:                return "UNKNOWN";
  }
}

inline const char* faultName(FaultCode f) {
  switch (f) {
    case FAULT_NONE:            return "NONE";
    case FAULT_BUTTON_ABORT:    return "BUTTON_ABORT";
    case FAULT_SERIAL_STOP:     return "SERIAL_STOP";
    case FAULT_OBSTACLE:        return "OBSTACLE_DETECTED";
    case FAULT_IMU_INIT:        return "IMU_NOT_FOUND";
    case FAULT_IMU_STALE:       return "IMU_STALE";
    case FAULT_IMU_UNSTABLE:    return "IMU_MOVING_DURING_CAL";
    case FAULT_SONAR_TIMEOUT:   return "SONAR_TIMEOUT";
    case FAULT_MOVE_TIMEOUT:    return "MOVE_TIMEOUT";
    case FAULT_TURN_TIMEOUT:    return "TURN_TIMEOUT";
    case FAULT_GYRO_WRONG_SIGN: return "GYRO_WRONG_DIRECTION";
    case FAULT_INVALID_ROUTE:   return "INVALID_ROUTE";
    case FAULT_REMOTE_STOP:     return "REMOTE_STOP";
    case FAULT_COMM_LOST:       return "COMM_LOST";
    default:                    return "UNKNOWN_FAULT";
  }
}
