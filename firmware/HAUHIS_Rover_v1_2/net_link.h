#pragma once
// HAUHIS Rover v1.2.0 — Wireless LAN Control & Heartbeat Adapter
// Connects E1 (ESP32) to the ESP32-S3 Gateway AP (credentials stored in NVS only!).
// Provides:
//   - GET  /status     -> live JSON state, route, step, sensors, MAC, RSSI
//   - POST /dispatch   -> {dispatch_id, route, arm:true} (deduped, IDLE-only)
//   - POST /stop       -> immediate motor stop + REMOTE_STOP latch
//   - POST /reset      -> clears DONE/FAULT -> IDLE (never auto-starts)
//   - POST /ping       -> refreshes comm-loss watchdog during remote run
//   - Periodic heartbeat POST to <backend_url>/api/v1/demo/rover/heartbeat
//
// Safe offline: if wifi_ssid is empty or unreachable, standalone BOOT-button
// operation continues uninterrupted.

#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include "config.h"

struct NetDispatchRequest {
  bool   pending;
  char   dispatchId[48];
  char   route[MAX_ROUTE_TEXT_LEN];
};

// Lightweight JSON string/bool extraction (no external JSON dependency)
inline bool jsonExtractString(const String& body, const char* key, char* out, size_t outLen) {
  String pat = String("\"") + key + "\"";
  int k = body.indexOf(pat);
  if (k < 0) return false;
  int colon = body.indexOf(':', k + pat.length());
  if (colon < 0) return false;
  int q1 = body.indexOf('"', colon + 1);
  if (q1 < 0) return false;
  size_t pos = 0;
  for (int i = q1 + 1; i < (int)body.length() && pos + 1 < outLen; ++i) {
    char c = body[i];
    if (c == '\\' && i + 1 < (int)body.length()) {
      char nx = body[++i];
      if (nx == 'n') out[pos++] = '\n';
      else if (nx == 'r') out[pos++] = '\r';
      else if (nx == 't') out[pos++] = '\t';
      else out[pos++] = nx;
    } else if (c == '"') {
      out[pos] = '\0';
      return true;
    } else {
      out[pos++] = c;
    }
  }
  return false;
}

inline bool jsonExtractBool(const String& body, const char* key, bool& out) {
  String pat = String("\"") + key + "\"";
  int k = body.indexOf(pat);
  if (k < 0) return false;
  int colon = body.indexOf(':', k + pat.length());
  if (colon < 0) return false;
  int i = colon + 1;
  while (i < (int)body.length() && (body[i] == ' ' || body[i] == '\t' || body[i] == '\n' || body[i] == '\r')) ++i;
  if (body.startsWith("true", i))  { out = true;  return true; }
  if (body.startsWith("false", i)) { out = false; return true; }
  return false;
}

inline String jsonEscape(const char* s) {
  String out;
  if (!s) return out;
  while (*s) {
    char c = *s++;
    if (c == '"' || c == '\\') { out += '\\'; out += c; }
    else if (c == '\n') out += "\\n";
    else if (c == '\r') {}
    else out += c;
  }
  return out;
}

class RoverNetLink {
 public:
  typedef String (*StatusJsonFn)();
  typedef bool   (*DispatchCheckFn)(const char* dispatchId, const char* route, char* errBuf, size_t errLen);
  typedef void   (*SimpleActionFn)();

  void configure(const String& ssid, const String& pass, const String& backendUrl) {
    ssid_       = ssid;
    pass_       = pass;
    backendUrl_ = backendUrl;
    while (backendUrl_.endsWith("/")) backendUrl_.remove(backendUrl_.length() - 1);
  }

  void setCallbacks(StatusJsonFn statusFn, DispatchCheckFn dispatchFn,
                    SimpleActionFn stopFn, SimpleActionFn resetFn) {
    statusFn_   = statusFn;
    dispatchFn_ = dispatchFn;
    stopFn_     = stopFn;
    resetFn_    = resetFn;
  }

