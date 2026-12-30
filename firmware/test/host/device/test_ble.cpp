// Prawdziwy ble.cpp (z miniz, storage.cpp i audio.cpp). Test gra rolę telefonu:
// pisze komendy, odbiera ramki, potwierdza je i rozpakowuje plik.
#include <catch_amalgamated.hpp>

#include <fstream>
#include <iterator>
#include <set>
#include <string>
#include <vector>

#include "audio/audio.h"
#include "ble/ble.h"
#include "ble/crc32.h"
#include "config/config.h"
#include "inflate.h"
#include "storage/storage.h"
#include <NimBLEDevice.h>
#include <Preferences.h>
#include <SD.h>

namespace {

const char* const NAME = "20260115_100000.csv";

class Phone {
 public:
  Storage storage;
  Beeper beeper;
  BleFiles ble;

  // Zachowanie telefonu i łącza
  bool acks = true;
  std::set<uint32_t> loseOnce;    // ramki zgubione w powietrzu
  std::set<int> refuseNotify;     // wywołania notify() odrzucone przez NimBLE
  // Odebrane
  std::vector<uint8_t> stream;
  uint32_t expected = 0;
  bool ended = false;
  int frames = 0;
  uint32_t highestSeq = 0;
  uint32_t maxWindow = 0;
  unsigned long minGapMs = 1000000;

  Phone() {
    fake::resetArduino();
    fake::card = fake::Card();
    fake::nvs.clear();
  }
  ~Phone() { storage.close(); }

  void addFile(const std::string& name, const std::string& data) {
    fake::card.put(name, data);
    fake::card.put(name + ".meta", "v=1");
  }
  void boot() {
    storage.begin();
    beeper.begin();
    ble.setBeeper(&beeper);
    ble.begin(&storage);
    NimBLEConnInfo info;
    fake::bleServer->callbacks->onConnect(fake::bleServer.get(), info);
    chr(SZ_UUID_DATA).onNotify = [this](std::vector<uint8_t> f) { return onFrame(f); };
    ble.poll();
  }
  NimBLECharacteristic& chr(const char* uuid) {
    return *fake::bleServer->service.characteristics.at(uuid);
  }
  std::string status() { return chr(SZ_UUID_STAT).getValue(); }
  std::string info() { return chr(SZ_UUID_INFO).getValue(); }
  void send(const std::string& cmd) { chr(SZ_UUID_CTRL).write(cmd); }
  std::string command(const std::string& cmd) {
    send(cmd);
    ble.poll();
    return status();
  }
  void run(unsigned long ms) {
    for (unsigned long i = 0; i < ms; i++) {
      fake::advance(1);
      ble.poll();
    }
  }
  void download(const std::string& name, unsigned long limitMs = 60000) {
    command(SZ_CMD_START_FILE + name);
    for (unsigned long i = 0; i < limitMs && ble.busy(); i++) run(1);
  }

 private:
  int notifyCalls_ = 0;
  uint32_t acked_ = 0;
  unsigned long lastFrameMs_ = 0;

