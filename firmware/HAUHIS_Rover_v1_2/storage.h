#pragma once
// HAUHIS Standalone Rover v1.0 — ESP32 NVS Persistence (Preferences)
// Persists calibrated parameters and onboard route across power cycles.
// Uses schema version + FNV-1a checksum to reject corrupt/uninitialized NVS data.

#include <Arduino.h>
#include <Preferences.h>
#include "config.h"
#include "types.h"

namespace RoverStorage {

static constexpr const char* NVS_NS         = "hauhis_r1";
static constexpr const char* KEY_CAL_BLOB    = "cal_v2";
static constexpr const char* KEY_ROUTE_TEXT  = "route_v1";
static constexpr const char* KEY_WIFI_SSID   = "wifi_ssid";
static constexpr const char* KEY_WIFI_PASS   = "wifi_pass";
static constexpr const char* KEY_BACKEND_URL = "backend_url";
static constexpr const char* KEY_LAST_DISP   = "last_disp";

inline uint32_t fnv1a(const uint8_t* data, size_t len) {
  uint32_t h = 2166136261u;
  for (size_t i = 0; i < len; ++i) {
    h ^= data[i];
    h *= 16777619u;
  }
  return h;
}

inline uint32_t computeCalChecksum(const CalibrationData& cal) {
  return fnv1a(reinterpret_cast<const uint8_t*>(&cal), offsetof(CalibrationData, checksum));
}

inline CalibrationData defaultCalibration() {
  CalibrationData c{};
  c.schemaVersion   = HAUHIS_CAL_SCHEMA_VER;
  c.drivePwm        = DEFAULT_DRIVE_PWM;
  c.minPwm          = DEFAULT_MIN_PWM;
  c.turnPwm         = DEFAULT_TURN_PWM;
  c.turnMinPwm      = DEFAULT_TURN_MIN_PWM;
  c.rampPwmPerSec   = DEFAULT_RAMP_PWM_PER_SEC;
  c.leftTrimPct     = DEFAULT_LEFT_TRIM_PCT;
  c.rightTrimPct    = DEFAULT_RIGHT_TRIM_PCT;
  c.invMotor[0]     = DEFAULT_INV_FL;
  c.invMotor[1]     = DEFAULT_INV_RL;
  c.invMotor[2]     = DEFAULT_INV_FR;
  c.invMotor[3]     = DEFAULT_INV_RR;
  c.msPer10cm       = DEFAULT_MS_PER_10CM;
  c.baseStartMs     = DEFAULT_BASE_START_MS;
  c.turnLeftMs      = DEFAULT_TURN_LEFT_MS;
  c.turnRightMs     = DEFAULT_TURN_RIGHT_MS;
  c.gyroZSign       = DEFAULT_GYRO_Z_SIGN;
  c.kpYaw           = DEFAULT_KP_YAW;
  c.maxYawCorrPwm   = DEFAULT_MAX_YAW_CORR_PWM;
  c.leftTurnDeg     = DEFAULT_LEFT_TURN_DEG;
  c.rightTurnDeg    = DEFAULT_RIGHT_TURN_DEG;
  c.turnSlowWinDeg  = DEFAULT_TURN_SLOW_WIN_DEG;
  c.turnLeadDeg     = DEFAULT_TURN_LEAD_DEG;
  c.obstacleStopCm  = DEFAULT_OBSTACLE_STOP_CM;
  c.requireImu      = DEFAULT_REQUIRE_IMU;
  c.requireSonar    = DEFAULT_REQUIRE_SONAR;
  c.sleepPin        = PIN_DRV_SLEEP_DEFAULT;
  c.sleepActiveHigh = 1;
  c.checksum        = computeCalChecksum(c);
  return c;
}

inline bool loadCalibration(CalibrationData& out) {
  Preferences prefs;
  if (!prefs.begin(NVS_NS, true)) {
    out = defaultCalibration();
    return false;
  }
  size_t sz = prefs.getBytesLength(KEY_CAL_BLOB);
  if (sz != sizeof(CalibrationData)) {
    prefs.end();
    out = defaultCalibration();
    return false;
  }
  CalibrationData tmp{};
  prefs.getBytes(KEY_CAL_BLOB, &tmp, sizeof(tmp));
  prefs.end();

  if (tmp.schemaVersion != HAUHIS_CAL_SCHEMA_VER || tmp.checksum != computeCalChecksum(tmp)) {
    out = defaultCalibration();
    return false;
  }
  // Sanity bounds check
  if (tmp.drivePwm > 255 || tmp.turnPwm > 255 || tmp.msPer10cm < 50 || tmp.msPer10cm > 5000 ||
      tmp.turnLeftMs < 50 || tmp.turnLeftMs > 5000 || tmp.turnRightMs < 50 || tmp.turnRightMs > 5000 ||
      (tmp.gyroZSign != 1 && tmp.gyroZSign != -1)) {
    out = defaultCalibration();
    return false;
  }
  out = tmp;
  return true;
}

inline bool saveCalibration(CalibrationData& cal) {
  cal.schemaVersion = HAUHIS_CAL_SCHEMA_VER;
  cal.checksum      = computeCalChecksum(cal);
  Preferences prefs;
  if (!prefs.begin(NVS_NS, false)) return false;
  size_t written = prefs.putBytes(KEY_CAL_BLOB, &cal, sizeof(cal));
  prefs.end();
  return written == sizeof(cal);
}

inline bool loadRouteText(char* buf, size_t bufLen) {
  if (!buf || bufLen < 8) return false;
  Preferences prefs;
  if (!prefs.begin(NVS_NS, true)) {
    strncpy(buf, DEFAULT_ROUTE_TEXT, bufLen - 1);
    buf[bufLen - 1] = '\0';
    return false;
  }
  String s = prefs.getString(KEY_ROUTE_TEXT, "");
  prefs.end();
  if (s.length() == 0 || s.length() >= bufLen) {
    strncpy(buf, DEFAULT_ROUTE_TEXT, bufLen - 1);
    buf[bufLen - 1] = '\0';
    return false;
  }
  strncpy(buf, s.c_str(), bufLen - 1);
  buf[bufLen - 1] = '\0';
  return true;
}

inline bool saveRouteText(const char* text) {
  if (!text) return false;
  Preferences prefs;
  if (!prefs.begin(NVS_NS, false)) return false;
  size_t written = prefs.putString(KEY_ROUTE_TEXT, text);
  prefs.end();
  return written > 0;
}

inline String loadStringKey(const char* key, const char* fallback = "") {
  Preferences prefs;
  if (!prefs.begin(NVS_NS, true)) return String(fallback);
  String v = prefs.getString(key, fallback);
  prefs.end();
  return v;
}

inline bool saveStringKey(const char* key, const char* value) {
  Preferences prefs;
  if (!prefs.begin(NVS_NS, false)) return false;
  size_t w = prefs.putString(key, value ? value : "");
  prefs.end();
  return w > 0 || (value == nullptr) || value[0] == '\0';
}

} // namespace RoverStorage
