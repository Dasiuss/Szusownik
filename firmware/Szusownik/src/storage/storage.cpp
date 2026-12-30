#include "storage.h"
#include "../config/pins.h"
#include "../config/config.h"
#include "../config/log.h"
#include "../core/csv_line.h"
#include "../core/meta_name.h"
#include "../core/sd_cleanup.h"
#include <dirent.h>
#include <sys/stat.h>
#include <SPI.h>
#include <SD.h>

static File logFile;
static File readFile;
static const char* RECORD_STATE_PATH = "/record.state";

bool Storage::begin() {
  SPI.begin(PIN_SD_SCK, PIN_SD_MISO, PIN_SD_MOSI, PIN_SD_CS);
  // Jawny mountpoint = SZ_SD_MOUNT; listowanie używa go wprost (patrz config.h).
  ready_ = SD.begin(PIN_SD_CS, SPI, 20000000, SZ_SD_MOUNT);
  health_.mounted(ready_);
  if (ready_) {
    recordStateLoaded_ = loadRecordState();
    if (!recordReady()) SZ_LOGWF("SD rekord: oczekuje na zapis/werdykt PWA; sygnal rekordu wylaczony");
  }
  return ready_;
}

bool Storage::loadRecordState() {
  if (!ready_) return false;
  const auto recoverFromInvalidState = [this]() {
    core::RecordState recovered;
    recovered.needsPwaSync = true;
    recordTracker_.reset(recovered);
    recordStateLoaded_ = true;
    recordDirty_ = true;
    SZ_LOGWF("SD rekord: niepoprawny plik — inicjuje 50,0 km/h i czeka na PWA");
    persistRecordState();
    return true;
  };

  if (!SD.exists(RECORD_STATE_PATH)) {
    recordTracker_.reset();  // pierwsze uruchomienie: 50,0 km/h
    recordStateLoaded_ = true;
    recordDirty_ = true;
    persistRecordState();
    return true;
  }

  File stateFile = SD.open(RECORD_STATE_PATH, FILE_READ);
  if (!stateFile) return recoverFromInvalidState();
  const size_t size = stateFile.size();
  if (size == 0 || size >= core::RECORD_STATE_BUFFER_SIZE) {
    stateFile.close();
    return recoverFromInvalidState();
  }
  char buffer[core::RECORD_STATE_BUFFER_SIZE];
  const size_t read = stateFile.read(reinterpret_cast<uint8_t*>(buffer), size);
  stateFile.close();
  if (read != size) return recoverFromInvalidState();
  buffer[size] = '\0';

  core::RecordState state;
  if (!core::recordStateParse(buffer, state)) return recoverFromInvalidState();
  recordTracker_.reset(state);
  recordStateLoaded_ = true;
  recordPersistFailing_ = false;
  recordDirty_ = false;
  recordLastSaveMs_ = millis();
  return true;
}

bool Storage::saveRecordState() {
  if (!ready_) return false;
  char buffer[core::RECORD_STATE_BUFFER_SIZE];
  const size_t size = core::recordStateFormat(recordTracker_.state(), buffer, sizeof(buffer));
  if (size == 0) return false;

  File stateFile = SD.open(RECORD_STATE_PATH, FILE_WRITE);
  if (!stateFile) return false;
  const size_t written = stateFile.write(reinterpret_cast<const uint8_t*>(buffer), size);
  stateFile.flush();
  stateFile.close();
  if (written != size) return false;
  return true;
}

bool Storage::persistRecordState() {
  if (!ready_ || !recordStateLoaded_) return false;
  if (!saveRecordState()) {
    if (!recordPersistFailing_) SZ_LOGEF("SD rekord: zapis stanu nieudany — ponowie przy kolejnym sync/close");
    recordPersistFailing_ = true;
    recordDirty_ = true;
    return false;
  }
  if (recordPersistFailing_) SZ_LOGIF("SD rekord: zapis stanu odzyskany");
  recordPersistFailing_ = false;
  recordDirty_ = false;
  recordLastSaveMs_ = millis();
  return true;
}

