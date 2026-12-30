#pragma once
// Atrapa Arduino/ESP32 dla testów hostowych warstwy sprzętowej. Tylko to, czego
// używa src/. Czas jest sterowany: millis() stoi, dopóki nie zawoła się
// fake::advance(), yield() albo delay(), więc testy są szybkie i powtarzalne.

#include <math.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <deque>
#include <functional>
#include <string>

namespace fake {

inline unsigned long nowMs = 0;
inline std::function<void()> onTick;  // świat zewnętrzny: wołany co 1 ms
inline std::string log;               // wszystko, co poszło na Serial

inline void advance(unsigned long ms) {
  for (unsigned long i = 0; i < ms; i++) {
    nowMs++;
    if (onTick) onTick();
  }
}

inline void resetArduino() {
  nowMs = 1000;
  onTick = nullptr;
  log.clear();
}

}  // namespace fake

inline unsigned long millis() { return fake::nowMs; }
inline void yield() { fake::advance(1); }
inline void delay(unsigned long ms) { fake::advance(ms); }

typedef uint8_t byte;
class __FlashStringHelper;

#define PI 3.1415926535897932384626433832795
#define TWO_PI 6.283185307179586476925286766559
#define radians(deg) ((deg) * (PI / 180.0))
#define degrees(rad) ((rad) * (180.0 / PI))
#define sq(x) ((x) * (x))
#define LOW 0
#define HIGH 1
#define INPUT 0
#define OUTPUT 1
#define SERIAL_8N1 0

class String {
 public:
  String(const char* text = "") : s_(text ? text : "") {}
  String(const std::string& text) : s_(text) {}
  explicit String(char c) : s_(1, c) {}
  explicit String(int v) : s_(std::to_string(v)) {}
  explicit String(unsigned v) : s_(std::to_string(v)) {}
  explicit String(long v) : s_(std::to_string(v)) {}
  explicit String(unsigned long v) : s_(std::to_string(v)) {}

  const char* c_str() const { return s_.c_str(); }
  unsigned length() const { return static_cast<unsigned>(s_.size()); }
  bool startsWith(const String& p) const { return s_.compare(0, p.s_.size(), p.s_) == 0; }
  bool endsWith(const String& p) const {
    return s_.size() >= p.s_.size() &&
           s_.compare(s_.size() - p.s_.size(), p.s_.size(), p.s_) == 0;
  }
  String substring(unsigned from) const { return from >= s_.size() ? String() : String(s_.substr(from)); }
  long toInt() const { return atol(s_.c_str()); }
  void trim() {
    const char* ws = " \t\r\n";
    const size_t first = s_.find_first_not_of(ws);
    if (first == std::string::npos) {
      s_.clear();
      return;
    }
    s_ = s_.substr(first, s_.find_last_not_of(ws) - first + 1);
  }
  String& operator+=(const String& o) { s_ += o.s_; return *this; }
  String& operator+=(const char* o) { s_ += o; return *this; }
  String& operator+=(char c) { s_ += c; return *this; }
  friend String operator+(const String& a, const String& b) { return String(a.s_ + b.s_); }
  friend bool operator==(const String& a, const String& b) { return a.s_ == b.s_; }
  friend bool operator!=(const String& a, const String& b) { return a.s_ != b.s_; }
  friend bool operator<(const String& a, const String& b) { return a.s_ < b.s_; }
  friend bool operator>(const String& a, const String& b) { return a.s_ > b.s_; }

 private:
  std::string s_;
};

// UART: `rx` to bajty czekające na firmware, `onWrite` dostaje każdy bajt wysłany.
class HardwareSerial {
 public:
  explicit HardwareSerial(bool console = false) : console_(console) {}
  void begin(long baud, int = 0, int = 0, int = 0) { this->baud = baud; }
  void updateBaudRate(long baud) { this->baud = baud; }
  int available() const { return static_cast<int>(rx.size()); }
  int read() {
    if (rx.empty()) return -1;
    const uint8_t b = rx.front();
    rx.pop_front();
    return b;
  }
  size_t write(uint8_t b) {
    if (onWrite) onWrite(b);
    return 1;
  }
  void flush() {}
  size_t printf(const char* fmt, ...) {
    char b[1024];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(b, sizeof(b), fmt, ap);
    va_end(ap);
    return print(b);
  }
  size_t print(const char* s) {
    if (console_) fake::log += s;
    return strlen(s);
  }
  size_t println(const char* s) { return print(s) + print("\r\n"); }
  size_t println(const __FlashStringHelper* s) { return println(reinterpret_cast<const char*>(s)); }

  long baud = 0;
  std::deque<uint8_t> rx;
  std::function<void(uint8_t)> onWrite;

 private:
  bool console_;
};

inline HardwareSerial Serial(true);
inline HardwareSerial Serial0;

inline void* ps_malloc(size_t n) { return malloc(n); }

// FreeRTOS: testy są jednowątkowe, więc sekcje krytyczne nic nie robią.
struct portMUX_TYPE {};
#define portMUX_INITIALIZER_UNLOCKED {}
#define portENTER_CRITICAL(mux) ((void)(mux))
#define portEXIT_CRITICAL(mux) ((void)(mux))

// GPIO i LEDC (buzzer).
namespace fake {
inline uint32_t buzzerFreq = 0;
inline uint32_t buzzerDuty = 0;
}  // namespace fake
inline void pinMode(int, int) {}
inline void digitalWrite(int, int) {}
inline bool ledcAttach(int, uint32_t, int) { return true; }
inline void ledcDetach(int) {}
inline void ledcWrite(int, uint32_t duty) { fake::buzzerDuty = duty; }
inline uint32_t ledcWriteTone(int, uint32_t freq) { return fake::buzzerFreq = freq; }
