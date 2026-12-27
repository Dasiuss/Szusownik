#pragma once
#include <stddef.h>
#include <stdint.h>

// Formatowanie wartości HUD do tekstu (czysta logika, testy hostowe).

// TOT (km * HUD_TOT_SCALE) -> "km z jednym miejscem po przecinku", np. 1234 ->
// "123.4". Zapisuje zakończony '\0' łańcuch i zwraca jego długość (bez '\0').
size_t hudFormatTenthsKm(uint16_t tenthsKm, char* out, size_t outLen);

// Godzina lokalna w minutach od północy (0..1439) -> "HH:MM".
// HUD_CLOCK_UNKNOWN albo wartość spoza zakresu -> "--:--".
size_t hudFormatClock(uint16_t clockMinutes, char* out, size_t outLen);

// Czas zjazdu w sekundach -> "MM:SS" (minuty zero-padded). Clamp do 99:59,
// żeby zawsze mieściło się w kolumnie ekranu statystyk.
size_t hudFormatRunTime(uint16_t runTimeSec, char* out, size_t outLen);
