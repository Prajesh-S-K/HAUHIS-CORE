#pragma once
// HAUHIS Standalone Rover v1.0 — Movement Sensors (MPU6050 + HC-SR04)
// - MPU6050 on custom I2C: Wire.begin(32, 33), avoids motor pins GPIO21/22!
// - HC-SR04 on TRIG=27, ECHO=34 (input-only! MUST use 2.2k/3.3k divider).
// - Fully non-blocking ultrasonic timing via edge-change interrupt on GPIO34.

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include "config.h"
#include "types.h"

namespace SonarISR {
  static volatile uint32_t riseUs     = 0;
  static volatile uint32_t pulseUs    = 0;
  static volatile bool     measuring  = false;
  static volatile bool     newPulse   = false;

  static void IRAM_ATTR onEchoChange() {
    uint32_t now = micros();
    if (digitalRead(PIN_SONAR_ECHO) == HIGH) {
      riseUs    = now;
      measuring = true;
    } else if (measuring) {
      pulseUs   = now - riseUs;
      measuring = false;
      newPulse  = true;
    }
  }
}

class RoverSensors {
 public:
  bool begin() {
    // 1. HC-SR04 setup (non-blocking interrupt capture on GPIO34)
    pinMode(PIN_SONAR_TRIG, OUTPUT);
    digitalWrite(PIN_SONAR_TRIG, LOW);
    pinMode(PIN_SONAR_ECHO, INPUT); // Input-only pin; no internal pull-up
    attachInterrupt(digitalPinToInterrupt(PIN_SONAR_ECHO), SonarISR::onEchoChange, CHANGE);
    lastSonarPingMs_  = 0;
    lastSonarValidMs_ = millis();
    sonarValid_       = false;
    sonarDistCm_      = -1.0f;
    obsConsecCount_   = 0;

    // 2. MPU6050 on custom I2C pins (GPIO32 SDA, GPIO33 SCL)
    Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
    Wire.setClock(400000);
    Wire.setTimeOut(50);

    imuReady_ = mpu_.begin(MPU6050_ADDR, &Wire);
    if (imuReady_) {
      mpu_.setAccelerometerRange(MPU6050_RANGE_4_G);
      mpu_.setGyroRange(MPU6050_RANGE_500_DEG);
      mpu_.setFilterBandwidth(MPU6050_BAND_21_HZ);
      lastImuReadMs_ = millis();
      lastYawUs_     = micros();
    }
    return imuReady_;
  }

  // Non-blocking sensor polling; call every loop()
  void update(const CalibrationData& cal, bool integrateYaw) {
    uint32_t nowMs = millis();

    // --- HC-SR04 non-blocking capture ---
    if (SonarISR::newPulse) {
      noInterrupts();
      uint32_t pw = SonarISR::pulseUs;
      SonarISR::newPulse = false;
      interrupts();

      if (pw >= 120 && pw <= SONAR_ECHO_TIMEOUT_US) {
        // Speed of sound ~0.0343 cm/us -> round trip / 2 = 0.01715 cm/us
        float cm = (float)pw * 0.01715f;
        sonarDistCm_      = cm;
        sonarValid_       = true;
        lastSonarValidMs_ = nowMs;
        if (cm <= cal.obstacleStopCm) {
          if (obsConsecCount_ < 255) ++obsConsecCount_;
        } else {
          obsConsecCount_ = 0;
        }
      } else {
        // Out-of-range or electrical glitch
        sonarValid_ = false;
      }
      pingInFlight_ = false;
    }

    // Timeout waiting for ECHO edge
    if (pingInFlight_ && (nowMs - pingStartedMs_) > (SONAR_ECHO_TIMEOUT_US / 1000 + 8)) {
      noInterrupts();
      SonarISR::measuring = false;
      interrupts();
      pingInFlight_ = false;
    }

    // Trigger next ultrasonic burst at ~13 Hz
    if (!pingInFlight_ && (nowMs - lastSonarPingMs_) >= SONAR_PING_INTERVAL_MS) {
      triggerSonar();
      lastSonarPingMs_ = nowMs;
      pingStartedMs_   = nowMs;
      pingInFlight_    = true;
    }

    // --- MPU6050 read (~100 Hz) ---
    if (imuReady_ && (nowMs - lastImuPollMs_) >= 10) {
      lastImuPollMs_ = nowMs;
      sensors_event_t a, g, temp;
      if (mpu_.getEvent(&a, &g, &temp)) {
        uint32_t nowUs = micros();
        float dt = (float)(nowUs - lastYawUs_) * 1e-6f;
        lastYawUs_     = nowUs;
        lastImuReadMs_ = nowMs;

        // Convert rad/s -> deg/s
        float rawGzDegS = g.gyro.z * 57.2957795f;
        lastRawGzDegS_  = rawGzDegS;
        lastGyroZDegS_  = (rawGzDegS - gyroZBiasDegS_) * (float)cal.gyroZSign;
        lastAccelX_     = a.acceleration.x;
        lastAccelY_     = a.acceleration.y;
        lastAccelZ_     = a.acceleration.z;

        // Deadband tiny stationary noise (< 0.35 deg/s)
        float rate = lastGyroZDegS_;
        if (fabs(rate) < 0.35f) rate = 0.0f;

        if (integrateYaw && dt > 0.0f && dt < 0.2f) {
          yawDeg_ += rate * dt;
        }
      }
    }
  }

