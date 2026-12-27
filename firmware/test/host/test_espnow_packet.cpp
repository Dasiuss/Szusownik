#include <catch_amalgamated.hpp>

#include <cmath>
#include <cstdint>

#include "core/espnow_packet.h"

namespace {

bool bytesEqual(const uint8_t* data, size_t len, const uint8_t* expected) {
  for (size_t i = 0; i < len; i++) {
    if (data[i] != expected[i]) return false;
  }
  return true;
}

}  // namespace

TEST_CASE("HUD U: golden bajty (pelny stan: telemetria + pozycja)") {
  HudState s;
  s.speedKmh = 42;
  s.maxRunKmh = 91;
  s.maxDayKmh = 88;
  s.totalTenthsKm = 1234;  // 123,4 km
  s.runTimeSec = 84;       // 01:24
  s.clockMinutes = 14 * 60 + 23;  // 14:23
  s.altitudeM = 2013;
  s.hasPosition = true;
  s.segmentIndex = 3;
  s.zoom = 1;
  s.latE7 = 100000000;   // 0x05F5E100
  s.lonE7 = -200000000;  // 0xF4143E00
  s.fisheye = 220;

  uint8_t out[HUD_PKT_STATE_SIZE + 4] = {0};
  const size_t len = encodeHudState(out, sizeof(out), 7, s);
  const uint8_t expected[HUD_PKT_STATE_SIZE] = {
      0x55,              // 'U'
      0x07,              // seq
      0x2A, 0x00,        // speed 42
      0x5B, 0x00,        // max zjazdu 91
      0x58, 0x00,        // max dnia 88
      0xD2, 0x04,        // total 1234
      0x54, 0x00,        // runTimeSec 84 (01:24)
      0x5F, 0x03,        // clockMinutes 863 (14:23)
      0xDD, 0x07,        // altitudeM 2013
      0x01,              // flags: hasPosition
      0x03,              // segmentIndex
      0x01,              // zoom
      0x00, 0xE1, 0xF5, 0x05,  // lat 100000000
      0x00, 0x3E, 0x14, 0xF4,  // lon -200000000
      0xDC, 0x00,        // fisheye 220
  };
  REQUIRE(len == HUD_PKT_STATE_SIZE);
  REQUIRE(HUD_PKT_STATE_SIZE == 29);
  REQUIRE(bytesEqual(out, len, expected));
}

TEST_CASE("HUD U: flagi i domyslne clockMinutes") {
  HudState s;
  s.hasPosition = false;
  REQUIRE(s.clockMinutes == HUD_CLOCK_UNKNOWN);
  uint8_t out[HUD_PKT_STATE_SIZE] = {0};
  REQUIRE(encodeHudState(out, sizeof(out), 0, s) == HUD_PKT_STATE_SIZE);
  REQUIRE(out[16] == 0x00);
  REQUIRE(out[17] == HUD_SEGMENT_NONE);
  REQUIRE(out[12] == 0xFF);
  REQUIRE(out[13] == 0xFF);

  s.hasPosition = true;
  REQUIRE(encodeHudState(out, sizeof(out), 0, s) == HUD_PKT_STATE_SIZE);
  REQUIRE(out[16] == 0x01);
}

TEST_CASE("HUD U: budowa stanu przed pierwszym fixem") {
  HudFixState fix;
  REQUIRE_FALSE(fix.haveFix);
  REQUIRE_FALSE(hudUpdateFix(fix, false, 100, 200));
  const HudState s = hudBuildState(fix, -3.0f, 91, 88, 12.34f, 84, 14 * 60 + 23, 2013.4f, 2);
  REQUIRE_FALSE(s.hasPosition);
  REQUIRE(s.speedKmh == 0);
  REQUIRE(s.maxRunKmh == 91);
  REQUIRE(s.maxDayKmh == 88);
  REQUIRE(s.runTimeSec == 84);
  REQUIRE(s.clockMinutes == 14 * 60 + 23);
  REQUIRE(s.altitudeM == 2013);
  REQUIRE(s.totalTenthsKm == 123);
  REQUIRE(s.segmentIndex == 2);
  REQUIRE(s.zoom == HUD_LOCATION_ZOOM);
  REQUIRE(s.fisheye == HUD_FISHEYE);
}