  void begin() {
    WiFi.mode(WIFI_STA);
    WiFi.setSleep(false); // Low-latency dispatch replies
    lastConnectTryMs_ = 0;

    if (ssid_.length() > 0) {
      Serial.print("[NET] Connecting to Wi-Fi SSID: ");
      Serial.println(ssid_);
      WiFi.begin(ssid_.c_str(), pass_.c_str());
      lastConnectTryMs_ = millis();
    } else {
      Serial.println("[NET] No Wi-Fi SSID configured (SET wifi_ssid <ssid> + SAVE). Standalone mode active.");
    }

    server_.on("/status", HTTP_GET, [this]() {
      lastBackendTouchMs_ = millis();
      String body = statusFn_ ? statusFn_() : "{}";
      server_.send(200, "application/json", body);
    });

    server_.on("/ping", HTTP_POST, [this]() {
      lastBackendTouchMs_ = millis();
      server_.send(200, "application/json", "{\"ok\":true}");
    });

    server_.on("/stop", HTTP_POST, [this]() {
      lastBackendTouchMs_ = millis();
      if (stopFn_) stopFn_();
      server_.send(200, "application/json", "{\"ok\":true,\"stopped\":true}");
    });

    server_.on("/reset", HTTP_POST, [this]() {
      lastBackendTouchMs_ = millis();
      if (resetFn_) resetFn_();
      server_.send(200, "application/json", "{\"ok\":true,\"state\":\"IDLE\"}");
    });

    server_.on("/dispatch", HTTP_POST, [this]() {
      lastBackendTouchMs_ = millis();
      String body = server_.arg("plain");
      bool armed = false;
      char dispId[48] = {0};
      char routeStr[MAX_ROUTE_TEXT_LEN] = {0};
      char errBuf[96] = {0};

      if (!jsonExtractBool(body, "arm", armed) || !armed) {
        server_.send(403, "application/json", "{\"accepted\":false,\"reason\":\"Explicit arm=true required\"}");
        return;
      }
      if (!jsonExtractString(body, "dispatch_id", dispId, sizeof(dispId)) || dispId[0] == '\0') {
        server_.send(422, "application/json", "{\"accepted\":false,\"reason\":\"Missing dispatch_id\"}");
        return;
      }
      if (!jsonExtractString(body, "route", routeStr, sizeof(routeStr)) || routeStr[0] == '\0') {
        server_.send(422, "application/json", "{\"accepted\":false,\"reason\":\"Missing route\"}");
        return;
      }

      if (dispatchFn_ && !dispatchFn_(dispId, routeStr, errBuf, sizeof(errBuf))) {
        String resp = String("{\"accepted\":false,\"dispatch_id\":\"") + jsonEscape(dispId) +
                      "\",\"reason\":\"" + jsonEscape(errBuf[0] ? errBuf : "Dispatch rejected") + "\"}";
        server_.send(409, "application/json", resp);
        return;
      }

      String resp = String("{\"accepted\":true,\"dispatch_id\":\"") + jsonEscape(dispId) +
                    "\",\"route\":\"" + jsonEscape(routeStr) + "\"}";
      server_.send(200, "application/json", resp);
    });

    server_.onNotFound([this]() {
      server_.send(404, "application/json", "{\"error\":\"Not found\"}");
    });

    server_.begin();
    Serial.println("[NET] HTTP server started on port 80 (/status, /dispatch, /stop, /reset, /ping)");
  }

  void reconnectNow() {
    if (ssid_.length() == 0) return;
    WiFi.disconnect(false);
    delay(40);
    WiFi.begin(ssid_.c_str(), pass_.c_str());
    lastConnectTryMs_ = millis();
    Serial.print("[NET] Reconnecting to ");
    Serial.println(ssid_);
  }

  // Call every loop() — strictly non-blocking when idle
  void update(bool sendHeartbeatNow = false) {
    uint32_t now = millis();
    bool conn = (WiFi.status() == WL_CONNECTED);

    if (conn && !wasConnected_) {
      wasConnected_ = true;
      lastBackendTouchMs_ = now;
      Serial.print("[NET] Wi-Fi connected! IP=");
      Serial.print(WiFi.localIP().toString());
      Serial.print(" RSSI=");
      Serial.println(WiFi.RSSI());
    } else if (!conn && wasConnected_) {
      wasConnected_ = false;
      Serial.println("[NET] Wi-Fi disconnected.");
    }

    if (!conn && ssid_.length() > 0 && (now - lastConnectTryMs_) >= NET_RECONNECT_MS) {
      lastConnectTryMs_ = now;
      WiFi.begin(ssid_.c_str(), pass_.c_str());
    }

    if (conn) {
      server_.handleClient();
      if (backendUrl_.length() > 0 &&
          (sendHeartbeatNow || (now - lastHeartbeatMs_) >= NET_HEARTBEAT_MS)) {
        lastHeartbeatMs_ = now;
        postHeartbeat();
      }
    }
  }

  void touchWatchdog() { lastBackendTouchMs_ = millis(); }

  bool isConnected() const { return WiFi.status() == WL_CONNECTED; }
  bool isCommFresh(uint32_t timeoutMs = DEFAULT_COMM_TIMEOUT_MS) const {
    if (!isConnected()) return false;
    return (millis() - lastBackendTouchMs_) <= timeoutMs;
  }
  String localIp() const { return isConnected() ? WiFi.localIP().toString() : String(""); }
  String macAddress() const { return WiFi.macAddress(); }
  int32_t rssi() const { return isConnected() ? WiFi.RSSI() : 0; }
  const String& ssid() const { return ssid_; }
  const String& backendUrl() const { return backendUrl_; }

 private:
  void postHeartbeat() {
    if (!statusFn_) return;
    HTTPClient http;
    String url = backendUrl_ + "/api/v1/demo/rover/heartbeat";
    http.setConnectTimeout(350);
    http.setTimeout(450);
    if (!http.begin(url)) return;
    http.addHeader("Content-Type", "application/json");
    String payload = statusFn_();
    int code = http.POST(payload);
    if (code >= 200 && code < 300) {
      lastBackendTouchMs_ = millis();
    }
    http.end();
  }

  WebServer        server_{NET_HTTP_PORT};
  String           ssid_;
  String           pass_;
  String           backendUrl_;
  StatusJsonFn     statusFn_   = nullptr;
  DispatchCheckFn  dispatchFn_ = nullptr;
  SimpleActionFn   stopFn_     = nullptr;
  SimpleActionFn   resetFn_    = nullptr;
  bool             wasConnected_ = false;
  uint32_t         lastConnectTryMs_ = 0;
  uint32_t         lastHeartbeatMs_  = 0;
  uint32_t         lastBackendTouchMs_ = 0;
};
