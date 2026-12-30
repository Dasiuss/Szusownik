#pragma once
// Atrapa NimBLE: serwer GATT, w którym test gra rolę telefonu.
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "Arduino.h"

namespace NIMBLE_PROPERTY {
enum { READ = 1, WRITE = 2, WRITE_NR = 4, NOTIFY = 8 };
}

class NimBLEConnInfo {
 public:
  uint16_t getMTU() const { return 517; }
};
class NimBLEServer;
class NimBLECharacteristic;
class NimBLEServerCallbacks {
 public:
  virtual ~NimBLEServerCallbacks() = default;
  virtual void onConnect(NimBLEServer*, NimBLEConnInfo&) {}
  virtual void onDisconnect(NimBLEServer*, NimBLEConnInfo&, int) {}
  virtual void onMTUChange(uint16_t, NimBLEConnInfo&) {}
};
class NimBLECharacteristicCallbacks {
 public:
  virtual ~NimBLECharacteristicCallbacks() = default;
  virtual void onWrite(NimBLECharacteristic*, NimBLEConnInfo&) {}
};

class NimBLECharacteristic {
 public:
  void setCallbacks(NimBLECharacteristicCallbacks* cb) { callbacks_ = cb; }
  void setValue(const char* v) { value_ = v; }
  std::string getValue() const { return value_; }
  bool notify() { return true; }
  bool notify(const uint8_t* data, size_t len) {
    return onNotify ? onNotify(std::vector<uint8_t>(data, data + len)) : true;
  }
  // Strona telefonu:
  void write(const std::string& v) {
    value_ = v;
    NimBLEConnInfo info;
    if (callbacks_) callbacks_->onWrite(this, info);
  }
  // Zwraca false = NimBLE nie przyjął ramki (brak buforów).
  std::function<bool(std::vector<uint8_t>)> onNotify;

 private:
  NimBLECharacteristicCallbacks* callbacks_ = nullptr;
  std::string value_;
};

class NimBLEService {
 public:
  NimBLECharacteristic* createCharacteristic(const char* uuid, int) {
    auto& slot = characteristics[uuid];
    slot = std::make_unique<NimBLECharacteristic>();
    return slot.get();
  }
  bool start() { return true; }
  std::map<std::string, std::unique_ptr<NimBLECharacteristic>> characteristics;
};

class NimBLEServer {
 public:
  void setCallbacks(NimBLEServerCallbacks* cb, bool) { callbacks = cb; }
  NimBLEService* createService(const char*) { return &service; }
  void advertiseOnDisconnect(bool) {}
  NimBLEServerCallbacks* callbacks = nullptr;
  NimBLEService service;
};

class NimBLEAdvertising {
 public:
  void enableScanResponse(bool) {}
  void addServiceUUID(const char*) {}
  bool setName(const char* n) { name = n; return true; }
  void setAdvertisingInterval(uint16_t v) { pending_ = v; }
  bool start() { active = true; interval = pending_; return true; }
  bool stop() { active = false; return true; }
  bool isAdvertising() const { return active; }
  std::string name;
  bool active = false;
  uint16_t interval = 0;  // obowiązujący od ostatniego start()

 private:
  uint16_t pending_ = 0;
};

namespace fake {
inline std::unique_ptr<NimBLEServer> bleServer;
inline NimBLEAdvertising bleAdvertising;
}  // namespace fake

class NimBLEDevice {
 public:
  static bool init(const char*) { return true; }
  static bool setMTU(uint16_t) { return true; }
  static NimBLEServer* createServer() {
    fake::bleServer = std::make_unique<NimBLEServer>();
    return fake::bleServer.get();
  }
  static NimBLEAdvertising* getAdvertising() { return &fake::bleAdvertising; }
};