TEST_CASE("HUD U: clamp wysokosci i unknown czasu") {
  HudFixState fix;
  const HudState low = hudBuildState(fix, 0, 0, 0, 0, 0, HUD_CLOCK_UNKNOWN, -5.0f, 0);
  REQUIRE(low.altitudeM == 0);
  const HudState high = hudBuildState(fix, 0, 0, 0, 0, 0, HUD_CLOCK_UNKNOWN, 70000.0f, 0);
  REQUIRE(high.altitudeM == 65535);
  const HudState nanAlt = hudBuildState(fix, 0, 0, 0, 0, 0, HUD_CLOCK_UNKNOWN, NAN, 0);
  REQUIRE(nanAlt.altitudeM == 0);
  const HudState badClock = hudBuildState(fix, 0, 0, 0, 0, 0, 5000, 0, 0);
  REQUIRE(badClock.clockMinutes == HUD_CLOCK_UNKNOWN);
}

TEST_CASE("HUD U: pierwszy fix wymusza okno i zostaje sticky po utracie fixa") {
  HudFixState fix;
  REQUIRE(hudUpdateFix(fix, true, 100000000, -200000000));
  REQUIRE(fix.haveFix);
  REQUIRE_FALSE(hudUpdateFix(fix, true, 100000001, -200000001));
  REQUIRE(fix.latE7 == 100000001);
  REQUIRE(fix.lonE7 == -200000001);
  REQUIRE_FALSE(hudUpdateFix(fix, false, 0, 0));
  REQUIRE(fix.haveFix);
  REQUIRE(fix.latE7 == 100000001);
  REQUIRE(fix.lonE7 == -200000001);

  const HudState s = hudBuildState(fix, 42.6f, 90, 80, 1.0f, 12, HUD_CLOCK_UNKNOWN, 1234.5f,
                                   HUD_SEGMENT_NONE);
  REQUIRE(s.hasPosition);
  REQUIRE(s.speedKmh == 43);
  REQUIRE(s.maxRunKmh == 90);
  REQUIRE(s.maxDayKmh == 80);
  REQUIRE(s.runTimeSec == 12);
  REQUIRE(s.altitudeM == 1235);
  REQUIRE(s.latE7 == 100000001);
  REQUIRE(s.lonE7 == -200000001);
  REQUIRE(s.totalTenthsKm == 10);
}

TEST_CASE("HUD: za maly bufor zwraca 0 bez zapisu") {
  HudState s;
  uint8_t out[4] = {0xAA, 0xAA, 0xAA, 0xAA};
  REQUIRE(encodeHudState(out, sizeof(out), 1, s) == 0);
  REQUIRE(encodeHudState(nullptr, HUD_PKT_STATE_SIZE, 1, s) == 0);
  REQUIRE(out[0] == 0xAA);
}

TEST_CASE("HUD: TOT (0,1 km) z obcieciem") {
  REQUIRE(hudTenthsKm(0.0f) == 0);
  REQUIRE(hudTenthsKm(-5.0f) == 0);
  REQUIRE(hudTenthsKm(12.34f) == 123);
  REQUIRE(hudTenthsKm(12.36f) == 124);
  REQUIRE(hudTenthsKm(123.4f) == 1234);
  REQUIRE(hudTenthsKm(100000.0f) == 65535);
}

TEST_CASE("HUD: okres okna nadawania") {
  // Bez potwierdzonego lacza nadajemy rzadko (backoff).
  REQUIRE(hudWindowPeriodMs(false) == HUD_SEND_BACKOFF_MS);
  // Z potwierdzonym laczem stalY rytm pelnego stanu.
  REQUIRE(hudWindowPeriodMs(true) == HUD_SEND_STATE_MS);
  REQUIRE(HUD_SEND_STATE_MS == 1000);
}

TEST_CASE("HUD: prosba o parowanie (kodowanie)") {
  uint8_t out[4] = {0};
  REQUIRE(encodeHudPairRequest(out, sizeof(out), 9) == HUD_PKT_PAIR_REQ_SIZE);
  REQUIRE(out[0] == static_cast<uint8_t>(HUD_PKT_PAIR_REQ));
  REQUIRE(out[1] == 9);
  REQUIRE(encodeHudPairRequest(out, 1, 9) == 0);
}

