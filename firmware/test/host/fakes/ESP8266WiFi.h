#pragma once
// Atrapa WiFi z ESP8266 (HudRekaw).
#include <string>
#include <vector>

#include "Arduino.h"

#define WIFI_AP_STA 3
#define WL_CONNECTED 3
#define WL_DISCONNECTED 6

namespace fake {
struct Wifi8266 {
  int status = WL_DISCONNECTED;
  int channel = 1;     // kanał routera po połączeniu
  int radioChannel = 0;  // ostatni wymuszony kanał
  std::vector<std::string> attempts;
};
inline Wifi8266 wifi8266;
}  // namespace fake

struct IPAddress {
  String toString() const { return String("192.168.4.1"); }
};
class ESP8266WiFiClass {
 public:
  void persistent(bool) {}
  void mode(int) {}
  void setAutoReconnect(bool) {}
  void hostname(const char*) {}
  void softAP(const char*, const char*, int) {}
  IPAddress softAPIP() { return {}; }
  IPAddress localIP() { return {}; }
  void disconnect() {}
  void begin(const char* ssid, const char*) { fake::wifi8266.attempts.push_back(ssid); }
  int status() { return fake::wifi8266.status; }
  int channel() { return fake::wifi8266.channel; }
  int RSSI() { return -50; }
  String SSID() { return String("test"); }
};
inline ESP8266WiFiClass WiFi;
inline bool wifi_set_channel(int ch) { fake::wifi8266.radioChannel = ch; return true; }
