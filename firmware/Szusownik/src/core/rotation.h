#pragma once
#include <stdint.h>

// Czysta maszyna stanu rolki pliku na postoju (bez Arduino/SD).
// Rolka domyka plik po postoju, żeby przy odcięciu zasilania otwarty był tylko
// bezwartościowy plik z próbkami z postoju. Uzbrojenie następuje dopiero po
// potwierdzonym ruchu, więc jeden postój = jedna rolka.
//
// Po rolce próbki trafiają do pliku-kandydata bez `.meta`. Jeśli w ciągu
// `stopConfirmMs` od rolki nie wróci uzbrojenie, kandydat zostaje potwierdzonym
// plikiem postojowym (`.rest`, nigdy `.meta`). Po późniejszym powrocie ruchu
// zamykamy go i następny plik jest już zwykłym plikiem jazdy.

namespace core {

enum class RotationEvent : uint8_t {
  None,
  Roll,             // zamknij bieżący plik; kolejna próbka otworzy kandydata
  StopConfirmed,    // kandydat nie uzbroił się w stopConfirmMs -> plik postojowy
  RearmAfterStop,   // ruch wrócił po potwierdzonym postoju -> zamknij plik postojowy
};

struct RotationConfig {
  float stopBelowKmh;
  float rearmAboveKmh;
  unsigned long holdMs;
  unsigned long stopConfirmMs;
};

struct RotationState {
  bool armed = false;             // false na starcie: pierwsza rolka po realnym ruchu
  bool parked = false;            // bieżący okres bez ruchu to potwierdzony plik postojowy
  bool stoppedTiming = false;     // osobne flagi, bo poprawny czas startu moze wynosic 0
  bool movingTiming = false;
  bool candidateTiming = false;   // trwa odliczanie stopConfirmMs na plik-kandydata
  unsigned long stoppedSince = 0;
  unsigned long movingSince = 0;
  unsigned long candidateSince = 0;

  // Start licznika kandydata przy otwarciu pliku (pierwszy plik po starcie).
  // Po rolce licznik jest już uruchomiony od chwili rolki i to wywołanie go
  // nie przesuwa.
  void beginCandidate(unsigned long now);

  // Zwraca zdarzenie do obsługi przez warstwę SD.
  RotationEvent update(float kmh, bool fixValid, unsigned long now, const RotationConfig& config);
};

}  // namespace core
