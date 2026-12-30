// Prawdziwy storage.cpp na atrapie karty SD: zapis jazdy, awarie karty, FIFO.
#include <catch_amalgamated.hpp>

#include <string>

#include "config/config.h"
#include "storage/storage.h"
#include <SD.h>

namespace {

struct Rig {
  Storage storage;

  Rig() {
    fake::resetArduino();
    fake::card = fake::Card();
  }
  ~Rig() { storage.close(); }

  bool sample(float kmh = 30.0f) {
    GnssSampleQuality q;
    q.fixValid = true;
    return storage.writeSample("2026-01-15T10:00:00.000Z", 46.95, 11.0, kmh, 2000, 180, 2000, q);
  }
  // Pętla główna w skrócie: rotacja, znaczniki, próbka co sekundę, sync co 10 s.
  void ride(int seconds, float kmh) {
    for (int s = 0; s < seconds; s++) {
      fake::advance(1000);
      storage.updateFileRotation(kmh, true);
      storage.ensureMeta();
      storage.ensureRest();
      if (!storage.isOpen() && storage.canOpenLog()) storage.openLog(stamp());
      if (storage.isOpen()) sample(kmh);
      if (++ticks_ % 10 == 0) storage.sync();
    }
  }
  String stamp() {
    char b[32];
    snprintf(b, sizeof(b), "20260115_%06lu", millis() / 1000);
    return String(b);
  }

 private:
  int ticks_ = 0;
};

int lines(const std::string& text) {
  int n = 0;
  for (char c : text) n += c == '\n';
  return n;
}

}  // namespace

TEST_CASE("SD: plik jazdy ma naglowek i jeden wiersz na probke") {
  Rig rig;
  REQUIRE(rig.storage.begin());
  REQUIRE(rig.storage.openLog("20260115_100000"));
  REQUIRE(rig.sample());
  REQUIRE(rig.sample());
  rig.storage.close();

  const std::string& csv = fake::card.text("20260115_100000.csv");
  REQUIRE(csv.rfind(SZ_CSV_HEADER "\r\n", 0) == 0);
  REQUIRE(lines(csv) == 3);
  REQUIRE_FALSE(rig.storage.recordingFault());
}

TEST_CASE("SD: bez czasu GNSS plik nie powstaje") {
  Rig rig;
  REQUIRE(rig.storage.begin());
  REQUIRE_FALSE(rig.storage.openLog(""));
  REQUIRE_FALSE(rig.storage.isOpen());
}

TEST_CASE("SD: brak karty przy starcie zglasza awarie i nie otwiera pliku") {
  Rig rig;
  fake::card.present = false;
  REQUIRE_FALSE(rig.storage.begin());
  REQUIRE(rig.storage.recordingFault());
  REQUIRE_FALSE(rig.storage.openLog("20260115_100000"));
}

TEST_CASE("SD: nieudane otwarcie ponawiane dopiero po odstepie") {
  Rig rig;
  REQUIRE(rig.storage.begin());
  fake::card.failOpenWrite = true;
  REQUIRE_FALSE(rig.storage.openLog("20260115_100000"));
  REQUIRE(rig.storage.recordingFault());
  REQUIRE_FALSE(rig.storage.canOpenLog());
  fake::advance(SZ_SD_RETRY_MS);
  REQUIRE(rig.storage.canOpenLog());

  fake::card.failOpenWrite = false;
  REQUIRE(rig.storage.openLog("20260115_100005"));
  rig.sample();
  rig.storage.sync();
  REQUIRE_FALSE(rig.storage.recordingFault());
}

TEST_CASE("SD: blad zapisu zamyka plik, a po powrocie karty jazda trwa w nowym") {
  Rig rig;
  REQUIRE(rig.storage.begin());
  rig.ride(20, 40);
  const String before = rig.storage.currentName();
  REQUIRE_FALSE(rig.storage.recordingFault());

  fake::card.failWrite = true;
  rig.ride(3, 40);
  REQUIRE(rig.storage.recordingFault());
  REQUIRE(rig.storage.writeErrors() > 0);

  fake::card.failWrite = false;
  rig.ride(30, 40);
  REQUIRE_FALSE(rig.storage.recordingFault());
  REQUIRE(rig.storage.isOpen());
  REQUIRE(rig.storage.currentName() != before);
}

TEST_CASE("SD: cicha utrata zapisu wychodzi na jaw przy najblizszym sync") {
  Rig rig;
  REQUIRE(rig.storage.begin());
  rig.ride(10, 40);
  fake::card.loseWrites = true;  // println() dalej zwraca sukces
  REQUIRE(rig.sample());
  REQUIRE_FALSE(rig.storage.recordingFault());
  rig.storage.sync();
  REQUIRE(rig.storage.recordingFault());
  REQUIRE_FALSE(rig.storage.isOpen());
}

