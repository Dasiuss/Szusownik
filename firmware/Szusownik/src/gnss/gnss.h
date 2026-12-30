#pragma once
#include <Arduino.h>
#include <TinyGPSPlus.h>

struct GnssSampleQuality {
  bool fixValid = false;
  bool fixAgeValid = false;
  uint32_t fixAgeMs = 0;
  bool satellitesValid = false;
  uint32_t satellites = 0;
  bool satellitesAgeValid = false;
  uint32_t satellitesAgeMs = 0;
  bool hdopValid = false;
  float hdop = 0.0f;
  bool hdopAgeValid = false;
  uint32_t hdopAgeMs = 0;
};

// GNSS u-blox (NEO-M8N) po UART0. Prędkość z Dopplera (odbiornik liczy ją sam,
// my tylko odczytujemy gps.speed). Moduł wydzielony pod przyszłe IMU.
//
// Autokonfiguracja (maintain, aż do skutku):
//   9600 default -> wykryj NMEA -> CFG-RATE 2000 ms (spoczynek) ->
//   CFG-PRT 115200 -> weryfikacja danych -> CFG-CFG zapis do flash.
// Potem pomiar (meas rate) jest przełączany dynamicznie wg pasma prędkości
// (ta sama tabelka co zapis). Nic tu nie blokuje pętli głównej: konfiguracja to
// automat (jeden krok na maintain()), a ACK/NAK wyłapuje poll() obok NMEA, więc
// czekanie na potwierdzenie nie gubi pomiarów. Wszystko jest logowane na Serial.
class Gnss {
 public:
  bool begin(long baud = 9600);
  void poll();
  void maintain(unsigned long nowMs);  // krok konfiguracji; próba co 5 s aż do skutku
  bool isConfigured() const { return configured_; }
  long baud() const { return baud_; }
  bool hasFix();
  GnssSampleQuality sampleQuality();
  // Pola do linii statusu (DBG) i zdarzen.
  float hdop();  // nie-const: TinyGPSHDOP::hdop() nie jest const
  unsigned long locationAgeMs() const;
  uint32_t charsProcessed() const { return gps_.charsProcessed(); }
  uint32_t ubxFails() const { return ubxFails_; }
  int band() const { return band_; }
  float speedKmh();
  double lat();
  double lon();
  float altM();
  float headingDeg();
  uint32_t sats();
  bool timeValid();
  bool utcTime(int& hour, int& minute, int& second);  // false gdy czas niepoprawny
  String utcStamp();  // YYYYMMDD_HHMMSS (nazwa pliku)
  String csvStamp();  // YYYY-MM-DDTHH:MM:SS.mmmZ (pole CSV, ms z ESP32)
  int rateHz() const { return rateHz_; }
  unsigned long logIntervalMs() const { return logIntervalMs_; }
  // true raz na nową epokę GNSS (commit RMC = świeża para pozycja+prędkość).
  bool consumeNewSample();

 private:
  TinyGPSPlus gps_;
  int band_ = 0;  // 0:<20 1:20-50 2:50-70 3:70-80 4:>=80
  int rateHz_ = 0;
  unsigned long logIntervalMs_ = 2000;
  long baud_ = 9600;
  bool configured_ = false;
  bool newSample_ = false;
  unsigned long lastAttempt_ = 0;
  uint32_t ubxFails_ = 0;
  int lastStampSec_ = -1;              // ostatnia sekunda GPS w csvStamp()
  unsigned long stampSecAnchorMs_ = 0;  // millis() przy zmianie sekundy (kotwica ms)
  static int bandOf(float kmh);
  static unsigned long bandIntervalMs(int band);
  void updateAdaptiveRate(float kmh);

  static constexpr unsigned long DATA_TIMEOUT_MS = 8000;
  static constexpr unsigned long UBX_ACK_TIMEOUT_MS = 1000;
  static constexpr unsigned long UART_SETTLE_MS = 120;
  static constexpr uint16_t UBX_RX_MAX_LEN = 256;

  enum class Step { Idle, Data9600, Data115200, RateAck, UartAck, UartSettle, Verify, SaveAck };
  enum class Ack { None, Waiting, Ok, Failed };
  struct UbxRx {
    uint16_t pos = 0;  // indeks następnego bajtu ramki (0 = szukamy 0xB5)
    uint16_t len = 0;
    uint8_t cls = 0, id = 0, ckA = 0, ckB = 0, rckA = 0;
    uint8_t payload[2] = {0, 0};
  };
  Step step_ = Step::Idle;
  unsigned long stepMs_ = 0;
  uint32_t stepChars_ = 0;
  Ack ack_ = Ack::None;
  uint8_t ackCls_ = 0, ackId_ = 0;
  unsigned long ackSentMs_ = 0;
  UbxRx ubxRx_;

  void waitForData(Step step, unsigned long nowMs);
  bool dataFlows() const;
  void setHostBaud(long baud);
  void abortConfigure();
  void finishConfigure();
  void ubxWrite(uint8_t cls, uint8_t id, const uint8_t* pl, uint16_t len);
  void ubxFeed(uint8_t b);
  void ubxHandleFrame();
  void ubxSetRate(uint16_t measMs);
  void ubxSetUart(uint32_t baud);
  void ubxSave();
};
