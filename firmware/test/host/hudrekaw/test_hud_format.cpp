#include <catch_amalgamated.hpp>

#include <string>

#include "config/hud_protocol.h"
#include "core/hud_format.h"

TEST_CASE("HudRekaw TOT: km z jednym miejscem po przecinku") {
  char buffer[10];
  REQUIRE(hudFormatTenthsKm(1234, buffer, sizeof(buffer)) == 5);
  REQUIRE(std::string(buffer) == "123.4");

  REQUIRE(hudFormatTenthsKm(0, buffer, sizeof(buffer)) == 3);
  REQUIRE(std::string(buffer) == "0.0");

  REQUIRE(hudFormatTenthsKm(5, buffer, sizeof(buffer)) == 3);
  REQUIRE(std::string(buffer) == "0.5");

  REQUIRE(hudFormatTenthsKm(65535, buffer, sizeof(buffer)) == 6);
  REQUIRE(std::string(buffer) == "6553.5");
}

TEST_CASE("HudRekaw: godzina z minut od polnocy") {
  char buffer[10];
  REQUIRE(hudFormatClock(14 * 60 + 23, buffer, sizeof(buffer)) == 5);
  REQUIRE(std::string(buffer) == "14:23");
  REQUIRE(hudFormatClock(0, buffer, sizeof(buffer)) == 5);
  REQUIRE(std::string(buffer) == "00:00");
  REQUIRE(hudFormatClock(23 * 60 + 59, buffer, sizeof(buffer)) == 5);
  REQUIRE(std::string(buffer) == "23:59");
  REQUIRE(hudFormatClock(HUD_CLOCK_UNKNOWN, buffer, sizeof(buffer)) == 5);
  REQUIRE(std::string(buffer) == "--:--");
  REQUIRE(hudFormatClock(1440, buffer, sizeof(buffer)) == 5);
  REQUIRE(std::string(buffer) == "--:--");
}

TEST_CASE("HudRekaw: czas zjazdu mm:ss z clampem 99:59") {
  char buffer[10];
  REQUIRE(hudFormatRunTime(0, buffer, sizeof(buffer)) == 5);
  REQUIRE(std::string(buffer) == "00:00");
  REQUIRE(hudFormatRunTime(84, buffer, sizeof(buffer)) == 5);
  REQUIRE(std::string(buffer) == "01:24");
  REQUIRE(hudFormatRunTime(3599, buffer, sizeof(buffer)) == 5);
  REQUIRE(std::string(buffer) == "59:59");
  REQUIRE(hudFormatRunTime(65535, buffer, sizeof(buffer)) == 5);
  REQUIRE(std::string(buffer) == "99:59");
}
