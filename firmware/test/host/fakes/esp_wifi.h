#pragma once
#define WIFI_SECOND_CHAN_NONE 0
#define WIFI_IF_STA 0
namespace fake {
inline bool wifiOn = false;
inline int wifiChannel = 0;
}  // namespace fake
inline int esp_wifi_start() { fake::wifiOn = true; return 0; }
inline int esp_wifi_stop() { fake::wifiOn = false; return 0; }
inline int esp_wifi_set_channel(int ch, int) { fake::wifiChannel = ch; return 0; }
