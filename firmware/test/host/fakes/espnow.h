#pragma once
// Atrapa ESP-NOW z ESP8266 (HudRekaw).
#include <vector>

#include "Arduino.h"

#define ESP_NOW_ROLE_COMBO 3
typedef void (*esp_now_recv_cb_t)(uint8_t*, uint8_t*, uint8_t);

namespace fake {
struct Packet8266 {
  std::vector<uint8_t> to;
  std::vector<uint8_t> data;
};
struct Radio8266 {
  esp_now_recv_cb_t recv = nullptr;
  std::vector<std::vector<uint8_t>> peers;
  std::vector<Packet8266> sent;
  void receive(std::vector<uint8_t> from, std::vector<uint8_t> data) {
    if (recv) recv(from.data(), data.data(), static_cast<uint8_t>(data.size()));
  }
};
inline Radio8266 radio8266;
}  // namespace fake

inline int esp_now_init() { return 0; }
inline int esp_now_set_self_role(int) { return 0; }
inline int esp_now_register_recv_cb(esp_now_recv_cb_t cb) { fake::radio8266.recv = cb; return 0; }
inline int esp_now_is_peer_exist(uint8_t* mac) {
  for (const auto& p : fake::radio8266.peers)
    if (memcmp(p.data(), mac, 6) == 0) return 1;
  return 0;
}
inline int esp_now_add_peer(uint8_t* mac, int, int, void*, int) {
  fake::radio8266.peers.emplace_back(mac, mac + 6);
  return 0;
}
inline int esp_now_send(uint8_t* mac, uint8_t* data, int len) {
  if (!esp_now_is_peer_exist(mac)) return -1;
  fake::radio8266.sent.push_back({{mac, mac + 6}, {data, data + len}});
  return 0;
}