core::RecordUpdate Storage::updateRecord(float kmh, const char* timestamp, unsigned long nowMs) {
  core::RecordUpdate update;
  if (!recordReady()) return update;
  update = recordTracker_.update(kmh, timestamp, nowMs);
  if (!update.changed) return update;
  recordDirty_ = true;

  // Zapis natychmiast przy sygnale; pozostałe wzrosty maksimum grupujemy do
  // okresowego flush/close, aby nie blokować SD na każdej próbce GNSS.
  const bool periodicSaveDue =
      static_cast<unsigned long>(nowMs - recordLastSaveMs_) >= SZ_SD_COMMIT_MS;
  if ((update.signal || periodicSaveDue) && !persistRecordState()) update.signal = false;
  return update;
}

void Storage::beginRecordSync() {
  if (!recordStateLoaded_) return;
  recordTracker_.beginSync();
  recordDirty_ = true;
  // ROTATE ma szybko odpowiedzieć na CTRL; syncActive może poczekać na zwykły
  // commit SD, close przed START_FILE albo trwałą odpowiedź PWA.
}

bool Storage::applyPwaRecord(uint16_t confirmedTenthsKmh, const char* analyzedThrough) {
  if (!ready_ || !recordStateLoaded_ ||
      !recordTracker_.reconcilePwaRecord(confirmedTenthsKmh, analyzedThrough)) {
    return false;
  }
  recordDirty_ = true;
  return persistRecordState();
}

bool Storage::openLog(const String& stamp) {
  // Bez poprawnego czasu GNSS nie ma jak nazwać pliku — nie logujemy.
  if (!ready_ || !stamp.length()) return false;
  ensureFreeSpace();
  char name[32];
  snprintf(name, sizeof(name), "/%s.csv", stamp.c_str());
  currentName_ = String(name);
  logFile = SD.open(currentName_, FILE_APPEND);
  health_.openAttempt(static_cast<bool>(logFile), millis());
  if (!logFile) {
    SZ_LOGEF("SD open fail %s", currentName_.c_str());
    return false;
  }
  logBytes_ = logFile.size();
  if (logBytes_ == 0) logBytes_ += logFile.println(SZ_CSV_HEADER);
  logDirty_ = true;
  fileOpen_ = true;
  metaWritten_ = false;  // nowy plik: .meta dopiero po potwierdzonym ruchu
  restWritten_ = false;
  if (!rotation_.armed) rotation_.beginCandidate(millis());  // start: 120 s od otwarcia pliku
  SZ_LOGIF("SD open %s", currentName_.c_str());
  return true;
}

bool Storage::writeSample(const String& utc, double lat, double lon, float kmh, float altGps,
                          float hdg, float altBaro, const GnssSampleQuality& quality) {
  if (!ready_ || !fileOpen_) return false;
  core::CsvQuality q{};
  q.fixValid = quality.fixValid;
  q.fixAgeValid = quality.fixAgeValid;
  q.fixAgeMs = quality.fixAgeMs;
  q.satellitesValid = quality.satellitesValid;
  q.satellites = quality.satellites;
  q.satellitesAgeValid = quality.satellitesAgeValid;
  q.satellitesAgeMs = quality.satellitesAgeMs;
  q.hdopValid = quality.hdopValid;
  q.hdop = quality.hdop;
  q.hdopAgeValid = quality.hdopAgeValid;
  q.hdopAgeMs = quality.hdopAgeMs;

  char line[256];
  core::csvLine(line, sizeof(line), utc.c_str(), lat, lon, kmh, altGps, hdg, altBaro, q);
  size_t want = strlen(line) + 2;  // println dopisuje CRLF
  size_t got = logFile.println(line);
  if (got != want) {
    writeErrors_++;
    if (writeErrors_ == 1 || (writeErrors_ % 50) == 0) {
      SZ_LOGEF("SD write error #%lu (got=%u want=%u)", (unsigned long)writeErrors_,
               (unsigned)got, (unsigned)want);
    }
    // Uchwyt po błędzie jest niepewny: domykamy go, a pętla otworzy nowy plik.
    close();
    health_.writeFailed();
    return false;
  }
  logBytes_ += got;
  logDirty_ = true;
  return true;
}

