#include "hud_format.h"

#include <stdio.h>

#include "../config/hud_protocol.h"

namespace {

size_t finish(char* out, size_t outLen, int written) {
  if (written < 0) {
    out[0] = '\0';
    return 0;
  }
  if (static_cast<size_t>(written) >= outLen) return outLen - 1;
  return static_cast<size_t>(written);
}

}  // namespace

size_t hudFormatTenthsKm(uint16_t tenthsKm, char* out, size_t outLen) {
  if (out == nullptr || outLen == 0) return 0;
  return finish(out, outLen, snprintf(out, outLen, "%u.%u", static_cast<unsigned>(tenthsKm / 10),
                                      static_cast<unsigned>(tenthsKm % 10)));
}

size_t hudFormatClock(uint16_t clockMinutes, char* out, size_t outLen) {
  if (out == nullptr || outLen == 0) return 0;
  if (clockMinutes == HUD_CLOCK_UNKNOWN || clockMinutes >= 24 * 60) {
    return finish(out, outLen, snprintf(out, outLen, "--:--"));
  }
  return finish(out, outLen, snprintf(out, outLen, "%02u:%02u",
                                      static_cast<unsigned>(clockMinutes / 60),
                                      static_cast<unsigned>(clockMinutes % 60)));
}

size_t hudFormatRunTime(uint16_t runTimeSec, char* out, size_t outLen) {
  if (out == nullptr || outLen == 0) return 0;
  const uint16_t clamped = runTimeSec > 99 * 60 + 59 ? 99 * 60 + 59 : runTimeSec;
  return finish(out, outLen, snprintf(out, outLen, "%02u:%02u",
                                      static_cast<unsigned>(clamped / 60),
                                      static_cast<unsigned>(clamped % 60)));
}