  // Non-blocking gyro bias calibration (~800 ms, 40 samples at 20 ms or fast poll)
  void startGyroCal() {
    calActive_    = true;
    calCount_     = 0;
    calSum_       = 0.0;
    calMin_       =  1e6f;
    calMax_       = -1e6f;
    calLastMs_    = 0;
    calStartedMs_ = millis();
  }

  // Returns: 0 = in progress, 1 = success, -1 = failed (missing/moving)
  int8_t pollGyroCal() {
    if (!calActive_) return 1;
    if (!imuReady_) {
      calActive_ = false;
      return -1;
    }
    uint32_t nowMs = millis();
    if (nowMs - calStartedMs_ > 3000) {
      calActive_ = false;
      return -1;
    }
    if (nowMs - calLastMs_ < 15) return 0;
    calLastMs_ = nowMs;

    sensors_event_t a, g, temp;
    if (!mpu_.getEvent(&a, &g, &temp)) return 0;

    float gz = g.gyro.z * 57.2957795f;
    calSum_ += gz;
    if (gz < calMin_) calMin_ = gz;
    if (gz > calMax_) calMax_ = gz;
    ++calCount_;

    if (calCount_ >= 50) {
      calActive_ = false;
      float spread = calMax_ - calMin_;
      // Reject calibration if rover was bumped/rotating (> 6 deg/s spread)
      if (spread > 6.0f) {
        return -1;
      }
      gyroZBiasDegS_ = (float)(calSum_ / (double)calCount_);
      yawDeg_        = 0.0f;
      lastYawUs_     = micros();
      lastImuReadMs_ = nowMs;
      return 1;
    }
    return 0;
  }

  void resetYaw(float deg = 0.0f) {
    yawDeg_    = deg;
    lastYawUs_ = micros();
  }

  void resetObstacleCount() { obsConsecCount_ = 0; }
  void resetSonarFreshness() { lastSonarValidMs_ = millis(); obsConsecCount_ = 0; }

  bool  isImuReady() const { return imuReady_; }
  bool  isImuFresh(uint32_t maxAgeMs = MIN_LOOP_IMU_TIMEOUT) const {
    return imuReady_ && ((millis() - lastImuReadMs_) <= maxAgeMs);
  }
  bool  isSonarFresh(uint32_t maxAgeMs = SONAR_STALE_TIMEOUT_MS) const {
    return (millis() - lastSonarValidMs_) <= maxAgeMs;
  }
  bool  isObstacleConfirmed() const { return obsConsecCount_ >= SONAR_OBS_CONSECUTIVE; }
  bool  isSonarValid() const { return sonarValid_; }
  float sonarCm() const { return sonarDistCm_; }
  float yawDeg() const { return yawDeg_; }
  float gyroZDegS() const { return lastGyroZDegS_; }
  float gyroZBiasDegS() const { return gyroZBiasDegS_; }
  float calSpreadDegS() const { return calMax_ - calMin_; }
  float accelX() const { return lastAccelX_; }
  float accelY() const { return lastAccelY_; }
  float accelZ() const { return lastAccelZ_; }

 private:
  void triggerSonar() {
    noInterrupts();
    SonarISR::measuring = false;
    SonarISR::newPulse  = false;
    interrupts();
    digitalWrite(PIN_SONAR_TRIG, LOW);
    delayMicroseconds(2);
    digitalWrite(PIN_SONAR_TRIG, HIGH);
    delayMicroseconds(10);
    digitalWrite(PIN_SONAR_TRIG, LOW);
  }

  Adafruit_MPU6050 mpu_;
  bool     imuReady_        = false;
  uint32_t lastImuPollMs_   = 0;
  uint32_t lastImuReadMs_   = 0;
  uint32_t lastYawUs_       = 0;
  float    gyroZBiasDegS_   = 0.0f;
  float    lastRawGzDegS_   = 0.0f;
  float    lastGyroZDegS_   = 0.0f;
  float    yawDeg_          = 0.0f;
  float    lastAccelX_      = 0.0f;
  float    lastAccelY_      = 0.0f;
  float    lastAccelZ_      = 0.0f;

  // Calibration accumulator
  bool     calActive_       = false;
  uint16_t calCount_        = 0;
  double   calSum_          = 0.0;
  float    calMin_          = 0.0f;
  float    calMax_          = 0.0f;
  uint32_t calLastMs_       = 0;
  uint32_t calStartedMs_    = 0;

  // Ultrasonic state
  uint32_t lastSonarPingMs_  = 0;
  uint32_t lastSonarValidMs_ = 0;
  uint32_t pingStartedMs_    = 0;
  bool     pingInFlight_     = false;
  bool     sonarValid_       = false;
  float    sonarDistCm_      = -1.0f;
  uint8_t  obsConsecCount_   = 0;
};
