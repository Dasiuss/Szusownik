#include <catch_amalgamated.hpp>

#include <cstdint>

#include "core/hud_packet.h"

TEST_CASE("HudRekaw U: dekodowanie pelnego stanu") {
  const uint8_t packet[29] = {0x55, 0x07, 0x2A, 0x00, 0x5B, 0x00, 0x58, 0x00, 0xD2, 0x04,
                              0x54, 0x00, 0x5F, 0x03, 0xDD, 0x07, 0x01, 0x03, 0x01, 0x00,
                              0xE1, 0xF5, 0x05, 0x00, 0x3E, 0x14, 0xF4, 0xDC, 0x00};
  HudState s;
  REQUIRE(decodeHudState(packet, sizeof(packet), s) == HUD_PKT_STATE_SIZE);
  REQUIRE(s.speed == 42);
  REQUIRE(s.maxRun == 91);
  REQUIRE(s.maxDay == 88);
  REQUIRE(s.totalTenthsKm == 1234);
  REQUIRE(s.runTimeSec == 84);
  REQUIRE(s.clockMinutes == 14 * 60 + 23);
  REQUIRE(s.altitudeM == 2013);
  REQUIRE(s.hasPosition == true);
  REQUIRE(s.segmentIndex == 3);
  REQUIRE(s.zoom == 1);
  REQUIRE(s.latE7 == 100000000);
  REQUIRE(s.lonE7 == -200000000);
  REQUIRE(s.fisheye == 220);
  REQUIRE(s.seq == 7);
}

TEST_CASE("HudRekaw U: brak pozycji i brak trasy") {
  const uint8_t packet[29] = {0x55, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xFF, 0xFF, 0, 0,
                              0x00, HUD_SEGMENT_NONE, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0xDC, 0x00};
  HudState s;
  REQUIRE(decodeHudState(packet, sizeof(packet), s) == HUD_PKT_STATE_SIZE);
  REQUIRE(s.clockMinutes == HUD_CLOCK_UNKNOWN);
  REQUIRE(s.hasPosition == false);
  REQUIRE(s.segmentIndex == HUD_SEGMENT_NONE);
}

TEST_CASE("HudRekaw U: zly typ i za krotki pakiet odrzucone") {
  uint8_t packet[29] = {0};
  HudState s;
  REQUIRE(decodeHudState(packet, sizeof(packet), s) == 0);
  packet[0] = 0x55;
  REQUIRE(decodeHudState(packet, sizeof(packet) - 1, s) == 0);
  REQUIRE(decodeHudState(nullptr, sizeof(packet), s) == 0);
}

TEST_CASE("HudRekaw U: nieznana godzina i klampowanie fisheye") {
  uint8_t packet[29] = {0x55};
  packet[12] = 0x10;  // 10000 minut -> spoza zakresu
  packet[13] = 0x27;
  packet[27] = 0x32;  // 50 -> clamp do min
  packet[28] = 0x00;
  HudState s;
  REQUIRE(decodeHudState(packet, sizeof(packet), s) == HUD_PKT_STATE_SIZE);
  REQUIRE(s.clockMinutes == HUD_CLOCK_UNKNOWN);
  REQUIRE(s.fisheye == 100);

  packet[27] = 0xFF;
  packet[28] = 0xFF;
  REQUIRE(decodeHudState(packet, sizeof(packet), s) == HUD_PKT_STATE_SIZE);
  REQUIRE(s.fisheye == 500);  // 65535 -> clamp do max
}

TEST_CASE("HudRekaw: prosba o parowanie (dekodowanie)") {
  const uint8_t packet[2] = {'P', 6};
  HudPairRequest req;
  REQUIRE(decodeHudPairRequest(packet, sizeof(packet), req) == HUD_PKT_PAIR_REQ_SIZE);
  REQUIRE(req.seq == 6);
  REQUIRE(decodeHudPairRequest(packet, 1, req) == 0);
  const uint8_t wrong[2] = {'Q', 6};
  REQUIRE(decodeHudPairRequest(wrong, sizeof(wrong), req) == 0);
}

TEST_CASE("HudRekaw: odpowiedz na parowanie (kodowanie)") {
  uint8_t out[2] = {0};
  REQUIRE(encodeHudPairResponse(out, sizeof(out), 3) == HUD_PKT_PAIR_RESP_SIZE);
  REQUIRE(out[0] == static_cast<uint8_t>(HUD_PKT_PAIR_RESP));
  REQUIRE(out[1] == 3);
  REQUIRE(encodeHudPairResponse(out, 1, 3) == 0);
}

TEST_CASE("HudRekaw: potwierdzenie trasy (kodowanie)") {
  uint8_t out[8] = {0};
  REQUIRE(encodeHudRouteConfirm(out, sizeof(out), 5, 0x11223344u, true) ==
          HUD_PKT_ROUTE_CONFIRM_SIZE);
  REQUIRE(out[0] == static_cast<uint8_t>(HUD_PKT_ROUTE_CONFIRM));
  REQUIRE(out[1] == 5);
  REQUIRE(out[2] == 0x44);
  REQUIRE(out[3] == 0x33);
  REQUIRE(out[4] == 0x22);
  REQUIRE(out[5] == 0x11);
  REQUIRE(out[6] == 0x01);
  REQUIRE(encodeHudRouteConfirm(out, sizeof(out), 0, 0, false) == HUD_PKT_ROUTE_CONFIRM_SIZE);
  REQUIRE(out[6] == 0x00);
  REQUIRE(encodeHudRouteConfirm(out, 4, 0, 0, false) == 0);
}

TEST_CASE("HudRekaw: chunk trasy (dekodowanie)") {
  uint8_t packet[12] = {static_cast<uint8_t>(HUD_PKT_ROUTE), 9, 1, 3, 0x10, 0x27,
                        0x44, 0x33, 0x22, 0x11, 0xAA, 0xBB};
  HudRouteChunk chunk;
  REQUIRE(decodeHudRouteChunk(packet, sizeof(packet), chunk) == sizeof(packet));
  REQUIRE(chunk.seq == 9);
  REQUIRE(chunk.chunkIndex == 1);
  REQUIRE(chunk.chunkCount == 3);
  REQUIRE(chunk.totalLen == 10000);
  REQUIRE(chunk.crc == 0x11223344u);
  REQUIRE(chunk.payloadLen == 2);
  REQUIRE(chunk.payload[0] == 0xAA);
  REQUIRE(chunk.payload[1] == 0xBB);

  uint8_t wrong[10] = {0x53, 0, 0, 0, 0, 0, 0, 0, 0, 0};
  REQUIRE(decodeHudRouteChunk(wrong, sizeof(wrong), chunk) == 0);
  REQUIRE(decodeHudRouteChunk(packet, 4, chunk) == 0);
}

TEST_CASE("HudRekaw: regula odpowiedzi na parowanie") {
  const uint8_t own[6] = {1, 2, 3, 4, 5, 6};
  const uint8_t other[6] = {9, 9, 9, 9, 9, 9};

  // Niesparowany odpowiada kazdemu.
  REQUIRE(hudShouldAnswerPair(false, nullptr, own));
  REQUIRE(hudShouldAnswerPair(false, other, own));
  // Sparowany odpowiada tylko swojemu Szusownikowi.
  REQUIRE(hudShouldAnswerPair(true, own, own));
  REQUIRE_FALSE(hudShouldAnswerPair(true, own, other));
  REQUIRE_FALSE(hudShouldAnswerPair(true, nullptr, own));
  REQUIRE_FALSE(hudShouldAnswerPair(false, nullptr, nullptr));
}