void Storage::sync() {
  // File::flush() = fflush + fsync; fsync na VFS FAT (vfs_fat_fsync) woła
  // FATFS f_sync, czyli domyka wpis katalogowy i FAT na karcie. Sam flush
  // wystarcza — okresowe close()+open() nic nie dodaje poza ponownym
  // przejściem łańcucha FAT przy następnym dopisaniu (koszt rośnie z plikiem).
  if (!ready_) return;
  if (recordStateLoaded_ && recordDirty_) persistRecordState();
  if (!fileOpen_) return;
  uint32_t t0 = millis();
  const bool stored = flushAndVerify();
  uint32_t dt = millis() - t0;
  if (dt > syncMaxMs_) syncMaxMs_ = dt;
  if (dt >= SZ_SD_SYNC_WARN_MS) SZ_LOGWF("SD sync wolny %lums", (unsigned long)dt);
  if (!stored) close();  // nowy plik przy kolejnej próbce, najwyżej co SZ_SD_RETRY_MS
}

bool Storage::flushAndVerify() {
  // File::flush() nie zwraca błędu, więc pełną albo wyjętą kartę widać dopiero
  // po rozmiarze pliku odczytanym z karty (size() po zapisie woła stat).
  logFile.flush();
  if (!logDirty_) return !health_.fault();
  const size_t onCard = logFile.size();
  const bool ok = onCard == logBytes_;
  if (!ok) {
    SZ_LOGEF("SD zapis niepotwierdzony %s (karta=%lu oczekiwano=%lu)", currentName_.c_str(),
             (unsigned long)onCard, (unsigned long)logBytes_);
  }
  health_.verified(ok);
  logDirty_ = false;
  return ok;
}

void Storage::close() {
  if (fileOpen_) {
    flushAndVerify();
    logFile.close();
    fileOpen_ = false;
    metaWritten_ = false;
    restWritten_ = false;
  }
  if (ready_ && recordStateLoaded_ && recordDirty_) persistRecordState();
}

void Storage::rotateForSync() {
  close();
}

void Storage::updateFileRotation(float kmh, bool fixValid) {
  const core::RotationConfig config{SZ_ROLL_STOP_BELOW_KMH, SZ_ROLL_REARM_ABOVE_KMH, SZ_ROLL_HOLD_MS,
                                    SZ_ROLL_STOP_CONFIRM_MS};
  const core::RotationEvent event = rotation_.update(kmh, fixValid, millis(), config);
  if (event == core::RotationEvent::Roll) {
    SZ_LOGIF("SD rolka (postoj) zamyka %s", currentName_.c_str());
    close();  // main otworzy nowy plik przy kolejnej próbce
  } else if (event == core::RotationEvent::StopConfirmed) {
    SZ_LOGIF("SD postoj potwierdzony %s", currentName_.c_str());
  } else if (event == core::RotationEvent::RearmAfterStop) {
    SZ_LOGIF("SD postoj konczy %s", currentName_.c_str());
    close();  // plik postojowy zostaje bez .meta; main otworzy świeży plik jazdy
  }
}

void Storage::ensureMeta() {
  // Warunek: otwarty plik + potwierdzony ruch (uzbrojenie rolki) + brak .meta.
  // Plik potwierdzonego postoju nigdy nie dostaje .meta, nawet jeśli w tej
  // samej iteracji rolka właśnie się uzbroiła (RearmAfterStop zamyka go).
  if (!ready_ || !fileOpen_ || !rotation_.armed || rotation_.parked || metaWritten_) return;
  String p = currentName_;
  if (!p.startsWith("/")) p = "/" + p;
  String metaPath = p + SZ_CSV_META_SUFFIX;
  File m = SD.open(metaPath, FILE_WRITE);
  if (!m) {
    SZ_LOGEF("SD meta open fail %s", metaPath.c_str());
    return;
  }
  m.printf("v=1\ncsv=%s\n", currentName_.c_str());
  m.flush();
  m.close();
  metaWritten_ = true;
  SZ_LOGIF("SD meta %s", metaPath.c_str());
}

void Storage::ensureRest() {
  if (!ready_ || !fileOpen_ || !rotation_.parked || metaWritten_ || restWritten_) return;
  String p = currentName_;
  if (!p.startsWith("/")) p = "/" + p;
  String restPath = p + SZ_CSV_REST_SUFFIX;
  File r = SD.open(restPath, FILE_WRITE);
  if (!r) {
    SZ_LOGEF("SD rest open fail %s", restPath.c_str());
    return;
  }
  r.printf("v=1\ncsv=%s\n", currentName_.c_str());
  r.flush();
  r.close();
  restWritten_ = true;
  SZ_LOGIF("SD rest %s", restPath.c_str());
}

