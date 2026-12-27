#include "espnow_packet.h"

#include <math.h>
#include <string.h>

#include "../config/hud_protocol.h"

namespace {

int16_t clampHeading(int16_t value) {
  if (value < HUD_ANGLE_MIN) return static_cast<int16_t>(HUD_ANGLE_MIN);
  if (value > HUD_ANGLE_MAX) return static_cast<int16_t>(HUD_ANGLE_MAX);
  return value;
}

void putU16(uint8_t* out, uint16_t value) {
  out[0] = static_cast<uint8_t>(value & 0xFF);
  out[1] = static_cast<uint8_t>((value >> 8) & 0xFF);
}

void putI16(uint8_t* out, int16_t value) {
  putU16(out, static_cast<uint16_t>(value));
}

void putI32(uint8_t* out, int32_t value) {
  const uint32_t raw = static_cast<uint32_t>(value);
  out[0] = static_cast<uint8_t>(raw & 0xFF);
  out[1] = static_cast<uint8_t>((raw >> 8) & 0xFF);
  out[2] = static_cast<uint8_t>((raw >> 16) & 0xFF);
  out[3] = static_cast<uint8_t>((raw >> 24) & 0xFF);
}

void putU32(uint8_t* out, uint32_t value) {
  out[0] = static_cast<uint8_t>(value & 0xFF);
  out[1] = static_cast<uint8_t>((value >> 8) & 0xFF);
  out[2] = static_cast<uint8_t>((value >> 16) & 0xFF);
  out[3] = static_cast<uint8_t>((value >> 24) & 0xFF);
}

}  // namespace

size_t encodeHudState(uint8_t* out, size_t outLen, uint8_t seq, const HudState& s) {
  if (out == nullptr || outLen < HUD_PKT_STATE_SIZE) return 0;
  out[0] = static_cast<uint8_t>(HUD_PKT_STATE);
  out[1] = seq;
  putU16(out + 2, s.speedKmh);
  putI16(out + 4, clampHeading(s.heading));
  putU16(out + 6, s.averageKmh);
  putU16(out + 8, s.remaining);
  putU16(out + 10, s.totalTenthsKm);
  out[12] = static_cast<uint8_t>((s.frame ? 0x01 : 0x00) | (s.hasPosition ? 0x02 : 0x00));
  out[13] = s.segmentIndex;
  out[14] = s.zoom;
  putI32(out + 15, s.latE7);
  putI32(out + 19, s.lonE7);
  putU16(out + 23, s.fisheye);
  return HUD_PKT_STATE_SIZE;
}

bool hudUpdateFix(HudFixState& fix, bool validFix, int32_t latE7, int32_t lonE7, int16_t heading) {
  if (!validFix) return false;
  const bool first = !fix.haveFix;
  fix.haveFix = true;
  fix.latE7 = latE7;
  fix.lonE7 = lonE7;
  fix.heading = heading;
  return first;
}

HudState hudBuildState(const HudFixState& fix, float speedKmh, uint16_t maxDayKmh, float totalKm,
                       uint8_t segmentIndex, int16_t headingIfNoFix) {
  HudState s;
  const float speed = speedKmh > 0.0f ? speedKmh : 0.0f;
  s.speedKmh = static_cast<uint16_t>(lroundf(speed));
  s.heading = fix.haveFix ? fix.heading : headingIfNoFix;
  s.averageKmh = maxDayKmh;
  s.remaining = 0;  // REM — na razie stałe
  s.totalTenthsKm = hudTenthsKm(totalKm);
  s.frame = true;
  s.hasPosition = fix.haveFix;
  s.segmentIndex = segmentIndex;
  s.zoom = HUD_LOCATION_ZOOM;
  s.latE7 = fix.latE7;
  s.lonE7 = fix.lonE7;
  s.fisheye = HUD_FISHEYE;
  return s;
}

