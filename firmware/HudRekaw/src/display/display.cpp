#include "display.h"

#include <Fonts/FreeSans9pt7b.h>
#include <Fonts/FreeSansBold12pt7b.h>
#include <Fonts/FreeSansBold18pt7b.h>
#include <Fonts/FreeSansBold24pt7b.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "../config/config.h"
#include "../core/hud_format.h"
#include "../core/map_math.h"
#include "../map/map_data.h"

namespace {

// Bufor kandydatów labeli MUSI być statyczny. ESP8266 ma 4 KB stosu zadania
// loop(); tablica ~220 x 20 B (~4,4 KB) na stosie przepełnia go i resetuje
// urządzenie przy pierwszej ramce `U` (pełny stan HUD). Tak samo trzymał ją odbiornik DisplayTest.
MapLabelBox gLabelCandidates[MAP_MAX_CANDIDATES];

// Ikona wysokości w ekranie statystyk: góra z poszarpaną czapą śnieżną
// (18×16 px). 0 = tło, 1 = kontur (CYAN), 2 = czapa (WHITE).
const uint8_t kAltIcon[16][18] PROGMEM = {
    {0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 0, 0, 0, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 0, 0, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 0, 0, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 2, 2, 0, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 0, 0, 1, 2, 2, 2, 2, 1, 0, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 0, 1, 2, 2, 0, 2, 2, 2, 1, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 0, 1, 2, 0, 0, 0, 2, 2, 1, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 1, 2, 0, 0, 0, 0, 0, 2, 2, 1, 0, 0, 0, 0},
    {0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0},
    {0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0},
    {0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0},
    {0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0},
    {0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0},
    {0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0},
    {1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1},
};

void copyLabelText(char* buffer, uint8_t bufferSize, uint16_t offset, uint8_t length) {
  uint8_t count = length;
  if (count > bufferSize - 1) count = bufferSize - 1;
  for (uint8_t index = 0; index < count; index++) {
    buffer[index] = static_cast<char>(pgm_read_byte(&mapNames[offset + index]));
  }
  buffer[count] = '\0';
}

}  // namespace

bool Display::begin() {
  pinMode(TFT_BL_PIN, OUTPUT);
  digitalWrite(TFT_BL_PIN, LOW);  // podświetlenie aktywne w stanie niskim
  tft_.setSPISpeed(TFT_SPI_HZ);
  tft_.init(TFT_WIDTH, TFT_HEIGHT, SPI_MODE3);
  tft_.setRotation(TFT_ROTATION);
  tft_.invertDisplay(true);
  tft_.fillScreen(COLOR_BG);
  return true;
}

int16_t Display::findNearestDownhillBearing(float riderEast, float riderNorth, bool* found) {
  int32_t best = 0x7FFFFFFF;
  int16_t bearing = 0;
  *found = false;
  for (uint16_t i = 0; i < MAP_WAY_COUNT; i++) {
    MapWay way;
    memcpy_P(&way, &mapWays[i], sizeof(MapWay));
    if (way.kind != 0 || way.pointCount == 0) continue;
    for (uint16_t j = 0; j < way.pointCount; j++) {
      MapPoint point;
      memcpy_P(&point, &mapPoints[way.firstPoint + j], sizeof(MapPoint));
      const int32_t dx = point.east - static_cast<int32_t>(riderEast);
      const int32_t dy = point.north - static_cast<int32_t>(riderNorth);
      const int32_t distance = dx * dx + dy * dy;
      if (distance < best) {
        best = distance;
        bearing = way.bearing;
        *found = true;
      }
    }
  }
  return bearing;
}

