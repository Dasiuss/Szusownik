#include <catch_amalgamated.hpp>

#include "core/run_tracker.h"

using Catch::Approx;
using namespace core;

namespace {

// Baro == GPS => filtr komplementarny zwraca dokładnie GPS, więc ZigZag
// działa na MA5 z zadanego profilu wysokości.
void step(RunTracker& t, float speed, float alt, unsigned long now) {
  t.update(speed, alt, alt, true, now);
}

}  // namespace

TEST_CASE("run_tracker: hero live w zjeździe, zamrożony na wyciągu") {
  RunTracker t;

  // Zjazd A: 2000 -> 1820 (10 próbek), prędkość rośnie 20..110.
  for (int i = 0; i < 10; i++) step(t, 20.0f + i * 10.0f, 2000.0f - i * 20.0f, i * 1000UL);
  REQUIRE(t.displayMaxKmh() == Approx(110.0f).margin(1.0f));  // live
  REQUIRE(t.lastRunMaxKmh() == Approx(0.0f));                 // dołka jeszcze nie było

  // Wyciąg B: 1840 -> 2000, prędkość 12. W trakcie podejścia wykryty dołek.
  for (int i = 1; i <= 9; i++) step(t, 12.0f, 1820.0f + i * 20.0f, (9 + i) * 1000UL);
  REQUIRE_FALSE(t.descending());
  REQUIRE(t.lastRunMaxKmh() == Approx(110.0f).margin(1.0f));  // zjazd A zamknięty
  REQUIRE(t.displayMaxKmh() == Approx(110.0f).margin(1.0f));  // zamrożony mimo SPD 12

  // Zjazd C: 1980 -> 1820, prędkość 30..110. W trakcie szczyt -> trend malejący.
  for (int i = 1; i <= 9; i++) step(t, 20.0f + i * 10.0f, 2000.0f - i * 20.0f, (18 + i) * 1000UL);
  REQUIRE(t.descending());
  REQUIRE(t.displayMaxKmh() == Approx(110.0f).margin(1.0f));  // live w zjeździe C

  // Wyciąg D domyka zjazd C.
  for (int i = 1; i <= 4; i++) step(t, 12.0f, 1820.0f + i * 20.0f, (27 + i) * 1000UL);
  REQUIRE(t.lastRunMaxKmh() == Approx(110.0f).margin(1.0f));
  REQUIRE(t.displayMaxKmh() == Approx(110.0f).margin(1.0f));
}

TEST_CASE("run_tracker: bez fixa zamraża stan") {
  RunTracker t;
  for (int i = 0; i < 6; i++) step(t, 80.0f, 2000.0f - i * 20.0f, i * 1000UL);
  const float before = t.displayMaxKmh();
  REQUIRE_FALSE(t.update(0.0f, 1000.0f, 1000.0f, false, 6000UL));
  REQUIRE(t.displayMaxKmh() == Approx(before));
}

TEST_CASE("run_tracker: przerwa >= 1 h zamyka zjazd") {
  RunTracker t;
  for (int i = 0; i < 6; i++) step(t, 100.0f, 2000.0f - i * 20.0f, i * 1000UL);
  const bool closed = t.update(0.0f, 1800.0f, 1800.0f, true, 5000UL + 3600000UL);
  REQUIRE(closed);
  REQUIRE(t.lastRunMaxKmh() == Approx(100.0f).margin(1.0f));
}

TEST_CASE("run_tracker: wysokość z fuzji jest dostępna po pierwszej próbce") {
  RunTracker t;
  step(t, 10.0f, 1234.0f, 0);
  REQUIRE(t.altitudeM() == Approx(1234.0f));
}

TEST_CASE("run_tracker: czas zjazdu rosnie na zywo i zamraza sie na wyciagu") {
  RunTracker t;
  for (int i = 0; i < 10; i++) step(t, 20.0f + i * 10.0f, 2000.0f - i * 20.0f, i * 1000UL);
  REQUIRE(t.descending());
  const uint16_t live1 = t.displayRunTimeSec();
  REQUIRE(live1 > 0);

  step(t, 20.0f, 1800.0f, 10000UL);
  const uint16_t live2 = t.displayRunTimeSec();
  REQUIRE(live2 > live1);

  // Podejście zamyka zjazd — czas zamrożony.
  for (int i = 1; i <= 9; i++) step(t, 12.0f, 1820.0f + i * 20.0f, (10 + i) * 1000UL);
  REQUIRE_FALSE(t.descending());
  const uint16_t frozen = t.displayRunTimeSec();
  REQUIRE(frozen >= live2);
  for (int i = 1; i <= 4; i++) step(t, 12.0f, 2000.0f + i * 20.0f, (19 + i) * 1000UL);
  REQUIRE(t.displayRunTimeSec() == frozen);
}

TEST_CASE("run_tracker: przerwa >= 1 h zamyka czas i nie wlicza luki") {
  RunTracker t;
  for (int i = 0; i < 10; i++) step(t, 100.0f, 2000.0f - i * 20.0f, i * 1000UL);
  const uint16_t before = t.displayRunTimeSec();
  REQUIRE(before > 0);
  const bool closed = t.update(0.0f, 1800.0f, 1800.0f, true, 9000UL + 3600000UL);
  REQUIRE(closed);
  REQUIRE(t.displayRunTimeSec() == before);
  REQUIRE(t.displayMaxKmh() == Approx(100.0f).margin(1.0f));
}

TEST_CASE("run_tracker: przerwa na wyciagu nie kasuje ostatniego zjazdu") {
  RunTracker t;
  for (int i = 0; i < 10; i++) step(t, 20.0f + i * 10.0f, 2000.0f - i * 20.0f, i * 1000UL);
  for (int i = 1; i <= 9; i++) step(t, 12.0f, 1820.0f + i * 20.0f, (9 + i) * 1000UL);
  const uint16_t frozenTime = t.displayRunTimeSec();
  const float frozenMax = t.displayMaxKmh();
  REQUIRE(frozenTime > 0);
  REQUIRE(frozenMax == Approx(110.0f).margin(1.0f));

  const bool closed = t.update(12.0f, 2000.0f, 2000.0f, true, 18000UL + 3600000UL);
  REQUIRE(closed);
  REQUIRE(t.displayRunTimeSec() == frozenTime);
  REQUIRE(t.displayMaxKmh() == Approx(frozenMax).margin(1.0f));
}

TEST_CASE("run_tracker: clamp czasu powyzej 65535 s i reset") {
  RunTracker t;
  for (int i = 0; i < 40; i++) step(t, 50.0f, 5000.0f - i * 10.0f, i * 1800000UL);
  REQUIRE(t.descending());
  REQUIRE(t.displayRunTimeSec() == 65535);
  t.reset();
  REQUIRE(t.displayRunTimeSec() == 0);
  REQUIRE(t.displayMaxKmh() == Approx(0.0f));
}

TEST_CASE("run_tracker: bez fixa czas zjazdu zostaje zamrozony") {
  RunTracker t;
  for (int i = 0; i < 6; i++) step(t, 80.0f, 2000.0f - i * 20.0f, i * 1000UL);
  const uint16_t before = t.displayRunTimeSec();
  REQUIRE_FALSE(t.update(0.0f, 1000.0f, 1000.0f, false, 6000UL));
  REQUIRE(t.displayRunTimeSec() == before);
}
