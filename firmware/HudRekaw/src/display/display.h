#pragma once
#include <Adafruit_GFX.h>
#include <Adafruit_ST7789.h>
#include <Arduino.h>

#include "../config/config.h"
#include "../core/hud_packet.h"
#include "../core/route.h"

// ST7789 240x240: statystyki (prędkość + zjazd/dzień) albo mapa z pozycją.
// Rysowanie statystyk jest przyrostowe (stały layout + dynamiczne pola);
// mapa przerysowuje całość, ale tylko po przekroczeniu martwej strefy
// (ruch/kurs/zoom/fisheye albo force). Zwraca true gdy faktycznie przerysowała.
//
// Ekran statystyk (zatwierdzony układ v3/K1):
//  - góra: ikona góry + wysokość (lewy górny róg), zegar (prawy górny róg),
//  - środek: prędkość 105 px (FreeSansBold24 3×),
//  - dół: pionowa podziałka na x=120, dwie kolumny z etykietami 5×7:
//    lewa MAX ZJAZDU / CZAS ZJAZDU, prawa MAX DNIA / DYSTANS.
// Gdy łącze z Szusownikiem nie jest świeże — na górze "BRAK SZUSOWNIKA"
// (pomarańczowy) i szare wartości; świeże łącze bez GPS — "BRAK GPS" przy
// ikonie (zamiast wysokości).
//
// Gdy w stanie `'U'` nie ma jeszcze pozycji (`hasPosition == false`), mapa
// pokazuje czytelny stan "NO POSITION" zamiast poprzedniego ekranu.
//
// Gdy Szusownik przekazał trasę, mapa rysuje ją wyróżnioną (gruba jasnofioletowa
// linia), a na dole pojawiają się bieżący i następne odcinki trasy. Ekran
// statystyk nie zależy od trasy (zawsze pełny układ statów).
class Display {
 public:
  bool begin();
  void drawStatsLayout();
  void invalidateStats() { layoutDrawn_ = false; }
  void updateStats(const HudState& state, bool fresh);
  bool drawMap(const HudState& state, const HudRoute& route, bool force);
  Adafruit_ST7789& tft() { return tft_; }

 private:
  Adafruit_ST7789 tft_{TFT_CS_PIN, TFT_DC_PIN, TFT_RST_PIN};

  // Stan renderowania statystyk (przyrostowo).
  bool layoutDrawn_ = false;
  int32_t lastSpeed_ = -1;
  int32_t lastMaxRun_ = -1;
  int32_t lastMaxDay_ = -1;
  int32_t lastTotal_ = -1;
  int32_t lastRunTime_ = -1;
  int32_t lastAltitude_ = -1;
  int32_t lastClock_ = -1;
  bool lastFresh_ = false;
  bool lastHasPosition_ = false;

  // Stan mapy.
  int16_t mapBearing_ = 0;
  float metersPerDegLon_ = 0.0f;
  // Ostatnio narysowany widok — podstawa martwej strefy przerysowania.
  bool mapDrawn_ = false;
  float mapDrawnEast_ = 0.0f;
  float mapDrawnNorth_ = 0.0f;
  int16_t mapDrawnBearing_ = 0;
  uint8_t mapDrawnZoom_ = 0;
  uint16_t mapDrawnFisheye_ = 0;
  uint32_t mapDrawnRouteCrc_ = 0;
  bool noPositionDrawn_ = false;

  int16_t findNearestDownhillBearing(float riderEast, float riderNorth, bool* found);
  // Odcinek niskopoziomowy (writePixel) — tylko wewnątrz jednej transakcji SPI.
  void drawMapLine(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color);
  void drawMapPolyline(uint16_t firstPoint, uint16_t pointCount, uint16_t color, float riderEast,
                       float riderNorth, float cosBearing, float sinBearing, float fisheyeK,
                       uint16_t fisheyeRadius);
  void drawRoute(const HudRoute& route, float riderEast, float riderNorth, float cosBearing,
                 float sinBearing, float fisheyeK, uint16_t fisheyeRadius);
  void drawMapLabels(float riderEast, float riderNorth, float cosBearing, float sinBearing,
                     float fisheyeK, uint16_t fisheyeRadius);
  void drawRouteSteps(const HudRoute& route, uint8_t segmentIndex, int16_t firstY,
                      int16_t lineStep);
  void drawRiderDot();

  // Ekran statystyk — pomocniki rysowania.
  void drawAltIcon();
  void drawStatsTop(const HudState& state, bool fresh);
  void drawStatsSpeed(uint16_t speed, uint16_t color);
  void drawStatsValue(const char* value, const char* unit, int16_t centerX, int16_t baseline,
                      uint16_t valueColor, uint16_t unitColor);
  void drawClassicCentered(const char* text, int16_t centerX, int16_t baseline, uint16_t color);
  void drawFontLeft(const GFXfont* font, const char* text, int16_t left, int16_t baseline,
                    uint16_t color, uint8_t size = 1);
  void drawFontRight(const GFXfont* font, const char* text, int16_t right, int16_t baseline,
                     uint16_t color, uint8_t size = 1);
  void drawFontCentered(const GFXfont* font, const char* text, int16_t centerX, int16_t baseline,
                        uint16_t color, uint8_t size = 1);
};