// Bresenham z Adafruit_GFX::writeLine, ale przez writePixel() (bez
// startWrite/endWrite). Wołany TYLKO wewnątrz transakcji otwartej w drawMap.
void Display::drawMapLine(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color) {
  const bool steep = abs(y1 - y0) > abs(x1 - x0);
  if (steep) {
    int16_t swap = x0;
    x0 = y0;
    y0 = swap;
    swap = x1;
    x1 = y1;
    y1 = swap;
  }
  if (x0 > x1) {
    int16_t swap = x0;
    x0 = x1;
    x1 = swap;
    swap = y0;
    y0 = y1;
    y1 = swap;
  }
  const int16_t dx = x1 - x0;
  const int16_t dy = abs(y1 - y0);
  int16_t err = dx / 2;
  const int16_t ystep = (y0 < y1) ? 1 : -1;
  for (; x0 <= x1; x0++) {
    if (steep) {
      tft_.writePixel(y0, x0, color);
    } else {
      tft_.writePixel(x0, y0, color);
    }
    err -= dy;
    if (err < 0) {
      y0 += ystep;
      err += dx;
    }
  }
}

void Display::drawMapPolyline(uint16_t firstPoint, uint16_t pointCount, uint16_t color,
                              float riderEast, float riderNorth, float cosBearing, float sinBearing,
                              float fisheyeK, uint16_t fisheyeRadius) {
  if (pointCount < 2) return;
  MapPoint previous;
  memcpy_P(&previous, &mapPoints[firstPoint], sizeof(MapPoint));
  int16_t previousX;
  int16_t previousY;
  mapProjectPoint(previous.east, previous.north, riderEast, riderNorth, cosBearing, sinBearing,
                  fisheyeRadius, fisheyeK, &previousX, &previousY);
  for (uint16_t index = 1; index < pointCount; index++) {
    MapPoint current;
    memcpy_P(&current, &mapPoints[firstPoint + index], sizeof(MapPoint));
    int16_t currentX;
    int16_t currentY;
    mapProjectPoint(current.east, current.north, riderEast, riderNorth, cosBearing, sinBearing,
                    fisheyeRadius, fisheyeK, &currentX, &currentY);
    const bool bothLeft = previousX < -20 && currentX < -20;
    const bool bothRight = previousX > 259 && currentX > 259;
    const bool bothTop = previousY < -20 && currentY < -20;
    const bool bothBottom = previousY > 259 && currentY > 259;
    if (!(bothLeft || bothRight || bothTop || bothBottom)) {
      drawMapLine(previousX, previousY, currentX, currentY, color);
    }
    previousX = currentX;
    previousY = currentY;
  }
}

void Display::drawRoute(const HudRoute& route, float riderEast, float riderNorth, float cosBearing,
                        float sinBearing, float fisheyeK, uint16_t fisheyeRadius) {
  if (!route.valid || route.pointCount < 2) return;
  const float routeOriginLat = static_cast<float>(route.originLatE7) / 1e7f;
  const float routeOriginLon = static_cast<float>(route.originLonE7) / 1e7f;
  const float mapOriginLat = static_cast<float>(MAP_ORIGIN_LAT_E7) / 1e7f;
  const float mapOriginLon = static_cast<float>(MAP_ORIGIN_LON_E7) / 1e7f;
  const float lonScale = 111320.0f * cosf(routeOriginLat * PI / 180.0f);
  const float offsetEast = (routeOriginLon - mapOriginLon) * lonScale;
  const float offsetNorth = (routeOriginLat - mapOriginLat) * MAP_METERS_PER_DEG_LAT;

  tft_.startWrite();
  int16_t previousX = 0;
  int16_t previousY = 0;
  for (uint16_t index = 0; index < route.pointCount; index++) {
    const float mapEast = offsetEast + static_cast<float>(route.east[index]);
    const float mapNorth = offsetNorth + static_cast<float>(route.north[index]);
    int16_t x = 0;
    int16_t y = 0;
    mapProjectPoint(static_cast<int16_t>(mapEast), static_cast<int16_t>(mapNorth), riderEast,
                    riderNorth, cosBearing, sinBearing, fisheyeRadius, fisheyeK, &x, &y);
    if (index > 0) {
      // Gruba linia: pędzel ROUTE_LINE_THICKNESS x ROUTE_LINE_THICKNESS px —
      // przebiegi Bresenhama przesunięte o każdą kombinację offsetów.
      for (int16_t oy = 0; oy < ROUTE_LINE_THICKNESS; oy++) {
        for (int16_t ox = 0; ox < ROUTE_LINE_THICKNESS; ox++) {
          drawMapLine(previousX + ox, previousY + oy, x + ox, y + oy, COLOR_ROUTE);
        }
      }
    }
    previousX = x;
    previousY = y;
    if ((index & 0x3F) == 0) yield();
  }
  tft_.endWrite();
}

