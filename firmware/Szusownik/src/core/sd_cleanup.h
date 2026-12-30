#pragma once
#include <stddef.h>
#include <stdint.h>

#include "list_buffer.h"

// Czysta logika sprzątania pełnej karty (FIFO), bez Arduino i SD — testowana
// hostowo. Kasuje najstarsze nagrania wraz ze znacznikami, aż wolnego miejsca
// jest co najmniej minFree.

namespace core {

// Ścieżka pliku na karcie: SD.remove()/SD.open() wymagają wiodącego '/',
// a readdir zwraca samą nazwę.
constexpr size_t SD_PATH_SIZE = 40;

// Nagranie urządzenia = dokładnie "YYYYMMDD_HHMMSS.csv" (rozszerzenie bez
// względu na wielkość liter). Cudzych plików z karty nie kasujemy.
bool isRecordingName(const char* name);

// Dostęp do karty; implementacja w storage.cpp, w testach atrapa.
class SdCleanupPort {
 public:
  virtual ~SdCleanupPort() = default;
  virtual uint64_t freeBytes() = 0;
  // Do maxCount najstarszych nagrań (rosnąco po nazwie), sama nazwa bez '/'.
  virtual size_t listOldest(ListEntry* out, size_t maxCount) = 0;
  virtual bool remove(const char* path) = 0;  // pełna ścieżka z '/'
};

struct SdCleanupResult {
  uint32_t removed = 0;  // skasowane nagrania
  uint32_t failed = 0;   // nieudane kasowania
  bool enough = false;   // wolne miejsce >= minFree
};

SdCleanupResult sdCleanup(SdCleanupPort& port, uint64_t minFree, const char* metaSuffix,
                          const char* restSuffix);

}  // namespace core