uint32_t Storage::countCsv() const {
  if (!ready_) return 0;
  // Widoczny dla PWA = CSV z plikiem ".meta". Iterujemy katalog TANIO
  // (opendir/readdir), bez otwierania plików. `openNextFile()` konstruuje
  // `VFSFileImpl`, którego konstruktor woła `fopen()`; FatFs rozwiązuje nazwę
  // liniowo w katalogu, więc dla n wpisów koszt rośnie ~O(n^2) i skan blokuje
  // pętlę na sekundy (nawet jeśli nie potrzebujemy treści pliku).
  DIR* dir = opendir(SZ_SD_MOUNT);
  if (!dir) return 0;
  uint32_t count = 0;
  struct dirent* ent;
  char base[sizeof(StorageEntry::name)];
  while ((ent = readdir(dir)) != nullptr) {
    // DT_UNKNOWN nie jest błędem (nie każdy VFS wypełnia d_type); filtrujemy
    // po sufiksie, więc katalogi i tak odpadają.
    if (ent->d_type == DT_DIR) continue;
    if (core::csvNameFromMeta(ent->d_name, SZ_CSV_META_SUFFIX, base, sizeof(base))) count++;
  }
  closedir(dir);
  return count;
}

uint32_t Storage::listCsv(const String& since, uint32_t maxCount, StorageEntry* out) const {
  if (!ready_ || maxCount == 0) return 0;
  // JEDEN tani przebieg katalogu (opendir/readdir, bez otwierania plików).
  // Widoczność = obecność pliku ".meta"; nazwę CSV odtwarzamy z nazwy ".meta",
  // więc nie ma drugiego przebiegu ani SD.exists() na każdym CSV. Dawne
  // openNextFile() otwierało każdy wpis (fopen -> liniowe szukanie w FatFs),
  // co dawało ~O(n^2) i LIST ~1,6 s. Bufor wynikowy ogranicza się do maxCount
  // wpisów, więc znikają też ~10 KB statycznych tablic.
  DIR* dir = opendir(SZ_SD_MOUNT);
  if (!dir) return 0;
  uint32_t count = 0;
  struct dirent* ent;
  char base[sizeof(StorageEntry::name)];
  while ((ent = readdir(dir)) != nullptr) {
    if (ent->d_type == DT_DIR) continue;
    if (!core::csvNameFromMeta(ent->d_name, SZ_CSV_META_SUFFIX, base, sizeof(base))) continue;
    if (!(String(base) > since)) continue;
    // Wstaw do posortowanego bufora (rosnąco), zachowując maxCount NAJSTARSZYCH.
    count = (uint32_t)core::listInsert(out, count, maxCount, base, 0);
  }
  closedir(dir);

  // Rozmiar tylko dla <= maxCount wybranych wpisów (stat nie czyta danych
  // pliku). Wpis ".meta" bez pary CSV wypada — jak w dawnym przecięciu zbiorów.
  uint32_t kept = 0;
  for (uint32_t i = 0; i < count; i++) {
    String p = SZ_SD_MOUNT "/";
    p += out[i].name;
    struct stat st;
    if (stat(p.c_str(), &st) == 0 && !S_ISDIR(st.st_mode)) {
      if (kept != i) out[kept] = out[i];
      out[kept].size = (unsigned long)st.st_size;
      kept++;
    }
  }
  return kept;
}

bool Storage::openRead(const String& name) {
  closeRead();
  if (!ready_) return false;
  readError_ = false;
  String p = name;
  p.trim();
  if (!p.startsWith("/")) p = "/" + p;
  readFile = SD.open(p, FILE_READ);
  if (!readFile || readFile.isDirectory()) {
    closeRead();
    return false;
  }
  // Bufor stdio 512 B wymusza odczyt pojedynczych sektorów (CMD17). Domyślny
  // bufor 4096 B sprawia, że FatFs scala odczyt w multi-sektorowy transfer
  // (CMD18, disk_read z count>1), który na tej karcie/złączu zawodzi: pliki
  // >= 1 KB zwracały read=0, a <=1 KB (jeden sektor na raz) czytały się.
  readFile.setBufferSize(512);
  readSize_ = readFile.size();
  readOpen_ = true;
  readName_ = p;
  SZ_LOGIF("SD openRead %s size=%lu pos=%lu", p.c_str(), (unsigned long)readSize_,
           (unsigned long)readFile.position());
  readFile.seek(0);  // size() może przestawić pozycję VFS na koniec
  return true;
}

