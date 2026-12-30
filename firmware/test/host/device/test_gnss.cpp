// Prawdziwy gnss.cpp + TinyGPSPlus, z symulatorem odbiornika u-blox na UART.
#include <catch_amalgamated.hpp>

#include <string>
#include <vector>

#include "config/config.h"
#include "gnss/gnss.h"

namespace {

class Ublox {
 public:
  long baud = 9600;
  unsigned rateMs = 1000;
  bool silent = false;
  bool answers = true;   // potwierdza komendy UBX
  bool reject = false;   // odpowiada NAK zamiast ACK
  bool saved = false;
  double kmh = 0;
  int sats = 9;
  int epochs = 0;
  unsigned ackDelayMs = 20;

  Ublox() {
    fake::resetArduino();
    Serial0 = HardwareSerial();
    Serial0.onWrite = [this](uint8_t b) { onByte(b); };
    fake::onTick = [this]() { tick(); };
  }
  ~Ublox() {
    fake::onTick = nullptr;
    Serial0.onWrite = nullptr;
  }

 private:
  std::vector<uint8_t> cmd_;
  std::vector<uint8_t> reply_;
  unsigned long replyAt_ = 0;
  long newBaud_ = 0;
  unsigned long nextEpoch_ = 0;

  void push(const std::string& s) {
    if (Serial0.baud != baud) return;  // zła prędkość = same śmieci
    for (char c : s) Serial0.rx.push_back(static_cast<uint8_t>(c));
  }
  static std::string nmea(const std::string& body) {
    uint8_t ck = 0;
    for (char c : body) ck ^= static_cast<uint8_t>(c);
    char tail[8];
    snprintf(tail, sizeof(tail), "*%02X\r\n", ck);
    return "$" + body + tail;
  }
  void tick() {
    if (!reply_.empty() && millis() >= replyAt_) {
      push(std::string(reply_.begin(), reply_.end()));
      reply_.clear();
      if (newBaud_) baud = newBaud_;
      newBaud_ = 0;
    }
    if (silent || millis() < nextEpoch_) return;
    nextEpoch_ = millis() + rateMs;
    epochs++;
    const unsigned long s = millis() / 1000;
    char b[128];
    snprintf(b, sizeof(b), "GPGGA,10%02lu%02lu.00,4657.00000,N,01100.00000,E,1,%02d,0.80,2000.0,M,48.0,M,,",
             s / 60 % 60, s % 60, sats);
    push(nmea(b));
    snprintf(b, sizeof(b), "GPRMC,10%02lu%02lu.00,A,4657.00000,N,01100.00000,E,%.3f,180.0,150126,,,A",
             s / 60 % 60, s % 60, kmh / 1.852);
    push(nmea(b));
  }
  void onByte(uint8_t b) {
    if (Serial0.baud != baud || silent) return;
    cmd_.push_back(b);
    if (cmd_.size() == 1 && b != 0xB5) cmd_.clear();
    if (cmd_.size() < 6) return;
    const size_t len = cmd_[4] | (cmd_[5] << 8);
    if (cmd_.size() < len + 8) return;
    uint8_t a = 0, c = 0;
    for (size_t i = 2; i < len + 6; i++) c += (a += cmd_[i]);
    if (a == cmd_[len + 6] && c == cmd_[len + 7] && cmd_[2] == 0x06) handle(cmd_[3]);
    cmd_.clear();
  }
  void handle(uint8_t id) {
    const uint8_t* p = cmd_.data() + 6;
    if (!reject) {
      if (id == 0x08) rateMs = p[0] | (p[1] << 8);
      if (id == 0x00) newBaud_ = p[8] | (p[9] << 8) | (p[10] << 16) | (long(p[11]) << 24);
      if (id == 0x09) saved = true;
    }
    if (!answers) return;
    std::vector<uint8_t> r = {0xB5, 0x62, 0x05, static_cast<uint8_t>(reject ? 0 : 1), 2, 0, 0x06, id};
    uint8_t a = 0, c = 0;
    for (size_t i = 2; i < r.size(); i++) c += (a += r[i]);
    r.push_back(a);
    r.push_back(c);
    reply_ = r;
    replyAt_ = millis() + ackDelayMs;
  }
};

int runFor(Gnss& gnss, unsigned long ms) {
  int samples = 0;
  for (unsigned long i = 0; i < ms; i++) {
    fake::advance(1);
    gnss.poll();
    gnss.maintain(millis());
    if (gnss.consumeNewSample()) samples++;
  }
  return samples;
}

void configure(Gnss& gnss) {
  gnss.begin();
  for (int s = 0; s < 40 && !gnss.isConfigured(); s++) runFor(gnss, 1000);
  REQUIRE(gnss.isConfigured());
  runFor(gnss, 100);  // potwierdzenie ostatniej komendy
}

}  // namespace

TEST_CASE("GNSS: nowy modul dostaje 0.5 Hz, 115200 i zapis do flash") {
  Ublox module;
  Gnss gnss;
  configure(gnss);
  REQUIRE(module.rateMs == 2000);
  REQUIRE(module.baud == 115200);
  REQUIRE(gnss.baud() == 115200);
  REQUIRE(module.saved);
  REQUIRE(gnss.ubxFails() == 0);
}

