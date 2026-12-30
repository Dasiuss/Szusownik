#pragma once
// Atrapa karty microSD w pamięci. Odwzorowuje cechy biblioteki ESP32, od których
// zależy firmware:
//  - ścieżka bez wiodącego "/" jest odrzucana (open/remove/exists),
//  - zapis trafia do bufora i na kartę dopiero przy flush()/close(), a flush()
//    nie zwraca błędu; size() pokazuje to, co naprawdę jest na karcie.
// Awarie wstrzykuje się polami fake::card.
#include <map>
#include <memory>
#include <string>

#include "Arduino.h"
#include "SPI.h"

#define FILE_READ "r"
#define FILE_WRITE "w"
#define FILE_APPEND "a"

namespace fake {

struct Card {
  std::map<std::string, std::shared_ptr<std::string>> files;  // klucz = "/nazwa"
  bool present = true;
  bool failOpenWrite = false;       // nie da się otworzyć pliku do zapisu
  bool failWrite = false;           // print/write zwraca 0
  bool loseWrites = false;          // zapis "udany", ale nic nie trafia na kartę
  long failReadAt = -1;             // odczyt od tej pozycji zwraca 0
  uint64_t capacity = 64ull << 20;  // bajty
  uint64_t otherData = 0;           // miejsce zajęte poza `files`
  int removeCalls = 0;

  uint64_t used() const {
    uint64_t sum = otherData;
    for (const auto& f : files) sum += f.second->size();
    return sum;
  }
  uint64_t freeBytes() const { return used() >= capacity ? 0 : capacity - used(); }
  void put(const std::string& name, const std::string& data) {
    files["/" + name] = std::make_shared<std::string>(data);
  }
  bool has(const std::string& name) const { return files.count("/" + name) > 0; }
  const std::string& text(const std::string& name) const { return *files.at("/" + name); }
};
inline Card card;

}  // namespace fake

class File {
 public:
  File() = default;
  explicit operator bool() const { return h_ != nullptr; }
  bool isDirectory() const { return h_ && h_->dir; }
  size_t size() const { return h_ && h_->data && fake::card.present ? h_->data->size() : 0; }
  size_t position() const { return h_ ? h_->pos : 0; }
  bool seek(size_t pos) {
    if (!h_) return false;
    h_->pos = pos;
    return true;
  }
  void setBufferSize(size_t) {}
  const char* name() const { return h_ ? h_->path.c_str() + 1 : ""; }

  size_t read(uint8_t* out, size_t len) {
    if (!h_ || !h_->data || h_->writable || !fake::card.present) return 0;
    if (fake::card.failReadAt >= 0 && h_->pos >= static_cast<size_t>(fake::card.failReadAt)) return 0;
    if (h_->pos >= h_->data->size()) return 0;
    const size_t left = h_->data->size() - h_->pos;
    const size_t n = left < len ? left : len;
    memcpy(out, h_->data->data() + h_->pos, n);
    h_->pos += n;
    return n;
  }
  size_t write(const uint8_t* data, size_t len) {
    if (!h_ || !h_->writable || fake::card.failWrite) return 0;
    h_->pending.append(reinterpret_cast<const char*>(data), len);
    return len;
  }
  size_t println(const char* s) {
    const std::string line = std::string(s) + "\r\n";
    return write(reinterpret_cast<const uint8_t*>(line.data()), line.size());
  }
  size_t printf(const char* fmt, ...) {
    char b[512];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(b, sizeof(b), fmt, ap);
    va_end(ap);
    return write(reinterpret_cast<const uint8_t*>(b), strlen(b));
  }
  void flush() {
    if (!h_ || !h_->writable) return;
    if (fake::card.present && !fake::card.loseWrites) {
      const uint64_t room = fake::card.freeBytes();
      const size_t n = room < h_->pending.size() ? static_cast<size_t>(room) : h_->pending.size();
      h_->data->append(h_->pending, 0, n);
    }
    h_->pending.clear();
  }
  void close() {
    flush();
    h_.reset();
  }
  File openNextFile() { return File(); }

 private:
  friend class SDFS;
  struct Handle {
    std::string path;
    std::shared_ptr<std::string> data;
    std::string pending;
    size_t pos = 0;
    bool writable = false;
    bool dir = false;
  };
  std::shared_ptr<Handle> h_;
};

class SDFS {
 public:
  bool begin(int, SPIClass&, uint32_t, const char*) { return fake::card.present; }
  uint64_t totalBytes() const { return fake::card.present ? fake::card.capacity : 0; }
  uint64_t usedBytes() const { return fake::card.present ? fake::card.used() : 0; }
  bool exists(const String& path) const { return valid(path) && fake::card.files.count(path.c_str()) > 0; }
  bool remove(const String& path) {
    fake::card.removeCalls++;
    return valid(path) && fake::card.files.erase(path.c_str()) > 0;
  }
  File open(const String& path, const char* mode = FILE_READ) {
    File f;
    if (!valid(path)) return f;
    const std::string key = path.c_str();
    auto handle = std::make_shared<File::Handle>();
    handle->path = key;
    if (key == "/") {
      handle->dir = true;
      f.h_ = handle;
      return f;
    }
    auto it = fake::card.files.find(key);
    if (mode[0] == 'r') {
      if (it == fake::card.files.end()) return f;
    } else {
      if (fake::card.failOpenWrite) return f;
      if (it == fake::card.files.end()) {
        it = fake::card.files.emplace(key, std::make_shared<std::string>()).first;
      } else if (mode[0] == 'w') {
        it->second->clear();
      }
      handle->writable = true;
    }
    handle->data = it->second;
    f.h_ = handle;
    return f;
  }

 private:
  static bool valid(const String& path) { return fake::card.present && path.startsWith("/"); }
};
inline SDFS SD;