size_t Storage::readBytes(uint8_t* buf, size_t maxLen) {
  if (!ready_ || !readOpen_) {
    SZ_LOGW("SD readBytes bez otwartego pliku");
    return 0;
  }
  size_t pos = readFile.position();
  size_t n = readFile.read(buf, maxLen);
  if (n == 0 && pos < readSize_) {
    // Realny błąd odczytu (nie normalny EOF na końcu pliku).
    readError_ = true;
    File probe = SD.open(readName_, FILE_READ);
    uint8_t one = 0;
    size_t pn = probe ? probe.read(&one, 1) : 0;
    SZ_LOGEF("SD read=0 pos=%lu size=%lu fileOpen=%d log=%s probe=%d pn=%lu",
             (unsigned long)pos, (unsigned long)readSize_, fileOpen_ ? 1 : 0,
             currentName_.c_str(), probe ? 1 : 0, (unsigned long)pn);
    if (probe) probe.close();
    File root = SD.open("/");
    if (root) {
      int tested = 0;
      while (tested < 3) {
        File f = root.openNextFile();
        if (!f) break;
        if (!f.isDirectory()) {
          String n2 = String(f.name());
          if (n2.endsWith(".csv") || n2.endsWith(".CSV")) {
            uint8_t b2 = 0;
            size_t r2 = f.read(&b2, 1);
            SZ_LOGWF("SD probe2 %s size=%lu read1=%lu", n2.c_str(),
                     (unsigned long)f.size(), (unsigned long)r2);
            tested++;
          }
        }
        f.close();
      }
      root.close();
    }
  }
  return n;
}

void Storage::closeRead() {
  if (readOpen_) {
    SZ_LOGIF("SD closeRead size=%lu", (unsigned long)readSize_);
    readFile.close();
    readOpen_ = false;
  }
  readSize_ = 0;
}

bool Storage::canOpenLog() const {
  return health_.canOpen(millis(), SZ_SD_RETRY_MS);
}

namespace {
class SdCard : public core::SdCleanupPort {
 public:
  uint64_t freeBytes() override {
    const uint64_t total = SD.totalBytes();
    // 0 = błąd odczytu karty, a nie brak miejsca: wtedy niczego nie kasujemy.
    if (total == 0) return UINT64_MAX;
    return total - SD.usedBytes();
  }

  // Tani przebieg readdir, bez otwierania każdego wpisu.
  size_t listOldest(core::ListEntry* out, size_t maxCount) override {
    DIR* dir = opendir(SZ_SD_MOUNT);
    if (!dir) return 0;
    size_t count = 0;
    struct dirent* ent;
    while ((ent = readdir(dir)) != nullptr) {
      if (ent->d_type == DT_DIR || !core::isRecordingName(ent->d_name)) continue;
      count = core::listInsert(out, count, maxCount, ent->d_name, 0);
    }
    closedir(dir);
    return count;
  }

  bool remove(const char* path) override { return SD.remove(path); }
};
}  // namespace

void Storage::ensureFreeSpace() {
  // W trakcie transferu BLE nie kasujemy: najstarszy plik może być właśnie
  // wysyłany, a przebieg katalogu zjada zegar ACK. Zapas 4 MiB na to wystarcza.
  if (!ready_ || readOpen_) return;
  SdCard card;
  const core::SdCleanupResult result =
      core::sdCleanup(card, SZ_SD_MIN_FREE_BYTES, SZ_CSV_META_SUFFIX, SZ_CSV_REST_SUFFIX);
  if (result.removed > 0) {
    SZ_LOGWF("SD FIFO skasowano najstarsze nagrania: %lu", (unsigned long)result.removed);
  }
  if (!result.enough) {
    SZ_LOGEF("SD FIFO: nadal malo miejsca (nieudane kasowania: %lu)", (unsigned long)result.failed);
  }
}