void Display::drawRouteSteps(const HudRoute& route, uint8_t segmentIndex, int16_t firstY,
                             int16_t lineStep) {
  if (!route.valid || route.segmentCount == 0) return;
  const int16_t bandHeight = static_cast<int16_t>(HUD_SEGMENTS_SHOWN * lineStep + 2);
  tft_.fillRect(0, firstY - 2, TFT_WIDTH, bandHeight, COLOR_BG);
  tft_.setFont(NULL);
  tft_.setTextSize(1);
  for (uint8_t row = 0; row < HUD_SEGMENTS_SHOWN; row++) {
    const uint16_t index = static_cast<uint16_t>(segmentIndex) + row;
    if (index >= route.segmentCount) break;
    const uint16_t color = row == 0 ? COLOR_ROUTE : COLOR_GRAY;
    tft_.setTextColor(color);
    tft_.setCursor(6, firstY + static_cast<int16_t>(row * lineStep));
    tft_.print(route.steps[index].label);
  }
}

void Display::drawMapLabels(float riderEast, float riderNorth, float cosBearing, float sinBearing,
                            float fisheyeK, uint16_t fisheyeRadius) {
  MapLabelBox* const candidates = gLabelCandidates;
  uint16_t count = 0;

  const auto addCandidate = [&](uint16_t nameOffset, uint8_t nameLength, uint8_t textSize,
                                uint16_t color, uint16_t firstPoint, uint16_t pointCount) {
    if (nameLength == 0 || count >= MAP_MAX_CANDIDATES || pointCount == 0) return;
    MapPoint middle;
    memcpy_P(&middle, &mapPoints[firstPoint + pointCount / 2], sizeof(MapPoint));
    int16_t screenX;
    int16_t screenY;
    mapProjectPoint(middle.east, middle.north, riderEast, riderNorth, cosBearing, sinBearing,
                    fisheyeRadius, fisheyeK, &screenX, &screenY);
    if (screenX < 0 || screenX > 239 || screenY < 0 || screenY > 239) return;

    const int16_t width = static_cast<int16_t>(6 * textSize) * nameLength;
    const int16_t height = static_cast<int16_t>(8 * textSize);
    int16_t left = screenX - width / 2;
    int16_t top = screenY - height / 2;
    if (left < 0) left = 0;
    if (top < 0) top = 0;
    if (left + width > 239) left = 239 - width;
    if (top + height > 239) top = 239 - height;

    const float dx = middle.east - riderEast;
    const float dy = middle.north - riderNorth;
    MapLabelBox& label = candidates[count];
    label.x = left;
    label.y = top;
    label.width = width;
    label.height = height;
    label.nameOffset = nameOffset;
    label.nameLength = nameLength;
    label.textSize = textSize;
    label.color = color;
    label.distanceSq = static_cast<int32_t>(dx * dx + dy * dy);
    count++;
  };

  for (uint16_t i = 0; i < MAP_WAY_COUNT; i++) {
    MapWay way;
    memcpy_P(&way, &mapWays[i], sizeof(MapWay));
    addCandidate(way.nameOffset, way.nameLength, 1, mapWayColor(way.kind, way.difficulty),
                 way.firstPoint, way.pointCount);
  }
  for (uint16_t i = 0; i < MAP_LIFT_COUNT; i++) {
    MapLift lift;
    memcpy_P(&lift, &mapLifts[i], sizeof(MapLift));
    addCandidate(lift.nameOffset, lift.nameLength, 1, COLOR_WHITE, lift.firstPoint, lift.pointCount);
  }

  mapSortLabelsByDistance(candidates, count);

  MapLabelBox placed[MAP_MAX_LABELS];
  for (uint8_t index = 0; index < MAP_MAX_LABELS; index++) placed[index].width = 0;

  uint8_t placedCount = 0;
  for (uint16_t i = 0; i < count && placedCount < MAP_MAX_LABELS; i++) {
    const MapLabelBox& candidate = candidates[i];
    if (mapLabelOverlaps(candidate, placed, placedCount)) continue;
    placed[placedCount++] = candidate;

    char buffer[12];
    copyLabelText(buffer, sizeof(buffer), candidate.nameOffset, candidate.nameLength);
    tft_.setFont(NULL);
    tft_.setTextSize(candidate.textSize);
    tft_.setTextColor(candidate.color);
    tft_.fillRect(candidate.x - 1, candidate.y - 1, candidate.width + 2, candidate.height + 2,
                  COLOR_BG);
    tft_.setCursor(candidate.x, candidate.y);
    tft_.print(buffer);
  }
  tft_.setTextSize(1);
}