TEST_CASE("HUD: odpowiedz na parowanie (dekodowanie)") {
  const uint8_t packet[2] = {'Q', 5};
  HudPairResponse resp;
  REQUIRE(decodeHudPairResponse(packet, sizeof(packet), resp) == HUD_PKT_PAIR_RESP_SIZE);
  REQUIRE(resp.seq == 5);
  REQUIRE(decodeHudPairResponse(packet, 1, resp) == 0);
  const uint8_t wrong[2] = {'P', 5};
  REQUIRE(decodeHudPairResponse(wrong, sizeof(wrong), resp) == 0);
}

TEST_CASE("HUD: potwierdzenie trasy (dekodowanie)") {
  const uint8_t packet[8] = {'K', 4, 0x44, 0x33, 0x22, 0x11, 0x01, 0};
  HudRouteConfirm confirm;
  REQUIRE(decodeHudRouteConfirm(packet, sizeof(packet), confirm) == HUD_PKT_ROUTE_CONFIRM_SIZE);
  REQUIRE(confirm.seq == 4);
  REQUIRE(confirm.crc == 0x11223344u);
  REQUIRE(confirm.hasRoute == true);
  REQUIRE(decodeHudRouteConfirm(packet, 4, confirm) == 0);

  const uint8_t wrong[8] = {'X', 0, 0, 0, 0, 0, 0, 0};
  REQUIRE(decodeHudRouteConfirm(wrong, sizeof(wrong), confirm) == 0);
}

TEST_CASE("HUD: liczba chunkow i dlugosc chunku (ochrona przed podmiana trasy)") {
  // Pusty blob nie ma chunkow.
  REQUIRE(hudRouteChunkCount(0) == 0);
  REQUIRE(hudRouteChunkLen(0, 0) == 0);
  // Dokladne wielokrotnosci i reszta.
  REQUIRE(hudRouteChunkCount(200) == 1);
  REQUIRE(hudRouteChunkCount(201) == 2);
  REQUIRE(hudRouteChunkCount(2500) == 13);  // ROUTE_MAX_BLOB
  REQUIRE(hudRouteChunkLen(2500, 0) == 200);
  REQUIRE(hudRouteChunkLen(2500, 12) == 100);
  REQUIRE(hudRouteChunkLen(201, 1) == 1);
  // Krotka trasa po dlugiej: chunki poza zakresem sa puste (brak zawiniecia).
  REQUIRE(hudRouteChunkLen(20, 1) == 0);
  REQUIRE(hudRouteChunkLen(200, 1) == 0);
  REQUIRE(hudRouteChunkLen(20, 255) == 0);
}

TEST_CASE("HUD: potwierdzenie trasy tylko od sparowanego Huda") {
  const uint8_t peer[6] = {0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF};
  const uint8_t same[6] = {0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF};
  const uint8_t other[6] = {0x11, 0x22, 0x33, 0x44, 0x55, 0x66};
  REQUIRE(hudConfirmFromPeer(same, peer, true));
  REQUIRE_FALSE(hudConfirmFromPeer(other, peer, true));
  // Bez sparowanego MAC-a nie ma czego potwierdzac.
  REQUIRE_FALSE(hudConfirmFromPeer(same, peer, false));
  REQUIRE_FALSE(hudConfirmFromPeer(nullptr, peer, true));
}

TEST_CASE("HUD: chunk trasy (kodowanie)") {
  const uint8_t payload[3] = {0x11, 0x22, 0x33};
  uint8_t out[HUD_PKT_ROUTE_SIZE] = {0};
  const size_t len = encodeHudRouteChunk(out, sizeof(out), 8, 0, 2, 2500, 0x11223344u, payload,
                                         sizeof(payload));
  REQUIRE(len == HUD_PKT_ROUTE_HEADER_SIZE + 3);
  REQUIRE(out[0] == static_cast<uint8_t>(HUD_PKT_ROUTE));
  REQUIRE(out[1] == 8);
  REQUIRE(out[2] == 0);
  REQUIRE(out[3] == 2);
  REQUIRE(out[4] == static_cast<uint8_t>(2500 & 0xFF));
  REQUIRE(out[5] == static_cast<uint8_t>((2500 >> 8) & 0xFF));
  REQUIRE(out[6] == 0x44);
  REQUIRE(out[10] == 0x11);
  REQUIRE(out[12] == 0x33);
  // Za mały bufor.
  REQUIRE(encodeHudRouteChunk(out, 11, 0, 0, 0, 0, 0, payload, sizeof(payload)) == 0);
}
