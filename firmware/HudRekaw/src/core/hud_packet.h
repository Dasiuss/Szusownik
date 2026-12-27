#pragma once
#include <stddef.h>
#include <stdint.h>

#include "../config/hud_protocol.h"

// Dekodowanie pakietów ESP-NOW HUD (Szusownik -> HudRekaw). Czysta logika bez
// Arduino.h — testy hostowe w firmware/test/host/hudrekaw/.

// Pełny stan HUD z pakietu `'U'`: telemetria + pozycja. Wybór ekranu jest
// lokalny po stronie HudRekaw (przycisk), nie przychodzi w pakiecie.
struct HudState {
  uint8_t seq = 0;
  uint16_t speed = 0;
  int16_t heading = 0;
  uint16_t average = 0;        // pole MAX
  uint16_t remaining = 0;      // pole REM
  uint16_t totalTenthsKm = 0;  // pole TOT = km * HUD_TOT_SCALE
  bool frame = true;
  bool hasPosition = false;    // false = brak jeszcze pierwszego fixa
  uint8_t segmentIndex = HUD_SEGMENT_NONE;  // bieżący odcinek trasy
  uint8_t zoom = HUD_LOCATION_ZOOM;
  int32_t latE7 = 0;
  int32_t lonE7 = 0;
  uint16_t fisheye = HUD_FISHEYE;
};

// Zwraca liczbę skonsumowanych bajtów albo 0, gdy pakiet jest niepoprawny.
size_t decodeHudState(const uint8_t* in, size_t len, HudState& out);

// Prośba o parowanie od Szusownika (broadcast). Odpowiadamy pakietem `'Q'`.
struct HudPairRequest {
  uint8_t seq = 0;
};

size_t decodeHudPairRequest(const uint8_t* in, size_t len, HudPairRequest& out);

// Odpowiedź na parowanie (HudRekaw -> Szusownik). Szusownik bierze MAC nadawcy
// z metadanych ESP-NOW, więc pakiet niesie tylko sekwencję.
size_t encodeHudPairResponse(uint8_t* out, size_t outLen, uint8_t seq);

// Potwierdzenie trzymanej trasy (HudRekaw -> Szusownik): CRC32 bloba + flaga
// "ma trasę". Wysyłane po odebraniu i zwalidowaniu całej trasy; zastępuje dawny
// heartbeat. Tożsamością jest sam CRC32 (obejmuje też CLEAR).
size_t encodeHudRouteConfirm(uint8_t* out, size_t outLen, uint8_t seq, uint32_t crc, bool hasRoute);

// Chunk trasy odebrany od Szusownika (payload wskazuje w buforze wejściowym).
struct HudRouteChunk {
  uint8_t seq = 0;
  uint8_t chunkIndex = 0;
  uint8_t chunkCount = 0;
  uint16_t totalLen = 0;
  uint32_t crc = 0;
  const uint8_t* payload = nullptr;
  uint16_t payloadLen = 0;
};

size_t decodeHudRouteChunk(const uint8_t* in, size_t len, HudRouteChunk& out);

// Czy odpowiedzieć na prośbę o parowanie od nadawcy o MAC `senderMac`.
// Hud odpowiada, gdy nie jest jeszcze sparowany ALBO gdy nadawca to jego
// Szusownik (pozwala sparować ponownie po wyczyszczeniu MAC-a w Szusowniku
// bez restartu Huda — obcy Szusownik nadal nie przejmie Huda).
bool hudShouldAnswerPair(bool paired, const uint8_t* peerMac, const uint8_t* senderMac);