void Display::drawRiderDot() {
  tft_.fillCircle(MAP_RIDER_X, MAP_RIDER_Y, 5, COLOR_RIDER);
  tft_.drawCircle(MAP_RIDER_X, MAP_RIDER_Y, 6, COLOR_WHITE);
}

bool Display::drawMap(const HudState& state, const HudRoute& route, bool force) {
  if (!state.hasPosition) {
    if (!force && noPositionDrawn_) return false;
    noPositionDrawn_ = true;
    mapDrawn_ = false;
    tft_.fillScreen(COLOR_BG);
    tft_.setFont(&FreeSansBold12pt7b);
    tft_.setTextColor(COLOR_GRAY);
    const char* text = "NO POSITION";
    int16_t boundX = 0;
    int16_t boundY = 0;
    uint16_t boundW = 0;
    uint16_t boundH = 0;
    tft_.getTextBounds(text, 0, 0, &boundX, &boundY, &boundW, &boundH);
    tft_.setCursor(static_cast<int16_t>((TFT_WIDTH - static_cast<int16_t>(boundW)) / 2 - boundX),
                   static_cast<int16_t>((TFT_HEIGHT - static_cast<int16_t>(boundH)) / 2 - boundY));
    tft_.print(text);
    return true;
  }
  noPositionDrawn_ = false;
  if (metersPerDegLon_ == 0.0f) {
    metersPerDegLon_ =
        111320.0f * cosf((static_cast<float>(MAP_ORIGIN_LAT_E7) / 1e7f) * PI / 180.0f);
  }
  uint8_t zoom = state.zoom;
  if (zoom >= MAP_VIEW_COUNT) zoom = MAP_VIEW_COUNT - 1;
  const float fisheyeK = static_cast<float>(MAP_VIEW_METERS[zoom]);
  const uint16_t fisheyeRadius = state.fisheye;

  const float riderEast = (static_cast<float>(state.lonE7) / 1e7f -
                           static_cast<float>(MAP_ORIGIN_LON_E7) / 1e7f) *
                          metersPerDegLon_;
  const float riderNorth = (static_cast<float>(state.latE7) / 1e7f -
                            static_cast<float>(MAP_ORIGIN_LAT_E7) / 1e7f) *
                           MAP_METERS_PER_DEG_LAT;

  bool found = false;
  const int16_t nearest = findNearestDownhillBearing(riderEast, riderNorth, &found);
  const int16_t bearing = found ? nearest : mapBearing_;

  // Martwa strefa: pomiń przerysowanie, gdy pozycja i kurs nie ruszyły się
  // wystarczająco, a zoom/fisheye/trasa się nie zmieniły.
  if (!force && mapDrawn_ && zoom == mapDrawnZoom_ && fisheyeRadius == mapDrawnFisheye_ &&
      route.crc == mapDrawnRouteCrc_ &&
      !mapShouldRedraw(mapDrawnEast_, mapDrawnNorth_, mapDrawnBearing_, riderEast, riderNorth,
                       bearing, MAP_REDRAW_MOVE_M, MAP_REDRAW_BEARING_DEG)) {
    return false;
  }

  mapBearing_ = bearing;
  mapDrawn_ = true;
  mapDrawnEast_ = riderEast;
  mapDrawnNorth_ = riderNorth;
  mapDrawnBearing_ = bearing;
  mapDrawnZoom_ = zoom;
  mapDrawnFisheye_ = fisheyeRadius;
  mapDrawnRouteCrc_ = route.crc;

  const float cosBearing = cosf(static_cast<float>(bearing) * PI / 180.0f);
  const float sinBearing = sinf(static_cast<float>(bearing) * PI / 180.0f);

  tft_.fillScreen(COLOR_BG);

  // Jedna transakcja SPI na wszystkie polilinie (drawMapLine przez writePixel).
  // fillScreen/labele/kropka zostają poza nią — wołają własne startWrite/endWrite.
  tft_.startWrite();
  for (uint16_t i = 0; i < MAP_WAY_COUNT; i++) {
    MapWay way;
    memcpy_P(&way, &mapWays[i], sizeof(MapWay));
    drawMapPolyline(way.firstPoint, way.pointCount, mapWayColor(way.kind, way.difficulty), riderEast,
                    riderNorth, cosBearing, sinBearing, fisheyeK, fisheyeRadius);
    if ((i & 0x1F) == 0) yield();  // watchdog: bez yield() z writeLine
  }
  for (uint16_t i = 0; i < MAP_LIFT_COUNT; i++) {
    MapLift lift;
    memcpy_P(&lift, &mapLifts[i], sizeof(MapLift));
    drawMapPolyline(lift.firstPoint, lift.pointCount, COLOR_LIFT, riderEast, riderNorth, cosBearing,
                    sinBearing, fisheyeK, fisheyeRadius);
  }
  tft_.endWrite();

  drawMapLabels(riderEast, riderNorth, cosBearing, sinBearing, fisheyeK, fisheyeRadius);
  drawRoute(route, riderEast, riderNorth, cosBearing, sinBearing, fisheyeK, fisheyeRadius);
  drawRiderDot();
  if (route.valid && route.pointCount > 0 && state.segmentIndex != HUD_SEGMENT_NONE) {
    drawRouteSteps(route, state.segmentIndex, 204, 12);
  }
  return true;
}

