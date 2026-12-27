#include <catch_amalgamated.hpp>

#include <cstdint>

#include "core/hud_control.h"

TEST_CASE("HudRekaw: przycisk przelacza tylko miedzy statystykami a mapa") {
  REQUIRE(hudToggleScreen(HudScreen::Stats) == HudScreen::Map);
  REQUIRE(hudToggleScreen(HudScreen::Map) == HudScreen::Stats);
}

TEST_CASE("HudRekaw: debounce przycisku — krotkie drgania ignorowane") {
  HudButton button(40);
  REQUIRE_FALSE(button.update(false, 0));
  // Drgania styku krotsze niz 40 ms nie moga wygenerowac zdarzenia.
  REQUIRE_FALSE(button.update(true, 100));
  REQUIRE_FALSE(button.update(false, 110));
  REQUIRE_FALSE(button.update(true, 120));
  REQUIRE_FALSE(button.update(true, 159));
  REQUIRE(button.update(true, 160));    // stabilne 40 ms -> jedno nacisniecie
  REQUIRE_FALSE(button.update(true, 500));  // trzymanie nie powtarza
  REQUIRE_FALSE(button.update(false, 600));
  REQUIRE_FALSE(button.update(true, 700));
  REQUIRE(button.update(true, 740));    // kolejne nacisniecie
}

TEST_CASE("HudRekaw: przycisk trzymany przy starcie nie generuje zdarzenia") {
  HudButton button(40);
  REQUIRE_FALSE(button.update(true, 0));
  REQUIRE_FALSE(button.update(true, 200));
  REQUIRE_FALSE(button.update(false, 300));
  REQUIRE_FALSE(button.update(true, 350));
  REQUIRE(button.update(true, 390));
}

TEST_CASE("HudRekaw: debounce dziala przy przejsciu licznika millis") {
  HudButton button(40);
  REQUIRE_FALSE(button.update(false, 0xFFFFFFFFUL - 20));
  REQUIRE_FALSE(button.update(true, 0xFFFFFFFFUL - 10));
  REQUIRE_FALSE(button.update(true, 10));
  REQUIRE(button.update(true, 31));
}
