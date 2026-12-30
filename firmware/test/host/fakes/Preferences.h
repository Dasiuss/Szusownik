#pragma once
// Atrapa NVS: przeżywa "restart" (nowy obiekt modułu), znika po fake::nvs.clear().
#include <map>
#include <string>
#include <vector>

#include "Arduino.h"

namespace fake {
inline std::map<std::string, std::vector<uint8_t>> nvs;
}

class Preferences {
 public:
  bool begin(const char* ns, bool readOnly) {
    ns_ = std::string(ns) + "/";
    readOnly_ = readOnly;
    return true;
  }
  void end() {}
  bool remove(const char* key) { return !readOnly_ && fake::nvs.erase(ns_ + key) > 0; }
  size_t getBytesLength(const char* key) const {
    const auto it = fake::nvs.find(ns_ + key);
    return it == fake::nvs.end() ? 0 : it->second.size();
  }
  size_t getBytes(const char* key, void* out, size_t len) const {
    const size_t have = getBytesLength(key);
    if (have == 0 || have > len) return 0;
    memcpy(out, fake::nvs[ns_ + key].data(), have);
    return have;
  }
  size_t putBytes(const char* key, const void* data, size_t len) {
    if (readOnly_) return 0;
    const uint8_t* p = static_cast<const uint8_t*>(data);
    fake::nvs[ns_ + key] = std::vector<uint8_t>(p, p + len);
    return len;
  }
  uint8_t getUChar(const char* key, uint8_t def) const { return get(key, def); }
  uint16_t getUShort(const char* key, uint16_t def) const { return get(key, def); }
  size_t putUChar(const char* key, uint8_t v) { return putBytes(key, &v, sizeof(v)); }
  size_t putUShort(const char* key, uint16_t v) { return putBytes(key, &v, sizeof(v)); }

 private:
  template <typename T>
  T get(const char* key, T def) const {
    T v = def;
    if (getBytesLength(key) == sizeof(T)) getBytes(key, &v, sizeof(T));
    return v;
  }
  std::string ns_;
  bool readOnly_ = false;
};