void Display::drawAltIcon() {
  tft_.startWrite();
  for (int16_t y = 0; y < 16; y++) {
    for (int16_t x = 0; x < 18; x++) {
      const uint8_t pixel = pgm_read_byte(&kAltIcon[y][x]);
      if (pixel == 1) {
        tft_.writePixel(4 + x, 2 + y, COLOR_CYAN);
      } else if (pixel == 2) {
        tft_.writePixel(4 + x, 2 + y, COLOR_WHITE);
      }
    }
  }
  tft_.endWrite();
}

void Display::drawClassicCentered(const char* text, int16_t centerX, int16_t baseline,
                                  uint16_t color) {
  const int16_t len = static_cast<int16_t>(strlen(text));
  if (len <= 0) return;
  tft_.setFont(NULL);
  tft_.setTextSize(1);
  tft_.setTextColor(color);
  tft_.setCursor(static_cast<int16_t>(centerX - (3 * len - 1)),
                 static_cast<int16_t>(baseline - 6));
  tft_.print(text);
}

void Display::drawFontLeft(const GFXfont* font, const char* text, int16_t left, int16_t baseline,
                           uint16_t color, uint8_t size) {
  tft_.setFont(font);
  tft_.setTextSize(size);
  int16_t x1 = 0, y1 = 0;
  uint16_t w = 0, h = 0;
  tft_.getTextBounds(text, 0, 0, &x1, &y1, &w, &h);
  tft_.setTextColor(color);
  tft_.setCursor(static_cast<int16_t>(left - x1), baseline);
  tft_.print(text);
}