size_t encodeHudPairRequest(uint8_t* out, size_t outLen, uint8_t seq) {
  if (out == nullptr || outLen < HUD_PKT_PAIR_REQ_SIZE) return 0;
  out[0] = static_cast<uint8_t>(HUD_PKT_PAIR_REQ);
  out[1] = seq;
  return HUD_PKT_PAIR_REQ_SIZE;
}

size_t decodeHudPairResponse(const uint8_t* in, size_t len, HudPairResponse& out) {
  if (in == nullptr || len < HUD_PKT_PAIR_RESP_SIZE) return 0;
  if (in[0] != static_cast<uint8_t>(HUD_PKT_PAIR_RESP)) return 0;
  out.seq = in[1];
  return HUD_PKT_PAIR_RESP_SIZE;
}

size_t decodeHudRouteConfirm(const uint8_t* in, size_t len, HudRouteConfirm& out) {
  if (in == nullptr || len < HUD_PKT_ROUTE_CONFIRM_SIZE) return 0;
  if (in[0] != static_cast<uint8_t>(HUD_PKT_ROUTE_CONFIRM)) return 0;
  out.seq = in[1];
  out.crc = static_cast<uint32_t>(in[2]) | (static_cast<uint32_t>(in[3]) << 8) |
            (static_cast<uint32_t>(in[4]) << 16) | (static_cast<uint32_t>(in[5]) << 24);
  out.hasRoute = (in[6] & 0x01) != 0;
  return HUD_PKT_ROUTE_CONFIRM_SIZE;
}

size_t encodeHudRouteChunk(uint8_t* out, size_t outLen, uint8_t seq, uint8_t chunkIndex,
                           uint8_t chunkCount, uint16_t totalLen, uint32_t crc,
                           const uint8_t* payload, uint16_t payloadLen) {
  if (out == nullptr || payloadLen > HUD_ROUTE_CHUNK_BYTES ||
      outLen < static_cast<size_t>(HUD_PKT_ROUTE_HEADER_SIZE) + payloadLen) {
    return 0;
  }
  out[0] = static_cast<uint8_t>(HUD_PKT_ROUTE);
  out[1] = seq;
  out[2] = chunkIndex;
  out[3] = chunkCount;
  putU16(out + 4, totalLen);
  putU32(out + 6, crc);
  if (payloadLen && payload != nullptr) memcpy(out + HUD_PKT_ROUTE_HEADER_SIZE, payload, payloadLen);
  return static_cast<size_t>(HUD_PKT_ROUTE_HEADER_SIZE) + payloadLen;
}

uint16_t hudTenthsKm(float km) {
  if (!(km > 0.0f)) return 0;  // obejmuje też NaN
  const float scaled = km * static_cast<float>(HUD_TOT_SCALE);
  if (scaled >= 65535.0f) return 65535;
  return static_cast<uint16_t>(lroundf(scaled));
}

uint8_t hudRouteChunkCount(uint16_t len) {
  if (len == 0) return 0;
  return static_cast<uint8_t>((static_cast<uint32_t>(len) + HUD_ROUTE_CHUNK_BYTES - 1) /
                              HUD_ROUTE_CHUNK_BYTES);
}

uint16_t hudRouteChunkLen(uint16_t len, uint8_t chunkIndex) {
  const uint32_t offset = static_cast<uint32_t>(chunkIndex) * HUD_ROUTE_CHUNK_BYTES;
  if (offset >= len) return 0;
  const uint32_t remaining = static_cast<uint32_t>(len) - offset;
  return static_cast<uint16_t>(remaining > HUD_ROUTE_CHUNK_BYTES ? HUD_ROUTE_CHUNK_BYTES : remaining);
}

bool hudConfirmFromPeer(const uint8_t* mac, const uint8_t* peerMac, bool peerValid) {
  if (!peerValid || mac == nullptr || peerMac == nullptr) return false;
  return memcmp(mac, peerMac, 6) == 0;
}

unsigned long hudWindowPeriodMs(bool peerLinked) {
  return peerLinked ? HUD_SEND_STATE_MS : HUD_SEND_BACKOFF_MS;
}
