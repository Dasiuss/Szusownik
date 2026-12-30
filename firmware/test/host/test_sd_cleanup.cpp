#include <catch_amalgamated.hpp>

#include <map>
#include <set>
#include <string>

#include "core/sd_cleanup.h"

using namespace core;

namespace {
// Atrapa karty z regułą prawdziwej biblioteki: remove() odrzuca ścieżkę bez '/'.
struct FakeCard : SdCleanupPort {
  std::map<std::string, uint64_t> files;  // nazwa bez '/'
  std::set<std::string> locked;
  uint64_t capacity = 1000;
  int scans = 0;

  uint64_t freeBytes() override {
    uint64_t used = 0;
    for (const auto& file : files) used += file.second;
    return used >= capacity ? 0 : capacity - used;
  }
  size_t listOldest(ListEntry* out, size_t maxCount) override {
    scans++;
    size_t count = 0;
    for (const auto& file : files) {
      if (isRecordingName(file.first.c_str()))
        count = listInsert(out, count, maxCount, file.first.c_str(), 0);
    }
    return count;
  }
  bool remove(const char* path) override {
    if (path[0] != '/') return false;
    if (locked.count(path + 1)) return false;
    return files.erase(path + 1) > 0;
  }
};

SdCleanupResult clean(FakeCard& card, uint64_t minFree) {
  return sdCleanup(card, minFree, ".meta", ".rest");
}
}  // namespace

TEST_CASE("sd_cleanup: pelna karta traci najstarsze nagranie ze znacznikami") {
  FakeCard card;
  card.files = {{"20260101_100000.csv", 400}, {"20260101_100000.csv.meta", 10},
                {"20260102_100000.csv", 400}, {"20260102_100000.csv.rest", 10},
                {"record.state", 10}};
  const SdCleanupResult result = clean(card, 300);
  REQUIRE(result.enough);
  REQUIRE(result.removed == 1);
  REQUIRE(card.files.count("20260101_100000.csv") == 0);
  REQUIRE(card.files.count("20260101_100000.csv.meta") == 0);
  REQUIRE(card.files.count("20260102_100000.csv") == 1);
  REQUIRE(card.files.count("20260102_100000.csv.rest") == 1);
  REQUIRE(card.files.count("record.state") == 1);
}

TEST_CASE("sd_cleanup: przy wystarczajacym miejscu niczego nie rusza") {
  FakeCard card;
  card.files = {{"20260101_100000.csv", 100}};
  const SdCleanupResult result = clean(card, 300);
  REQUIRE(result.enough);
  REQUIRE(result.removed == 0);
  REQUIRE(card.scans == 0);
  REQUIRE(card.files.size() == 1);
}

TEST_CASE("sd_cleanup: plik nie do skasowania nie blokuje kolejnych") {
  FakeCard card;
  card.files = {{"20260101_100000.csv", 400}, {"20260102_100000.csv", 400}};
  card.locked = {"20260101_100000.csv"};
  const SdCleanupResult result = clean(card, 300);
  REQUIRE(result.enough);
  REQUIRE(result.removed == 1);
  REQUIRE(result.failed == 1);
  REQUIRE(card.files.count("20260102_100000.csv") == 0);
}

TEST_CASE("sd_cleanup: konczy prace, gdy nie ma czego kasowac") {
  FakeCard card;
  card.files = {{"zdjecia.zip", 1000}, {"notatki.csv", 0}};
  const SdCleanupResult result = clean(card, 300);
  REQUIRE_FALSE(result.enough);
  REQUIRE(result.removed == 0);
  REQUIRE(card.files.size() == 2);
}

TEST_CASE("sd_cleanup: wiele malych plikow kasuje partiami, najstarsze pierwsze") {
  FakeCard card;
  for (int i = 0; i < 50; i++) {
    char name[24];
    snprintf(name, sizeof(name), "20260101_1000%02d.csv", i);
    card.files[name] = 20;
  }
  const SdCleanupResult result = clean(card, 800);
  REQUIRE(result.enough);
  REQUIRE(result.removed == 40);
  REQUIRE(card.scans == 3);
  REQUIRE(card.files.begin()->first == "20260101_100040.csv");
}

TEST_CASE("sd_cleanup: rozpoznaje tylko nazwy nagran") {
  REQUIRE(isRecordingName("20260101_120000.csv"));
  REQUIRE(isRecordingName("20260101_120000.CSV"));
  REQUIRE_FALSE(isRecordingName("20260101_120000.csv.meta"));
  REQUIRE_FALSE(isRecordingName("20260101-120000.csv"));
  REQUIRE_FALSE(isRecordingName("notatki.csv"));
  REQUIRE_FALSE(isRecordingName(nullptr));
}