void Display::drawFontRight(const GFXfont* font, const char* text, int16_t right, int16_t baseline,
                            uint16_t color, uint8_t size) {
  tft_.setFont(font);
  tft_.setTextSize(size);
  int16_t x1 = 0, y1 = 0;
  uint16_t w = 0, h = 0;
  tft_.getTextBounds(text, 0, 0, &x1, &y1, &w, &h);
  tft_.setTextColor(color);
  const int16_t inkRight = static_cast<int16_t>(x1 + static_cast<int16_t>(w) - 1);
  tft_.setCursor(static_cast<int16_t>(right - inkRight), baseline);
  tft_.print(text);
}

void Display::drawFontCentered(const GFXfont* font, const char* text, int16_t centerX,
                               int16_t baseline, uint16_t color, uint8_t size) {
  tft_.setFont(font);
  tft_.setTextSize(size);
  int16_t x1 = 0, y1 = 0;
  uint16_t w = 0, h = 0;
  tft_.getTextBounds(text, 0, 0, &x1, &y1, &w, &h);
  tft_.setTextColor(color);
  const int16_t centerOffset = static_cast<int16_t>(x1 + static_cast<int16_t>((w - 1) / 2));
  tft_.setCursor(static_cast<int16_t>(centerX - centerOffset), baseline);
  tft_.print(text);
}

void Display::drawStatsTop(const HudState& state, bool fresh) {
  tft_.fillRect(0, 0, TFT_WIDTH, 22, COLOR_BG);
  if (!fresh) {
    drawFontCentered(&FreeSans9pt7b, "BRAK SZUSOWNIKA", 120, 18, COLOR_ORANGE);
    return;
  }
  drawAltIcon();
  if (!state.hasPosition) {
    drawFontLeft(&FreeSans9pt7b, "BRAK GPS", 26, 18, COLOR_ORANGE);
  } else {
    char alt[8];
    snprintf(alt, sizeof(alt), "%u", static_cast<unsigned>(state.altitudeM));
    drawFontLeft(&FreeSansBold12pt7b, alt, 26, 18, COLOR_WHITE);
  }
  char clock[8];
  hudFormatClock(state.clockMinutes, clock, sizeof(clock));
  drawFontRight(&FreeSansBold12pt7b, clock, 236, 18, COLOR_WHITE);
}

void Display::drawStatsSpeed(uint16_t speed, uint16_t color) {
  char buf[8];
  snprintf(buf, sizeof(buf), "%u", static_cast<unsigned>(speed));
  tft_.fillRect(0, 22, TFT_WIDTH, 109, COLOR_BG);
  drawFontCentered(&FreeSansBold24pt7b, buf, 120, 124, color, 3);
}

void Display::drawStatsValue(const char* value, const char* unit, int16_t centerX,
                             int16_t baseline, uint16_t valueColor, uint16_t unitColor) {
  tft_.setFont(&FreeSansBold18pt7b);
  tft_.setTextSize(1);
  int16_t vx = 0, vy = 0;
  uint16_t vw = 0, vh = 0;
  tft_.getTextBounds(value, 0, 0, &vx, &vy, &vw, &vh);
  const int16_t numW = static_cast<int16_t>(vw);
  const int16_t unitLen = unit != nullptr ? static_cast<int16_t>(strlen(unit)) : 0;
  const int16_t unitW = unitLen > 0 ? static_cast<int16_t>(unitLen * 6 - 1) : 0;
  const int16_t gap = unitW > 0 ? 4 : 0;
  const int16_t total = static_cast<int16_t>(numW + gap + unitW);
  const int16_t left = static_cast<int16_t>(centerX - (total - 1) / 2);

  tft_.setTextColor(valueColor);
  tft_.setCursor(static_cast<int16_t>(left - vx), baseline);
  tft_.print(value);

  if (unitW > 0) {
    tft_.setFont(NULL);
    tft_.setTextSize(1);
    tft_.setTextColor(unitColor);
    tft_.setCursor(static_cast<int16_t>(left + numW + gap),
                   static_cast<int16_t>(baseline - 6));
    tft_.print(unit);
  }
}

