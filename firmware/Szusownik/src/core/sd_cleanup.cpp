#include "sd_cleanup.h"

#include <stdio.h>
#include <string.h>

namespace core {

namespace {
// Nagrań na jeden przebieg katalogu: przebieg jest drogi, więc nie robimy go
// osobno dla każdego kasowanego pliku.
constexpr size_t BATCH = 16;

bool removeWithSuffix(SdCleanupPort& port, const char* name, const char* suffix) {
  char path[SD_PATH_SIZE];
  const int length = snprintf(path, sizeof(path), "/%s%s", name, suffix);
  if (length < 0 || static_cast<size_t>(length) >= sizeof(path)) return false;
  return port.remove(path);
}
}  // namespace

bool isRecordingName(const char* name) {
  if (!name || strlen(name) != 19) return false;
  for (size_t i = 0; i < 15; i++) {
    if (i == 8 ? name[i] != '_' : (name[i] < '0' || name[i] > '9')) return false;
  }
  return strcmp(name + 15, ".csv") == 0 || strcmp(name + 15, ".CSV") == 0;
}

SdCleanupResult sdCleanup(SdCleanupPort& port, uint64_t minFree, const char* metaSuffix,
                          const char* restSuffix) {
  SdCleanupResult result;
  ListEntry oldest[BATCH];
  while (!(result.enough = port.freeBytes() >= minFree)) {
    const size_t count = port.listOldest(oldest, BATCH);
    uint32_t removedNow = 0;
    for (size_t i = 0; i < count && port.freeBytes() < minFree; i++) {
      // Plik, którego nie da się skasować, nie może zablokować pozostałych.
      if (!removeWithSuffix(port, oldest[i].name, "")) {
        result.failed++;
        continue;
      }
      removeWithSuffix(port, oldest[i].name, metaSuffix);  // znaczniki mogą nie istnieć
      removeWithSuffix(port, oldest[i].name, restSuffix);
      removedNow++;
    }
    result.removed += removedNow;
    if (removedNow == 0) break;  // nic więcej nie da się zwolnić
  }
  return result;
}

}  // namespace core
