#pragma once
#include <Arduino.h>
#include "../gnss/gnss.h"
#include "../core/list_buffer.h"
#include "../core/record_tracker.h"
#include "../core/rotation.h"
#include "../core/sd_health.h"

// Zapis SUROWEGO CSV na microSD (bez filtrowania). Rotacja: domknięcie pliku na
// postoju (chroni dane przed odcięciem zasilania) oraz na żądanie sync z PWA.
// Bez kasowania po wysyłce. Pliki postojowe (bez .meta; po potwierdzeniu
// postoju ze znacznikiem .rest) nie są listowane.
// Czysta logika (rotacja, bufor listy, format linii) mieszka w src/core/.

// Wpis listy plików dla BLE (LIST:<since>). Nazwa FAT bez wiodącego ukośnika.
using StorageEntry = core::ListEntry;

class Storage {
 public:
  bool begin();
  bool isReady() const { return ready_; }  // inicjalizacja SD powiodla sie przy starcie
  // Nagranie nie trafia na kartę (brak karty, nieudane otwarcie albo zapis) —
  // komunikat na OLED. Gaśnie po potwierdzonym zapisie.
  bool recordingFault() const { return health_.fault(); }
  bool canOpenLog() const;  // po awarii najwyżej co SZ_SD_RETRY_MS
  bool openLog(const String& stamp);  // stamp = YYYYMMDD_HHMMSS; pusty => nie tworzy pliku
  bool writeSample(const String& utc, double lat, double lon, float kmh, float altGps,
                   float hdg, float altBaro, const GnssSampleQuality& quality);
  void sync();
  void close();
  bool isOpen() const { return fileOpen_; }
  String currentName() const { return currentName_; }
  bool recordReady() const {
    return recordStateLoaded_ && !recordPersistFailing_ && !recordTracker_.state().needsPwaSync;
  }
  bool recordStateLoaded() const { return recordStateLoaded_; }
  core::RecordUpdate updateRecord(float kmh, const char* timestamp, unsigned long nowMs);
  void beginRecordSync();
  bool applyPwaRecord(uint16_t confirmedTenthsKmh, const char* analyzedThrough);
  uint16_t confirmedRecordTenthsKmh() const { return recordTracker_.confirmedRecordTenths(); }
  uint32_t countCsv() const;  // liczba CSV z .meta (widocznych dla PWA)
  // Do maxCount najstarszych nazw > since (rosnąco, filtr .meta). Nazwy
  // YYYYMMDD_HHMMSS sortują się chronologicznie, więc zwracany jest kolejny
  // fragment listy: PWA pyta dalej z since = ostatnia nazwa, aż dostanie pustą.
  uint32_t listCsv(const String& since, uint32_t maxCount, StorageEntry* out) const;
  void rotateForSync();  // nowy otworzy się przy kolejnej próbce
  // Rolka na postoju: gdy prędkość < SZ_ROLL_STOP_BELOW_KMH przez SZ_ROLL_HOLD_MS
  // (tylko przy poprawnym fixie), domyka plik; ponowne uzbrojenie po prędkości
  // > SZ_ROLL_REARM_ABOVE_KMH przez SZ_ROLL_HOLD_MS. Po SZ_ROLL_STOP_CONFIRM_MS
  // bez uzbrojenia plik zostaje potwierdzonym plikiem postojowym, a późniejszy
  // ruch zamyka go i otwiera świeży plik jazdy. Wołane z pętli co iterację.
  void updateFileRotation(float kmh, bool fixValid);
  // Tworzy plik "<bieżący>.csv.meta" po potwierdzonym ruchu (uzbrojenie rolki).
  // Brak .meta = plik postojowy (nie listowany, nie pobierany). Wołane z pętli
  // co iterację; szybki early-out, gdy nie ma czego zapisywać.
  void ensureMeta();
  // Tworzy plik "<bieżący>.csv.rest", gdy kandydat po rolce nie uzbroił się
  // przez SZ_ROLL_STOP_CONFIRM_MS. Zostaje na SD do debugowania/sprzątania,
  // nigdy nie towarzyszy mu .meta. Wołane z pętli co iterację.
  void ensureRest();
  // FIFO: gdy wolne miejsce < SZ_SD_MIN_FREE_BYTES, kasuj najstarsze CSV
  // (nazwy YYYYMMDD_HHMMSS sortują się chronologicznie), także niepobrane.
  void ensureFreeSpace();

  // Odczyt do transferu BLE (niezależny uchwyt od zapisu; plik musi być
  // zamknięty przez rotateForSync przed odczytem).
  bool openRead(const String& name);
  size_t readBytes(uint8_t* buf, size_t maxLen);
  unsigned long readSize() const { return readSize_; }
  void closeRead();
  bool readOpen() const { return readOpen_; }
  // Ustawiane, gdy read() zwrócił 0 mimo pos < size (realny błąd nośnika, nie EOF).
  bool readError() const { return readError_; }
  uint32_t writeErrors() const { return writeErrors_; }  // nieudane println (np. karta out)
  unsigned long syncMaxMs() const { return syncMaxMs_; }  // najgorszy flush w oknie
  void resetSyncStats() { syncMaxMs_ = 0; }

 private:
  bool ready_ = false;
  bool fileOpen_ = false;
  String currentName_;
  String readName_;
  unsigned long readSize_ = 0;
  bool readOpen_ = false;
  bool readError_ = false;  // read()=0 mimo pos<size (uszkodzony plik/nośnik)
  uint32_t writeErrors_ = 0;
  core::SdHealth health_;
  size_t logBytes_ = 0;    // oczekiwany rozmiar bieżącego pliku na karcie
  bool logDirty_ = false;  // zapis od ostatniego sprawdzenia rozmiaru
  unsigned long syncMaxMs_ = 0;
  core::RotationState rotation_;   // rolka na postoju (czysta logika w src/core)
  bool metaWritten_ = false;        // .meta bieżącego pliku już utworzony
  bool restWritten_ = false;        // .rest bieżącego pliku potwierdzonego postoju
  core::RecordTracker recordTracker_;
  bool recordStateLoaded_ = false;
  bool recordPersistFailing_ = false;
  bool recordDirty_ = false;
  unsigned long recordLastSaveMs_ = 0;

  bool flushAndVerify();
  bool loadRecordState();
  bool saveRecordState();
  bool persistRecordState();
};