void Display::drawStatsLayout() {
  tft_.fillScreen(COLOR_BG);
  tft_.drawFastVLine(120, 132, TFT_HEIGHT - 132, COLOR_GRAY);
  drawClassicCentered("MAX ZJAZDU", 61, 146, COLOR_VIOLET_BRIGHT);
  drawClassicCentered("CZAS ZJAZDU", 61, 200, COLOR_ORANGE);
  drawClassicCentered("MAX DNIA", 181, 146, COLOR_RED);
  drawClassicCentered("DYSTANS", 181, 200, COLOR_YELLOW);
  layoutDrawn_ = true;
}

void Display::updateStats(const HudState& state, bool fresh) {
  if (!layoutDrawn_) {
    drawStatsLayout();
    lastSpeed_ = lastMaxRun_ = lastMaxDay_ = lastTotal_ = -1;
    lastRunTime_ = lastAltitude_ = lastClock_ = -1;
    lastFresh_ = !fresh;
    lastHasPosition_ = !state.hasPosition;
  }

  const bool freshChanged = fresh != lastFresh_;
  const uint16_t valueColor = fresh ? COLOR_WHITE : COLOR_GRAY;

  if (freshChanged || state.hasPosition != lastHasPosition_ ||
      (fresh && (static_cast<int32_t>(state.altitudeM) != lastAltitude_ ||
                 static_cast<int32_t>(state.clockMinutes) != lastClock_))) {
    drawStatsTop(state, fresh);
    lastFresh_ = fresh;
    lastHasPosition_ = state.hasPosition;
    lastAltitude_ = state.altitudeM;
    lastClock_ = state.clockMinutes;
  }

  if (freshChanged || static_cast<int32_t>(state.speed) != lastSpeed_) {
    lastSpeed_ = state.speed;
    drawStatsSpeed(state.speed, valueColor);
  }

  if (freshChanged || static_cast<int32_t>(state.maxRun) != lastMaxRun_) {
    lastMaxRun_ = state.maxRun;
    char buf[8];
    snprintf(buf, sizeof(buf), "%u", static_cast<unsigned>(state.maxRun));
    tft_.fillRect(0, 148, 120, 32, COLOR_BG);
    drawStatsValue(buf, "km/h", 61, 176, valueColor, COLOR_GRAY);
  }

  if (freshChanged || static_cast<int32_t>(state.maxDay) != lastMaxDay_) {
    lastMaxDay_ = state.maxDay;
    char buf[8];
    snprintf(buf, sizeof(buf), "%u", static_cast<unsigned>(state.maxDay));
    tft_.fillRect(121, 148, 119, 32, COLOR_BG);
    drawStatsValue(buf, "km/h", 181, 176, valueColor, COLOR_GRAY);
  }

  if (freshChanged || static_cast<int32_t>(state.runTimeSec) != lastRunTime_) {
    lastRunTime_ = state.runTimeSec;
    char buf[8];
    hudFormatRunTime(state.runTimeSec, buf, sizeof(buf));
    tft_.fillRect(0, 202, 120, 34, COLOR_BG);
    drawStatsValue(buf, "", 61, 230, valueColor, COLOR_GRAY);
  }

  if (freshChanged || static_cast<int32_t>(state.totalTenthsKm) != lastTotal_) {
    lastTotal_ = state.totalTenthsKm;
    char buf[10];
    hudFormatTenthsKm(state.totalTenthsKm, buf, sizeof(buf));
    tft_.fillRect(121, 202, 119, 34, COLOR_BG);
    drawStatsValue(buf, "km", 181, 230, valueColor, COLOR_GRAY);
  }
}