  bool onFrame(const std::vector<uint8_t>& f) {
    if (refuseNotify.count(notifyCalls_++)) return false;
    const uint32_t seq = f[0] | (f[1] << 8) | (f[2] << 16) | (static_cast<uint32_t>(f[3]) << 24);
    // Odstęp dotyczy ramek danych; pusty marker końca firmware wysyła bez czekania.
    if (frames++ > 0 && f.size() > 4 && millis() - lastFrameMs_ < minGapMs) minGapMs = millis() - lastFrameMs_;
    lastFrameMs_ = millis();
    if (seq > highestSeq) highestSeq = seq;
    if (highestSeq + 1 - acked_ > maxWindow) maxWindow = highestSeq + 1 - acked_;
    if (loseOnce.erase(seq)) return true;  // notify()==true nie znaczy "doszło"
    if (seq > expected) {
      if (acks) send(SZ_CMD_NACK + std::to_string(expected));
      return true;
    }
    if (seq < expected) return true;
    expected++;
    stream.insert(stream.end(), f.begin() + 4, f.end());
    ended = f.size() == 4;
    if (acks && (ended || expected % SZ_BLE_ACK_BLOCK == 0)) {
      acked_ = expected;
      send(SZ_CMD_ACK + std::to_string(expected));
    }
    return true;
  }
};

std::string ride() {
  std::ifstream in("test data/20260926_181420.csv", std::ios::binary);
  return std::string(std::istreambuf_iterator<char>(in), {});
}

// Dane, które się nie kompresują: dużo ramek, więc pełne okno.
std::string noise(size_t n) {
  std::string s;
  uint32_t x = 1;
  while (s.size() < n) {
    x = x * 1103515245u + 12345u;
    s += static_cast<char>(x >> 16);
  }
  return s;
}

bool contains(const std::string& text, const std::string& part) {
  return text.find(part) != std::string::npos;
}

const uint8_t kRoute[] = {  // golden z test_route.cpp, CRC 26EA8EF9, 6 punktów
    0x01, 0x00, 0x60, 0x00, 0xfc, 0x1b, 0x80, 0x77, 0x8e, 0x06, 0x06, 0x00, 0x02, 0x00,
    0xe4, 0x07, 0x00, 0x00, 0x00, 0x00, 0x98, 0x00, 0x23, 0xff, 0x30, 0x01, 0xd7, 0xfd,
    0xc8, 0x01, 0x8c, 0xfc, 0x30, 0x01, 0xb4, 0xfe, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01,
    0x00, 0x00, 0x22, 0x06, 0x31, 0x01, 0x0c, 0x22, 0x06, 0xe4, 0x07, 0x47, 0x61, 0x69,
    0x73, 0x6c, 0x61, 0x63, 0x68, 0x6b, 0x6f, 0x67, 0x6c, 0xf9, 0x8e, 0xea, 0x26};

void writeRoute(Phone& phone, std::vector<uint8_t> blob, size_t chunk) {
  for (size_t at = 0; at < blob.size(); at += chunk) {
    std::string w;
    for (size_t v : {at, blob.size()}) {
      w += static_cast<char>(v & 0xFF);
      w += static_cast<char>(v >> 8);
    }
    w.append(blob.begin() + at, blob.begin() + std::min(at + chunk, blob.size()));
    phone.chr(SZ_UUID_ROUTE).write(w);
  }
  phone.ble.poll();
}

}  // namespace

TEST_CASE("BLE: realne nagranie dochodzi bajt w bajt, z CRC jak z urzadzenia") {
  Phone phone;
  const std::string csv = ride();
  REQUIRE(csv.size() == 216651);
  phone.addFile(NAME, csv);
  phone.boot();
  phone.download(NAME);

  REQUIRE(phone.ended);
  REQUIRE(testutil::Inflater(phone.stream).run() == csv);
  REQUIRE(contains(phone.status(), std::string("done ") + NAME + " raw=216651"));
  REQUIRE(contains(phone.status(), "crc=CF1B7DB8"));
  REQUIRE(phone.minGapMs >= SZ_BLE_NOTIFY_MS);
  REQUIRE_FALSE(phone.storage.readOpen());
}

TEST_CASE("BLE: zgubione ramki wracaja po NACK") {
  Phone phone;
  const std::string csv = ride();
  phone.addFile(NAME, csv);
  phone.boot();
  phone.loseOnce = {0, 7, 40, 41, 42, 100};
  phone.download(NAME);
  REQUIRE(phone.loseOnce.empty());
  REQUIRE(testutil::Inflater(phone.stream).run() == csv);
}

