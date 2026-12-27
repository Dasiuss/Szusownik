#pragma once
#include <stdint.h>

// Lokalny wybór ekranu HUD (mapa <-> statystyki) + debounce tact-switcha.
// Czysta logika bez Arduino.h — testy hostowe w firmware/test/host/hudrekaw/.

enum class HudScreen : uint8_t {
  Stats = 0,
  Map = 1,
};

// Przełącza ekran na drugi. Wybór żyje tylko w RAM (brak zapisu do flasha).
HudScreen hudToggleScreen(HudScreen current);

// Tact-switch aktywny niski (INPUT_PULLUP, do GND). `update(pressed, nowMs)`
// zwraca true raz na stabilne naciśnięcie trwające co najmniej `debounceMs`.
// Naciśnięcie trzymane już przy starcie jest ignorowane do pierwszego puszczenia.
class HudButton {
 public:
  explicit HudButton(unsigned long debounceMs = 40);

  bool update(bool pressed, unsigned long nowMs);

 private:
  unsigned long debounceMs_;
  bool initialized_ = false;
  bool lastRaw_ = false;
  bool reported_ = false;
  unsigned long rawChangedMs_ = 0;
};
