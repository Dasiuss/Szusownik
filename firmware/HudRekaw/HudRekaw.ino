// HudRekaw v1 — ESP8266 (NodeMCU) + ST7789 240x240. Odbiornik ESP-NOW od
// Szusownika: trzyma pełny stan `'U'` (telemetria + pozycja) i lokalnie
// tact-switchem wybiera ekran: statystyki albo mapa. Szczegóły: docs/hud-rekaw.md.
#include <Arduino.h>

#include "src/config/config.h"
#include "src/core/hud_control.h"
#include "src/display/display.h"
#include "src/link/link.h"
#include "src/web/web.h"

static Display display;
static Link link;
static Web web;

static HudScreen screen = HudScreen::Stats;
static HudScreen lastScreen = HudScreen::Stats;
static HudButton screenButton(BUTTON_DEBOUNCE_MS);
static bool lastFresh = false;

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.printf("\nHudRekaw %s\n", HUDREKAW_VERSION);

  pinMode(BUTTON_PIN, INPUT_PULLUP);
  display.begin();
  link.begin();
  web.begin(&link);
  // Pierwszy pełny rysunek statystyk od razu po starcie (zera, brak łącza),
  // zanim nadejdzie pierwszy pakiet `'U'` (pełny stan HUD).
  display.updateStats(link.state(), link.route(), false);
}

void loop() {
  web.poll();
  link.poll();

  if (screenButton.update(digitalRead(BUTTON_PIN) == LOW, millis())) {
    screen = hudToggleScreen(screen);
  }

  const bool fresh = link.linkFresh();
  const bool stateDirty = link.takeStateDirty();
  const bool routeDirty = link.takeRouteDirty();
  if (routeDirty) display.invalidateStats();

  const bool screenChanged = screen != lastScreen;
  if (screen == HudScreen::Map) {
    if (screenChanged || stateDirty || routeDirty) {
      // Wejście w mapę lub zmiana trasy wymusza rysunek; inaczej decyduje martwa strefa.
      display.drawMap(link.state(), link.route(), screenChanged || routeDirty);
    }
  } else {
    if (screenChanged) display.invalidateStats();
    if (stateDirty || screenChanged || fresh != lastFresh || routeDirty) {
      display.updateStats(link.state(), link.route(), fresh);
    }
  }

  lastScreen = screen;
  lastFresh = fresh;
  delay(1);
}