TEST_CASE("BLE: ramka odrzucona przez stos jest ponawiana, nie gubiona") {
  Phone phone;
  const std::string csv = ride();
  phone.addFile(NAME, csv);
  phone.boot();
  phone.refuseNotify = {0, 3, 4, 5, 60};
  phone.download(NAME);
  REQUIRE(phone.ble.notifyFails() == 5);
  REQUIRE(testutil::Inflater(phone.stream).run() == csv);
}

TEST_CASE("BLE: okno nie przekracza limitu, a milczacy telefon konczy transfer") {
  Phone phone;
  phone.addFile(NAME, noise(200000));
  phone.boot();
  phone.acks = false;
  phone.download(NAME, 30000);
  REQUIRE_FALSE(phone.ble.busy());
  REQUIRE(phone.maxWindow == SZ_BLE_WINDOW);
  REQUIRE(phone.frames > SZ_BLE_WINDOW);  // były retransmisje
  REQUIRE(phone.status() == std::string(SZ_ERR_ACK_TIMEOUT) + " " + NAME);
  REQUIRE_FALSE(phone.storage.readOpen());
}

TEST_CASE("BLE: zgubiony koncowy marker jest ponawiany") {
  Phone phone;
  phone.addFile(NAME, "krotki plik");
  phone.boot();
  phone.loseOnce = {1};
  phone.download(NAME);
  REQUIRE(phone.ended);
  REQUIRE(contains(phone.status(), "done "));
}

TEST_CASE("BLE: bledy karty maja wlasny status z nazwa pliku") {
  Phone phone;
  phone.addFile(NAME, noise(20000));
  phone.boot();
  REQUIRE(phone.command("START_FILE:nie_ma.csv") == "err:open nie_ma.csv");
  fake::card.failReadAt = 5120;
  phone.download(NAME);
  REQUIRE(phone.status() == std::string(SZ_ERR_READ) + " " + NAME);
}

TEST_CASE("BLE: START zamyka biezace nagranie, a STOP przerywa transfer") {
  Phone phone;
  phone.addFile(NAME, noise(200000));
  phone.boot();
  REQUIRE(phone.storage.openLog("20260115_120000"));
  phone.command(std::string(SZ_CMD_START_FILE) + NAME);
  REQUIRE_FALSE(phone.storage.isOpen());
  phone.run(100);
  REQUIRE(phone.ble.busy());
  REQUIRE(phone.command(SZ_CMD_STOP) == SZ_ST_OK);
  REQUIRE_FALSE(phone.ble.busy());
}

TEST_CASE("BLE: LIST stronicuje i odsyla kursor") {
  Phone phone;
  for (int i = 10; i < 24; i++) phone.addFile("20260115_1000" + std::to_string(i) + ".csv", "abc");
  fake::card.put("20260115_100099.csv", "postoj bez meta");
  phone.boot();
  const std::string first = phone.command("LIST:");
  REQUIRE(first.rfind("list 0 20260115_100010.csv 3 ", 0) == 0);
  REQUIRE(first.size() < 512);  // limit atrybutu ATT
  REQUIRE_FALSE(contains(first, "100022"));
  REQUIRE(phone.command("LIST:20260115_100021.csv") ==
          "list 20260115_100021.csv 20260115_100022.csv 3 20260115_100023.csv 3");
  REQUIRE(phone.command("LIST:20260115_100023.csv") == "list 20260115_100023.csv");
}

TEST_CASE("BLE: ustawienia sa przycinane, widoczne w INFO i przezywaja restart") {
  Phone phone;
  phone.boot();
  REQUIRE(phone.command("SETVOL:LOW:150") == "vol low=100 high=40");
  REQUIRE(phone.command("SETFREQ:SHORT:100") == "freq short=600 long=1100");
  REQUIRE(phone.command("SETTIMING:GAP:75") == "timing short=56 long=140 gap=75 interval=1000");
  REQUIRE(phone.command("SETMINBEEP:80") == "beep min=80");
  REQUIRE(contains(phone.info(), "\"volLow\":100"));
  REQUIRE(contains(phone.info(), "\"minBeepKmh\":80"));
  REQUIRE(phone.info().size() < 512);

  Beeper restarted;
  restarted.begin();
  REQUIRE(restarted.volLow() == 100);
  REQUIRE(restarted.beepGapMs() == 75);
}