TEST_CASE("SD: pelna karta zwalnia miejsce z najstarszych nagran i dalej zapisuje") {
  Rig rig;
  const std::string mb(1 << 20, 'x');
  for (const char* day : {"20260101", "20260102", "20260103", "20260104"}) {
    const std::string name = std::string(day) + "_100000.csv";
    fake::card.put(name, mb);
    fake::card.put(name + ".meta", "v=1");
  }
  fake::card.put("notatki.csv", mb);  // cudzy plik
  fake::card.capacity = fake::card.used() + (2u << 20);  // 2 MiB wolne, próg 4 MiB

  REQUIRE(rig.storage.begin());
  REQUIRE(rig.storage.openLog("20260115_100000"));
  REQUIRE(rig.sample());
  rig.storage.sync();

  REQUIRE_FALSE(rig.storage.recordingFault());
  REQUIRE(fake::card.freeBytes() >= SZ_SD_MIN_FREE_BYTES - 1024);
  REQUIRE_FALSE(fake::card.has("20260101_100000.csv"));
  REQUIRE_FALSE(fake::card.has("20260101_100000.csv.meta"));
  REQUIRE(fake::card.has("20260104_100000.csv"));
  REQUIRE(fake::card.has("20260104_100000.csv.meta"));
  REQUIRE(fake::card.has("notatki.csv"));
  REQUIRE(lines(fake::card.text("20260115_100000.csv")) == 2);
}

TEST_CASE("SD: w trakcie wysylki pliku nic nie jest kasowane") {
  Rig rig;
  fake::card.put("20260101_100000.csv", std::string(1 << 20, 'x'));
  fake::card.capacity = fake::card.used() + 1024;
  REQUIRE(rig.storage.begin());
  REQUIRE(rig.storage.openRead("20260101_100000.csv"));
  fake::card.removeCalls = 0;
  rig.storage.ensureFreeSpace();
  REQUIRE(fake::card.removeCalls == 0);
  rig.storage.closeRead();
  rig.storage.ensureFreeSpace();
  REQUIRE_FALSE(fake::card.has("20260101_100000.csv"));
}

TEST_CASE("SD: .meta dopiero po ruchu, a potwierdzony postoj dostaje .rest") {
  Rig rig;
  REQUIRE(rig.storage.begin());
  rig.ride(5, 0);
  const std::string first = rig.storage.currentName().c_str() + 1;
  REQUIRE_FALSE(fake::card.has(first + ".meta"));
  REQUIRE(rig.storage.countCsv() == 0);

  rig.ride(20, 30);
  REQUIRE(fake::card.has(first + ".meta"));
  REQUIRE(rig.storage.countCsv() == 1);

  rig.ride(140, 0);  // postój: rolka po 3 s, potwierdzenie po 120 s
  const std::string parked = rig.storage.currentName().c_str() + 1;
  REQUIRE(parked != first);
  REQUIRE(fake::card.has(parked + ".rest"));
  REQUIRE_FALSE(fake::card.has(parked + ".meta"));
  REQUIRE(rig.storage.countCsv() == 1);

  rig.ride(20, 30);  // ruszamy: świeży plik jazdy, plik postojowy zostaje ukryty
  const std::string next = rig.storage.currentName().c_str() + 1;
  REQUIRE(next != parked);
  REQUIRE(fake::card.has(next + ".meta"));
  REQUIRE_FALSE(fake::card.has(parked + ".meta"));
}

TEST_CASE("SD: lista zwraca najstarsze pliki za kursorem, z rozmiarem") {
  Rig rig;
  for (int i = 0; i < 15; i++) {
    char name[32];
    snprintf(name, sizeof(name), "20260115_1000%02d.csv", i);
    fake::card.put(name, std::string(100 + i, 'x'));
    fake::card.put(std::string(name) + ".meta", "v=1");
  }
  fake::card.put("20260115_100099.csv", "bez meta");
  fake::card.put("20260115_100098.csv.meta", "meta bez csv");
  REQUIRE(rig.storage.begin());

  StorageEntry out[SZ_BLE_LIST_MAX];
  REQUIRE(rig.storage.listCsv("", SZ_BLE_LIST_MAX, out) == SZ_BLE_LIST_MAX);
  REQUIRE(std::string(out[0].name) == "20260115_100000.csv");
  REQUIRE(out[0].size == 100);
  REQUIRE(rig.storage.listCsv(out[SZ_BLE_LIST_MAX - 1].name, SZ_BLE_LIST_MAX, out) == 3);
  REQUIRE(std::string(out[2].name) == "20260115_100014.csv");
}

TEST_CASE("SD: blad odczytu nie udaje konca pliku") {
  Rig rig;
  fake::card.put("20260115_100000.csv", std::string(1000, 'x'));
  REQUIRE(rig.storage.begin());
  REQUIRE(rig.storage.openRead("20260115_100000.csv"));
  uint8_t buf[512];
  REQUIRE(rig.storage.readBytes(buf, sizeof(buf)) == 512);
  fake::card.failReadAt = 512;
  REQUIRE(rig.storage.readBytes(buf, sizeof(buf)) == 0);
  REQUIRE(rig.storage.readError());
  rig.storage.closeRead();
  REQUIRE_FALSE(rig.storage.openRead("nie_ma.csv"));
}

TEST_CASE("SD: stan rekordu przezywa restart, a uszkodzony czeka na PWA") {
  Rig rig;
  REQUIRE(rig.storage.begin());
  REQUIRE(rig.storage.recordReady());
  REQUIRE(rig.storage.applyPwaRecord(802, "2026-01-15T10:00:00.000Z"));

  Storage restarted;
  REQUIRE(restarted.begin());
  REQUIRE(restarted.recordReady());
  REQUIRE(restarted.confirmedRecordTenthsKmh() == 802);

  fake::card.put("record.state", "smieci");
  Storage damaged;
  REQUIRE(damaged.begin());
  REQUIRE_FALSE(damaged.recordReady());
  REQUIRE_FALSE(damaged.updateRecord(120, "2026-01-15T10:00:00.000Z", millis()).signal);
}
