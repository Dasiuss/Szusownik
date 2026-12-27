#include "hud_control.h"

HudScreen hudToggleScreen(HudScreen current) {
  return current == HudScreen::Map ? HudScreen::Stats : HudScreen::Map;
}

HudButton::HudButton(unsigned long debounceMs) : debounceMs_(debounceMs) {}

bool HudButton::update(bool pressed, unsigned long nowMs) {
  if (!initialized_) {
    initialized_ = true;
    lastRaw_ = pressed;
    reported_ = pressed;  // przycisk trzymany przy starcie nie generuje zdarzenia
    rawChangedMs_ = nowMs;
    return false;
  }

  if (pressed != lastRaw_) {
    lastRaw_ = pressed;
    rawChangedMs_ = nowMs;
    if (!pressed) reported_ = false;
    return false;
  }

  if (!pressed || reported_) return false;
  if (nowMs - rawChangedMs_ < debounceMs_) return false;

  reported_ = true;
  return true;
}