TEST_CASE("BLE: rekord z PWA jest walidowany i zapisywany") {
  Phone phone;
  phone.boot();
  REQUIRE(phone.command("SETRECORD:802:2026-01-15T10:00:00.000Z") ==
          "record ok 802 2026-01-15T10:00:00.000Z");
  REQUIRE(phone.storage.confirmedRecordTenthsKmh() == 802);
  REQUIRE(phone.command("SETRECORD:abc") == SZ_ERR_RECORD);
}

TEST_CASE("BLE: parowanie i rekord sa odrzucane w trakcie transferu") {
  Phone phone;
  phone.addFile(NAME, noise(200000));
  phone.boot();
  phone.command(std::string(SZ_CMD_START_FILE) + NAME);
  phone.run(50);
  REQUIRE(phone.command(SZ_CMD_PAIR) == SZ_ERR_BUSY);
  REQUIRE_FALSE(phone.ble.takePairRequest());
  REQUIRE(phone.command("SETRECORD:802:-") == SZ_ERR_BUSY);
  phone.command(SZ_CMD_STOP);
  REQUIRE(phone.command(SZ_CMD_PAIR) == SZ_ST_PAIR_WAIT);
  REQUIRE(phone.ble.takePairRequest());
}

TEST_CASE("BLE: trasa sklada sie z porcji; uszkodzona nie zastepuje poprzedniej") {
  Phone phone;
  phone.boot();
  std::vector<uint8_t> blob(std::begin(kRoute), std::end(kRoute));
  writeRoute(phone, blob, 20);
  REQUIRE(phone.status() == "route ok crc=26EA8EF9 points=6");
  REQUIRE(phone.ble.routeVersion() == 0x26EA8EF9u);
  REQUIRE(contains(phone.info(), "\"routePoints\":6"));

  blob[20] ^= 0xFF;
  writeRoute(phone, blob, 20);
  REQUIRE(phone.status() == "route err crc=26EA8EF9");
  REQUIRE(phone.ble.routeRawLen() == sizeof(kRoute));
  REQUIRE(phone.ble.routeRaw()[20] == kRoute[20]);

  phone.ble.clearRoute();
  REQUIRE(contains(phone.info(), "\"routePoints\":0"));
}

TEST_CASE("BLE: nadmiar komend w jednej petli nie psuje kolejki") {
  Phone phone;
  phone.boot();
  for (int i = 1; i <= 20; i++) phone.send("SETVOL:LOW:" + std::to_string(i));
  phone.ble.poll();
  REQUIRE(phone.status() == "vol low=7 high=40");  // 8 miejsc w pierścieniu = 7 komend
  REQUIRE(contains(fake::log, "zgubiono=13"));
  REQUIRE(phone.command("SETVOL:LOW:33") == "vol low=33 high=40");
}

TEST_CASE("BLE: reklamowanie zwalnia w ruchu, a po rozlaczeniu przyspiesza na postoju") {
  Phone phone;
  phone.boot();
  REQUIRE(fake::bleAdvertising.interval == SZ_BLE_ADV_FAST_INTERVAL);
  NimBLEConnInfo info;
  fake::bleServer->callbacks->onDisconnect(fake::bleServer.get(), info, 0);
  phone.ble.updateAdvForSpeed(40);
  REQUIRE(fake::bleAdvertising.interval == SZ_BLE_ADV_SLOW_INTERVAL);
  phone.ble.updateAdvForSpeed(0);
  REQUIRE(fake::bleAdvertising.interval == SZ_BLE_ADV_FAST_INTERVAL);
}
