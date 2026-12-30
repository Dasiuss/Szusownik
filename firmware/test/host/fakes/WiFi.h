#pragma once
#define WIFI_STA 1
class WiFiClass {
 public:
  void mode(int) {}
  void disconnect() {}
};
inline WiFiClass WiFi;
