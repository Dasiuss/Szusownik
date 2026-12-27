#pragma once
#include <stddef.h>
#include <stdint.h>

#include "../config/hud_protocol.h"

// Pakiety ESP-NOW HUD (Szusownik -> HudRekaw). SSOT: protocol/hud-espnow-v1.json
// (generowane do config/hud_protocol.h). Czysta logika bez Arduino.h, żeby dała
// się pokryć testami hostowymi (firmware/test/host).
//
// Pełny stan HUD (telemetria + pozycja) leci jednym pakietem `'U'`; HudRekaw
// wybiera ekran lokalnie (przyciskiem) i sam decyduje, co z niego rysuje.

struct HudState {
  uint16_t speedKmh = 0;       // bieżąca prędkość
  uint16_t maxRunKmh = 0;      // max zjazdu (live/zamrożony w RunTracker)
  uint16_t maxDayKmh = 0;      // max dnia (od włączenia)
  uint16_t totalTenthsKm = 0;  // dystans dnia = km * HUD_TOT_SCALE
  uint16_t runTimeSec = 0;     // czas zjazdu [s] (0..65535)
  uint16_t clockMinutes = HUD_CLOCK_UNKNOWN;  // godzina lokalna 0..1439 albo unknown
  uint16_t altitudeM = 0;      // wysokość [m], clamp 0..65535
  bool hasPosition = false;    // false = brak jeszcze pierwszego fixa
  uint8_t segmentIndex = HUD_SEGMENT_NONE;  // bieżący odcinek trasy (mapa)
  uint8_t zoom = HUD_LOCATION_ZOOM;
  int32_t latE7 = 0;
  int32_t lonE7 = 0;
  uint16_t fisheye = HUD_FISHEYE;
};

// Zwraca liczbę zapisanych bajtów albo 0, gdy bufor jest za mały.
size_t encodeHudState(uint8_t* out, size_t outLen, uint8_t seq, const HudState& s);

// Ostatnia znana pozycja Szusownika. Po pierwszym fixie flaga `haveFix` zostaje
// true (sticky), a lat/lon niosą ostatnie znane wartości — mapa i ekran
// HudRekaw nie gasną przy chwilowej utracie fixa.
struct HudFixState {
  bool haveFix = false;
  int32_t latE7 = 0;
  int32_t lonE7 = 0;
};

// Aktualizuje ostatnią znaną pozycję z bieżącej próbki GNSS. Zwraca true tylko
// przy pierwszym fixie (wywołujący otwiera wtedy natychmiastowe okno `'U'`).
bool hudUpdateFix(HudFixState& fix, bool validFix, int32_t latE7, int32_t lonE7);

// Buduje pełny stan HUD `'U'` z ostatniej znanej pozycji i bieżących statystyk.
HudState hudBuildState(const HudFixState& fix, float speedKmh, uint16_t maxRunKmh,
                       uint16_t maxDayKmh, float totalKm, uint16_t runTimeSec,
                       uint16_t clockMinutes, float altitudeM, uint8_t segmentIndex);

// Prośba o parowanie (Szusownik -> broadcast). Jedyne użycie broadcastu: Szusownik
// nie zna jeszcze MAC-a Huda. Odpowiedzią jest `'Q'` (HudRekaw -> Szusownik), a MAC
// Huda Szusownik bierze z metadanych ESP-NOW (src_addr), nie z treści pakietu.
struct HudPairRequest {
  uint8_t seq = 0;
};

size_t encodeHudPairRequest(uint8_t* out, size_t outLen, uint8_t seq);

// Odpowiedź Huda na prośbę o parowanie.
struct HudPairResponse {
  uint8_t seq = 0;
};

size_t decodeHudPairResponse(const uint8_t* in, size_t len, HudPairResponse& out);

// Potwierdzenie trasy (HudRekaw -> Szusownik): niesie wersję trzymanej trasy
// (CRC32 bloba) i flagę "ma trasę". Zastępuje dawny heartbeat — Szusownik
// przestaje ponawiać wysyłkę, gdy CRC się zgadza (tożsamością jest sam CRC32,
// także dla CLEAR). Dostępność odbiornika daje sprzętowy ACK unicastu.
struct HudRouteConfirm {
  uint8_t seq = 0;
  uint32_t crc = 0;
  bool hasRoute = false;
};

size_t decodeHudRouteConfirm(const uint8_t* in, size_t len, HudRouteConfirm& out);

// Chunk trasy (Szusownik -> HudRekaw): nagłówek 10 B + do HUD_ROUTE_CHUNK_BYTES
// bajtów bloba. HudRekaw składa po chunkIndex i waliduje CRC całości.
size_t encodeHudRouteChunk(uint8_t* out, size_t outLen, uint8_t seq, uint8_t chunkIndex,
                           uint8_t chunkCount, uint16_t totalLen, uint32_t crc,
                           const uint8_t* payload, uint16_t payloadLen);

// Dystans [km] -> TOT (km * HUD_TOT_SCALE), z obcięciem do zakresu uint16.
uint16_t hudTenthsKm(float km);

// Liczba chunków trasy dla bloba długości `len` (0 dla pustego bloba).
uint8_t hudRouteChunkCount(uint16_t len);
// Długość danych w chunku `chunkIndex` albo 0, gdy indeks jest poza zakresem.
// Chroni przed niedomiarowym `len - offset` (i odczytem poza bloba), gdy trasa
// w trakcie wysyłki zostanie zastąpiona krótszą.
uint16_t hudRouteChunkLen(uint16_t len, uint8_t chunkIndex);

// Czy pakiet `'K'` (potwierdzenie trasy) pochodzi od sparowanego Huda. Potwierdzenie
// bez sparowanego MAC-a albo z obcego MAC-a jest ignorowane — inaczej po
// sparowaniu innego HudRekaw stary CRC zablokowałby wysyłkę bieżącej trasy.
bool hudConfirmFromPeer(const uint8_t* mac, const uint8_t* peerMac, bool peerValid);

// Okres między oknami nadawania (ms). Gdy łącze nie jest potwierdzone (brak
// niedawnego ACK), nadajemy rzadko (HUD_SEND_BACKOFF_MS), żeby nie grzać radia
// w poszukiwaniu nieobecnego Huda. Przy potwierdzonym łączu pełny stan `'U'`
// leci co HUD_SEND_STATE_MS.
unsigned long hudWindowPeriodMs(bool peerLinked);
