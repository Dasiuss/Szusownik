#pragma once
// Atrapa ESP-NOW (ESP32). Pakiety trafiają do fake::radio.sent; potwierdzenie
// sprzętowe daje dopiero fake::radio.complete(), tak jak osobny callback na płytce.
#include <deque>
#include <vector>

#include "Arduino.h"

#define ESP_OK 0
typedef int esp_err_t;
enum esp_now_send_status_t { ESP_NOW_SEND_SUCCESS = 0, ESP_NOW_SEND_FAIL };
struct esp_now_recv_info_t { uint8_t* src_addr; };
struct esp_now_send_info_t { uint8_t* des_addr; };
struct esp_now_peer_info_t {
  uint8_t peer_addr[6];
  uint8_t channel;
  bool encrypt;
  int ifidx;
};
typedef void (*esp_now_recv_cb_t)(const esp_now_recv_info_t*, const uint8_t*, int);
typedef void (*esp_now_send_cb_t)(const esp_now_send_info_t*, esp_now_send_status_t);

namespace fake {

struct Packet {
  std::vector<uint8_t> to;
  std::vector<uint8_t> data;
  unsigned long atMs;
};

struct Radio {
  bool on = false;
  bool failInit = false;
  bool failSend = false;
  esp_now_recv_cb_t recv = nullptr;
  esp_now_send_cb_t sentCb = nullptr;
  std::vector<std::vector<uint8_t>> peers;
  std::vector<Packet> sent;
  std::deque<Packet> inflight;

  // Potwierdza (albo odrzuca) najstarszy niezakończony pakiet.
  void complete(bool ok) {
    if (inflight.empty()) return;
    Packet p = inflight.front();
    inflight.pop_front();
    esp_now_send_info_t info{p.to.data()};
    if (sentCb) sentCb(&info, ok ? ESP_NOW_SEND_SUCCESS : ESP_NOW_SEND_FAIL);
  }
  void receive(std::vector<uint8_t> from, const std::vector<uint8_t>& data) {
    if (!on || !recv) return;  // zgaszone radio niczego nie słyszy
    esp_now_recv_info_t info{from.data()};
    recv(&info, data.data(), static_cast<int>(data.size()));
  }
};
inline Radio radio;

}  // namespace fake

inline esp_err_t esp_now_init() {
  if (fake::radio.failInit) return -1;
  fake::radio.on = true;
  fake::radio.peers.clear();
  return ESP_OK;
}
inline esp_err_t esp_now_deinit() {
  fake::radio.on = false;
  fake::radio.inflight.clear();
  return ESP_OK;
}
inline esp_err_t esp_now_register_send_cb(esp_now_send_cb_t cb) { fake::radio.sentCb = cb; return ESP_OK; }
inline esp_err_t esp_now_register_recv_cb(esp_now_recv_cb_t cb) { fake::radio.recv = cb; return ESP_OK; }
inline esp_err_t esp_now_add_peer(const esp_now_peer_info_t* p) {
  fake::radio.peers.emplace_back(p->peer_addr, p->peer_addr + 6);
  return ESP_OK;
}
inline esp_err_t esp_now_send(const uint8_t* mac, const uint8_t* data, size_t len) {
  fake::Packet p{{mac, mac + 6}, {data, data + len}, millis()};
  bool known = false;
  for (const auto& peer : fake::radio.peers) known = known || peer == p.to;
  if (!fake::radio.on || fake::radio.failSend || !known) return -1;
  fake::radio.sent.push_back(p);
  fake::radio.inflight.push_back(p);
  return ESP_OK;
}
