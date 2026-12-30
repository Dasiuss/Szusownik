#include <catch_amalgamated.hpp>

#include "core/sd_health.h"

using namespace core;

TEST_CASE("sd_health: brak karty przy starcie jest awaria i nie probuje otwierac") {
  SdHealth health;
  health.mounted(false);
  REQUIRE(health.fault());
  REQUIRE_FALSE(health.canOpen(100000, 5000));
}

TEST_CASE("sd_health: sprawna karta przed pierwszym fixem nie zglasza awarii") {
  SdHealth health;
  health.mounted(true);
  REQUIRE_FALSE(health.fault());
  REQUIRE(health.canOpen(0, 5000));
}

TEST_CASE("sd_health: nieudane otwarcie zglasza awarie i ponawia co 5 s") {
  SdHealth health;
  health.mounted(true);
  health.openAttempt(false, 1000);
  REQUIRE(health.fault());
  REQUIRE_FALSE(health.canOpen(5999, 5000));
  REQUIRE(health.canOpen(6000, 5000));
}

TEST_CASE("sd_health: samo otwarcie nie kasuje awarii, robi to potwierdzony zapis") {
  SdHealth health;
  health.mounted(true);
  health.openAttempt(true, 1000);
  health.writeFailed();
  REQUIRE(health.fault());
  health.openAttempt(true, 7000);
  REQUIRE(health.fault());
  health.verified(true);
  REQUIRE_FALSE(health.fault());
}

TEST_CASE("sd_health: zapis, ktory nie dotarl na karte, jest awaria") {
  SdHealth health;
  health.mounted(true);
  health.openAttempt(true, 1000);
  health.verified(false);
  REQUIRE(health.fault());
}

TEST_CASE("sd_health: odstep prob dziala po przepelnieniu millis") {
  SdHealth health;
  health.mounted(true);
  const unsigned long nearWrap = static_cast<unsigned long>(-1000);
  health.openAttempt(false, nearWrap);
  REQUIRE_FALSE(health.canOpen(nearWrap + 4999, 5000));
  REQUIRE(health.canOpen(nearWrap + 5000, 5000));
}