TEST_CASE("GNSS: modul z zapisana konfiguracja jest przejmowany na 115200") {
  Ublox module;
  module.baud = 115200;
  Gnss gnss;
  configure(gnss);
  REQUIRE(gnss.baud() == 115200);
  REQUIRE(module.rateMs == 2000);
}

TEST_CASE("GNSS: NAK przerywa konfiguracje, kolejna proba sie udaje") {
  Ublox module;
  module.reject = true;
  Gnss gnss;
  gnss.begin();
  runFor(gnss, 8000);
  REQUIRE_FALSE(gnss.isConfigured());
  REQUIRE(gnss.ubxFails() == 1);
  REQUIRE(gnss.baud() == 9600);

  module.reject = false;
  runFor(gnss, 15000);
  REQUIRE(gnss.isConfigured());
  REQUIRE(module.baud == 115200);
}

TEST_CASE("GNSS: jedna epoka to dokladnie jedna probka z poprawnymi polami") {
  Ublox module;
  Gnss gnss;
  configure(gnss);
  module.kmh = 15;
  runFor(gnss, 4000);
  const int before = module.epochs;
  const int samples = runFor(gnss, 20000);
  REQUIRE(samples == module.epochs - before);
  REQUIRE(gnss.hasFix());
  REQUIRE(gnss.speedKmh() == Catch::Approx(15).margin(0.1));
  REQUIRE(gnss.lat() == Catch::Approx(46.95));
  REQUIRE(gnss.lon() == Catch::Approx(11.0));
  REQUIRE(gnss.altM() == Catch::Approx(2000));
  REQUIRE(std::string(gnss.utcStamp().c_str()).rfind("20260115_10", 0) == 0);
  REQUIRE(gnss.csvStamp().length() == 24);
  const GnssSampleQuality q = gnss.sampleQuality();
  REQUIRE(q.fixValid);
  REQUIRE(q.satellites == 9);
  REQUIRE(q.hdop == Catch::Approx(0.8));
}

TEST_CASE("GNSS: czestotliwosc pomiaru idzie za predkoscia") {
  Ublox module;
  Gnss gnss;
  configure(gnss);
  module.kmh = 35;
  runFor(gnss, 6000);
  REQUIRE(module.rateMs == 1000);
  module.kmh = 90;
  runFor(gnss, 6000);
  REQUIRE(module.rateMs == 100);
  REQUIRE(gnss.logIntervalMs() == 100);
  module.kmh = 0;
  runFor(gnss, 6000);
  REQUIRE(module.rateMs == 2000);
}

TEST_CASE("GNSS: fix gasnie po utracie danych i przy zbyt malej liczbie satelitow") {
  Ublox module;
  Gnss gnss;
  configure(gnss);
  runFor(gnss, 5000);
  REQUIRE(gnss.hasFix());
  module.silent = true;
  runFor(gnss, 8000);
  REQUIRE_FALSE(gnss.hasFix());
  module.silent = false;
  module.sats = 2;
  runFor(gnss, 5000);
  REQUIRE_FALSE(gnss.hasFix());
}

TEST_CASE("GNSS: cisza z odbiornika nie zatrzymuje petli glownej") {
  Ublox module;
  module.silent = true;
  Gnss gnss;
  gnss.begin();
  // Dwie pełne próby konfiguracji: samo poll()/maintain() nigdy nie czeka.
  for (int i = 0; i < 40000; i++) {
    fake::advance(1);
    const unsigned long t0 = millis();
    gnss.poll();
    gnss.maintain(millis());
    REQUIRE(millis() == t0);
  }
  REQUIRE_FALSE(gnss.isConfigured());

  module.silent = false;  // odbiornik się odzywa: konfiguracja rusza sama
  runFor(gnss, 40000);
  REQUIRE(gnss.isConfigured());
}

TEST_CASE("GNSS: konfiguracja w trakcie jazdy konczy z czestotliwoscia dla predkosci") {
  Ublox module;
  module.kmh = 90;
  Gnss gnss;
  configure(gnss);
  REQUIRE(module.rateMs == 100);
  REQUIRE(gnss.logIntervalMs() == 100);
}

TEST_CASE("GNSS: brak potwierdzenia zmiany czestotliwosci nie zatrzymuje pomiarow") {
  Ublox module;
  Gnss gnss;
  configure(gnss);
  module.answers = false;
  module.kmh = 35;
  const int before = module.epochs;
  const int samples = runFor(gnss, 10000);
  REQUIRE(samples == module.epochs - before);
  REQUIRE(gnss.ubxFails() == 1);
}

TEST_CASE("GNSS: zmiana czestotliwosci nie gubi pomiarow") {
  Ublox module;
  Gnss gnss;
  configure(gnss);
  module.kmh = 90;
  runFor(gnss, 6000);
  REQUIRE(module.rateMs == 100);
  module.ackDelayMs = 350;  // potwierdzenie po kilku epokach
  const int before = module.epochs;
  module.kmh = 75;
  const int samples = runFor(gnss, 3000);
  REQUIRE(samples == module.epochs - before);
}
