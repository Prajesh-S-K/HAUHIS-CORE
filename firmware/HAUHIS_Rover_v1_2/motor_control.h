#pragma once
// HAUHIS Standalone Rover v1.0 — 4-Wheel DRV8833 Motor Control
// Compatible with ESP32 Arduino core 3.x / 4.x (ledcAttach / ledcWrite).
// Safety: All 8 motor pins driven LOW immediately in begin() before PWM attach.

#include <Arduino.h>
#include "config.h"
#include "types.h"

#if defined(BOARD_HAS_PSRAM)
#warning "BOARD_HAS_PSRAM is defined! On ESP32-WROVER boards GPIO16/17 are reserved for PSRAM. Verify E1 is non-PSRAM WROOM-32 before upload."
#endif

class MotorControl {
 public:
  void begin(const CalibrationData& cal) {
    pins_[MOTOR_FL][0] = PIN_FL_IN1; pins_[MOTOR_FL][1] = PIN_FL_IN2;
    pins_[MOTOR_RL][0] = PIN_RL_IN1; pins_[MOTOR_RL][1] = PIN_RL_IN2;
    pins_[MOTOR_FR][0] = PIN_FR_IN1; pins_[MOTOR_FR][1] = PIN_FR_IN2;
    pins_[MOTOR_RR][0] = PIN_RR_IN1; pins_[MOTOR_RR][1] = PIN_RR_IN2;

    // 1. Force all H-bridge inputs LOW immediately at boot (coast / disabled)
    for (uint8_t m = 0; m < MOTOR_COUNT; ++m) {
      for (uint8_t i = 0; i < 2; ++i) {
        pinMode(pins_[m][i], OUTPUT);
        digitalWrite(pins_[m][i], LOW);
      }
      currentCmd_[m] = 0.0f;
      targetCmd_[m]  = 0.0f;
    }

    // 2. Attach quiet 20 kHz LEDC PWM (ESP32 core 3.x / 4.x API)
    for (uint8_t m = 0; m < MOTOR_COUNT; ++m) {
      for (uint8_t i = 0; i < 2; ++i) {
        ledcAttach(pins_[m][i], MOTOR_PWM_FREQ_HZ, MOTOR_PWM_RES_BITS);
        ledcWrite(pins_[m][i], 0);
      }
    }

    // 3. Configure optional nSLEEP pin ONLY if explicitly enabled in cal
    configureSleepPin(cal);
    setEnabled(false);
    lastUpdateUs_ = micros();
  }

  void configureSleepPin(const CalibrationData& cal) {
    sleepPin_        = cal.sleepPin;
    sleepActiveHigh_ = (cal.sleepActiveHigh != 0);
    if (sleepPin_ >= 0) {
      pinMode(sleepPin_, OUTPUT);
      digitalWrite(sleepPin_, sleepActiveHigh_ ? LOW : HIGH);
    }
  }

  void setEnabled(bool enable) {
    enabled_ = enable;
    if (!enable) {
      stopImmediate();
    }
    if (sleepPin_ >= 0) {
      bool level = enable ? sleepActiveHigh_ : !sleepActiveHigh_;
      digitalWrite(sleepPin_, level ? HIGH : LOW);
    }
  }

  // Immediate zero-duty coast stop on all 4 wheels (bypasses ramping!)
  void stopImmediate() {
    for (uint8_t m = 0; m < MOTOR_COUNT; ++m) {
      targetCmd_[m]  = 0.0f;
      currentCmd_[m] = 0.0f;
      writeWheelRaw(m, 0);
    }
    lastUpdateUs_ = micros();
  }

  // Set target signed PWM (-255..+255) for one wheel (used in bench TEST)
  void setSingleTarget(MotorId id, int16_t signedPwm, const CalibrationData& cal) {
    for (uint8_t m = 0; m < MOTOR_COUNT; ++m) targetCmd_[m] = 0.0f;
    if (id < MOTOR_COUNT) {
      targetCmd_[id] = clampPwm(signedPwm);
    }
    applyDirectionAndTrim(false, cal);
  }

  // Set target differential speeds (leftPwm, rightPwm in -255..+255)
  void setDifferentialTarget(int16_t leftPwm, int16_t rightPwm, const CalibrationData& cal) {
    float l = clampPwm((int16_t)((int32_t)leftPwm  * (int32_t)cal.leftTrimPct  / 100));
    float r = clampPwm((int16_t)((int32_t)rightPwm * (int32_t)cal.rightTrimPct / 100));
    targetCmd_[MOTOR_FL] = l;
    targetCmd_[MOTOR_RL] = l;
    targetCmd_[MOTOR_FR] = r;
    targetCmd_[MOTOR_RR] = r;
    applyDirectionAndTrim(false, cal);
  }

  // Non-blocking slew-rate update for smooth acceleration/deceleration
  void update(const CalibrationData& cal) {
    uint32_t nowUs = micros();
    float dtSec = (float)(nowUs - lastUpdateUs_) * 1e-6f;
    lastUpdateUs_ = nowUs;
    if (dtSec <= 0.0f || dtSec > 0.25f) dtSec = 0.0f;

    if (!enabled_) {
      return;
    }

    float maxDelta = (float)cal.rampPwmPerSec * dtSec;
    if (maxDelta < 1.0f && cal.rampPwmPerSec > 0) {
      // Allow fractional accumulation naturally via float currentCmd_
    }

    for (uint8_t m = 0; m < MOTOR_COUNT; ++m) {
      float diff = targetCmd_[m] - currentCmd_[m];
      if (cal.rampPwmPerSec == 0 || fabs(diff) <= maxDelta) {
        currentCmd_[m] = targetCmd_[m];
      } else {
        currentCmd_[m] += (diff > 0.0f) ? maxDelta : -maxDelta;
      }
      int16_t out = (int16_t)roundf(currentCmd_[m]);
      if (cal.invMotor[m]) out = (int16_t)(-out);
      writeWheelRaw(m, out);
    }
  }

  bool isEnabled() const { return enabled_; }

  float currentPwm(MotorId id) const {
    return (id < MOTOR_COUNT) ? currentCmd_[id] : 0.0f;
  }

 private:
  static float clampPwm(int16_t val) {
    if (val > 255) return 255.0f;
    if (val < -255) return -255.0f;
    return (float)val;
  }

  void applyDirectionAndTrim(bool /*unused*/, const CalibrationData& /*cal*/) {
    // Direction inversion is applied inside update() so slew-rate operates
    // smoothly in logical vehicle frame (forward = positive).
  }

  void writeWheelRaw(uint8_t m, int16_t signedPwm) {
    if (signedPwm > 255) signedPwm = 255;
    if (signedPwm < -255) signedPwm = -255;

    if (signedPwm > 0) {
      ledcWrite(pins_[m][0], (uint32_t)signedPwm);
      ledcWrite(pins_[m][1], 0);
    } else if (signedPwm < 0) {
      ledcWrite(pins_[m][0], 0);
      ledcWrite(pins_[m][1], (uint32_t)(-signedPwm));
    } else {
      ledcWrite(pins_[m][0], 0);
      ledcWrite(pins_[m][1], 0);
    }
  }

  uint8_t  pins_[MOTOR_COUNT][2];
  float    currentCmd_[MOTOR_COUNT];
  float    targetCmd_[MOTOR_COUNT];
  uint32_t lastUpdateUs_ = 0;
  int8_t   sleepPin_ = -1;
  bool     sleepActiveHigh_ = true;
  bool     enabled_ = false;
};
