#include "gnss.h"
#include "../config/pins.h"
#include "../config/config.h"
#include "../config/log.h"
#include "../core/gnss_rate.h"

bool Gnss::begin(long baud) {
  baud_ = baud;
  Serial0.begin(baud_, SERIAL_8N1, PIN_GNSS_RX, PIN_GNSS_TX);
  SZ_LOGIF("GNSS UART0 %ld 8N1 (RX=GPIO%d TX=GPIO%d), czekam na dane...", baud_,
           PIN_GNSS_RX, PIN_GNSS_TX);
  return true;
}

void Gnss::poll() {
  // Każdy bajt idzie do obu parserów: NMEA (pomiary) i UBX (potwierdzenia
  // komend). Czekanie na ACK nie może zjadać pomiarów ani zatrzymywać pętli.
  while (Serial0.available()) {
    const uint8_t b = (uint8_t)Serial0.read();
    gps_.encode((char)b);
    ubxFeed(b);
  }
  if (ack_ == Ack::Waiting && millis() - ackSentMs_ >= UBX_ACK_TIMEOUT_MS) {
    SZ_LOGWF("GNSS UBX ACK-TIMEOUT (0x%02X/0x%02X)", ackCls_, ackId_);
    ack_ = Ack::Failed;
    ubxFails_++;
  }
  if (configured_ && ack_ == Ack::Failed) {
    ack_ = Ack::None;
    SZ_LOGW("GNSS zmiana meas rate NIEUDANA (logowanie dalej po staremu)");
  }
  // Wyzwalaczem jest commit RMC: TinyGPS++ commituje tam jednocześnie pozycję
  // i prędkość (VTG nie jest parsowane), więc para jest spójna z jednej epoki.
  // Odczyt speedKmh() konsumuje flagę isUpdated (jednorazowa).
  if (gps_.speed.isUpdated()) {
    float kmh = speedKmh();
    newSample_ = true;
    updateAdaptiveRate(kmh);
  }
}

bool Gnss::consumeNewSample() {
  bool s = newSample_;
  newSample_ = false;
  return s;
}

// Jeden krok automatu na wywołanie; nigdy nie czeka. Bajty odbiera poll().
void Gnss::maintain(unsigned long nowMs) {
  switch (step_) {
    case Step::Idle:
      if (configured_ || nowMs - lastAttempt_ < 5000) return;
      lastAttempt_ = nowMs;
      SZ_LOGI("GNSS proba konfiguracji, krok 1/5 - czekam na NMEA @9600...");
      waitForData(Step::Data9600, nowMs);
      return;

    case Step::Data9600:
      if (dataFlows()) {
        SZ_LOGI("GNSS dane @9600 OK, krok 2/5 - CFG-RATE 2000ms (spoczynek 0.5Hz)...");
        ubxSetRate(2000);
        step_ = Step::RateAck;
      } else if (nowMs - stepMs_ >= DATA_TIMEOUT_MS) {
        // Moduł mógł wstać z ZAPISANĄ konfiguracją (115200) po poprzednim restarcie.
        SZ_LOGI("GNSS brak danych @9600 - probuje @115200 (zapisana konfiguracja?)...");
        setHostBaud(115200);
        waitForData(Step::Data115200, nowMs);
      }
      return;

    case Step::Data115200:
      if (dataFlows()) {
        SZ_LOGI("GNSS modul ma zapisana konfiguracje, przejmuje @115200");
        finishConfigure();
      } else if (nowMs - stepMs_ >= DATA_TIMEOUT_MS) {
        SZ_LOGE("GNSS BRAK DANYCH @9600 i @115200. Sprawdz: TX modulu->GPIO44, "
                "RX modulu->GPIO43, VCC 3V3, GND.");
        abortConfigure();
      }
      return;

    case Step::RateAck:
      if (ack_ == Ack::Waiting) return;
      if (ack_ != Ack::Ok) return abortConfigure();
      SZ_LOGI("GNSS krok 3/5 - CFG-PRT 115200...");
      ubxSetUart(115200);
      step_ = Step::UartAck;
      return;

    case Step::UartAck:
      if (ack_ == Ack::Waiting) return;
      if (ack_ != Ack::Ok) return abortConfigure();
      stepMs_ = nowMs;
      step_ = Step::UartSettle;
      return;

    case Step::UartSettle:
      if (nowMs - stepMs_ < UART_SETTLE_MS) return;  // odbiornik przełącza UART
      setHostBaud(115200);
      SZ_LOGI("GNSS krok 4/5 - weryfikacja danych @115200...");
      waitForData(Step::Verify, nowMs);
      return;

    case Step::Verify:
      if (dataFlows()) {
        SZ_LOGI("GNSS krok 5/5 - CFG-CFG zapis do flash...");
        ubxSave();
        step_ = Step::SaveAck;
      } else if (nowMs - stepMs_ >= DATA_TIMEOUT_MS) {
        SZ_LOGW("GNSS BRAK DANYCH @115200 - wracam na 9600");
        abortConfigure();
      }
      return;

    case Step::SaveAck:
      if (ack_ == Ack::Waiting) return;
      if (ack_ != Ack::Ok) SZ_LOGW("GNSS zapis WARN - jade dalej, konfiguracja w RAM");
      finishConfigure();
      return;
  }
}

bool Gnss::hasFix() {
  if (!gps_.location.isValid()) return false;
  // Próg wieku fixa skalowany do meas rate: w spoczynku fix przychodzi co 2 s,
  // sztywne 2000 ms powodowałoby migotanie fix/działa.
  unsigned long maxAge = logIntervalMs_ * 3 + 1500;
  if (gps_.location.age() > maxAge) return false;
  if (!gps_.satellites.isValid() || gps_.satellites.value() < 3) return false;
  return true;
}

GnssSampleQuality Gnss::sampleQuality() {
  GnssSampleQuality quality;
  quality.fixValid = hasFix();
  quality.fixAgeValid = gps_.location.isValid();
  if (quality.fixAgeValid) quality.fixAgeMs = gps_.location.age();

  quality.satellitesValid = gps_.satellites.isValid();
  if (quality.satellitesValid) {
    quality.satellites = gps_.satellites.value();
    quality.satellitesAgeValid = true;
    quality.satellitesAgeMs = gps_.satellites.age();
  }

  quality.hdopValid = gps_.hdop.isValid();
  if (quality.hdopValid) {
    quality.hdop = (float)gps_.hdop.hdop();
    quality.hdopAgeValid = true;
    quality.hdopAgeMs = gps_.hdop.age();
  }
  return quality;
}

float Gnss::speedKmh() {
  if (!gps_.speed.isValid()) return 0.0f;
  return (float)gps_.speed.kmph();  // Doppler, liczony przez odbiornik
}

double Gnss::lat() { return gps_.location.isValid() ? gps_.location.lat() : 0.0; }
double Gnss::lon() { return gps_.location.isValid() ? gps_.location.lng() : 0.0; }
float Gnss::altM() { return gps_.altitude.isValid() ? (float)gps_.altitude.meters() : 0.0f; }
float Gnss::headingDeg() { return gps_.course.isValid() ? (float)gps_.course.deg() : 0.0f; }
uint32_t Gnss::sats() { return gps_.satellites.isValid() ? gps_.satellites.value() : 0; }
bool Gnss::timeValid() { return gps_.date.isValid() && gps_.time.isValid(); }

bool Gnss::utcTime(int& hour, int& minute, int& second) {
  if (!timeValid()) return false;
  hour = gps_.time.hour();
  minute = gps_.time.minute();
  second = gps_.time.second();
  return true;
}

String Gnss::utcStamp() {
  if (!timeValid()) return String("");
  char b[20];
  snprintf(b, sizeof(b), "%04d%02d%02d_%02d%02d%02d", gps_.date.year(), gps_.date.month(),
           gps_.date.day(), gps_.time.hour(), gps_.time.minute(), gps_.time.second());
  return String(b);
}

String Gnss::csvStamp() {
  if (!timeValid()) return String("");
  // NMEA podaje czas z dokładnością do sekundy, a logujemy do 10 Hz — dokładamy
  // milisekundy z zegara ESP32 zakotwiczone w sekundach GPS (re-anchor przy każdej
  // zmianie sekundy). Daje to monotoniczny czas i poprawne odstępy między próbkami.
  unsigned long now = millis();
  uint8_t sec = gps_.time.second();
  if ((int)sec != lastStampSec_) {
    lastStampSec_ = (int)sec;
    stampSecAnchorMs_ = now;
  }
  unsigned long sub = now - stampSecAnchorMs_;
  if (sub > 999) sub = 999;  // ochrona przy nieświeżym czasie (brak nowej sekundy)
  char b[32];
  snprintf(b, sizeof(b), "%04d-%02d-%02dT%02d:%02d:%02d.%03luZ", gps_.date.year(),
           gps_.date.month(), gps_.date.day(), gps_.time.hour(), gps_.time.minute(), sec, sub);
  return String(b);
}

float Gnss::hdop() {
  return gps_.hdop.isValid() ? (float)gps_.hdop.hdop() : 0.0f;
}

unsigned long Gnss::locationAgeMs() const {
  return gps_.location.isValid() ? gps_.location.age() : 0UL;
}

int Gnss::bandOf(float kmh) { return core::gnssBandOf(kmh); }

unsigned long Gnss::bandIntervalMs(int band) { return core::gnssBandIntervalMs(band); }

void Gnss::updateAdaptiveRate(float kmh) {
  int want = core::gnssNextBand(band_, kmh, SZ_HYST_KMH);
  if (want < 0) return;  // bez zmiany pasma (albo histereza jeszcze trzyma)
  band_ = want;
  rateHz_ = core::gnssBandRateHz(band_);
  logIntervalMs_ = core::gnssBandIntervalMs(band_);
  SZ_LOGIF("GNSS pasmo -> b%d, interwal %lums", band_, logIntervalMs_);
  if (configured_) ubxSetRate((uint16_t)logIntervalMs_);
}

// ---------- autokonfiguracja ----------

void Gnss::waitForData(Step step, unsigned long nowMs) {
  step_ = step;
  stepMs_ = nowMs;
  stepChars_ = gps_.charsProcessed();
}

bool Gnss::dataFlows() const { return gps_.charsProcessed() - stepChars_ > 100; }

void Gnss::setHostBaud(long baud) {
  Serial0.flush();
  Serial0.updateBaudRate(baud);
  baud_ = baud;
  SZ_LOGIF("GNSS host UART -> %ld", baud);
}

void Gnss::abortConfigure() {
  ack_ = Ack::None;
  step_ = Step::Idle;
  if (baud_ != 9600) setHostBaud(9600);
}

void Gnss::finishConfigure() {
  ack_ = Ack::None;
  step_ = Step::Idle;
  configured_ = true;
  // W trakcie konfiguracji pomiary płyną, więc pasmo mogło się już zmienić;
  // przejęty moduł może mieć też inną częstotliwość niż spoczynkowa.
  ubxSetRate((uint16_t)logIntervalMs_);
  SZ_LOGIF("GNSS KONFIGURACJA OK (baud=%ld, rate=%lums)", baud_, logIntervalMs_);
}

void Gnss::ubxWrite(uint8_t cls, uint8_t id, const uint8_t* pl, uint16_t len) {
  uint8_t ckA = 0, ckB = 0;
  Serial0.write(0xB5);
  Serial0.write(0x62);
  auto out = [&](uint8_t b) {
    Serial0.write(b);
    ckA += b;
    ckB += ckA;
  };
  out(cls);
  out(id);
  out(len & 0xFF);
  out((len >> 8) & 0xFF);
  for (uint16_t i = 0; i < len; i++) out(pl[i]);
  Serial0.write(ckA);
  Serial0.write(ckB);
  ackCls_ = cls;
  ackId_ = id;
  ackSentMs_ = millis();
  ack_ = Ack::Waiting;
  SZ_LOGDF("GNSS UBX tx cls=0x%02X id=0x%02X len=%u ck=%02X%02X", cls, id, len, ckA, ckB);
}

// Parser ramek UBX, bajt po bajcie; interesują nas tylko ACK-ACK i ACK-NAK
// na ostatnio wysłaną komendę.
void Gnss::ubxFeed(uint8_t b) {
  UbxRx& rx = ubxRx_;
  if (rx.pos >= 2 && rx.pos < 6u + rx.len) {  // suma: klasa, id, długość, dane
    rx.ckA += b;
    rx.ckB += rx.ckA;
  }
  switch (rx.pos) {
    case 0:
      if (b == 0xB5) rx.pos = 1;
      return;
    case 1:
      if (b == 0x62) {
        rx = UbxRx();
        rx.pos = 2;
      } else {
        rx.pos = b == 0xB5 ? 1 : 0;
      }
      return;
    case 2: rx.cls = b; break;
    case 3: rx.id = b; break;
    case 4: rx.len = b; break;
    case 5:
      rx.len |= (uint16_t)b << 8;
      if (rx.len > UBX_RX_MAX_LEN) {  // to nie ramka, tylko śmieci
        rx.pos = 0;
        return;
      }
      break;
    default:
      if (rx.pos < 6u + rx.len) {
        const uint16_t index = rx.pos - 6;
        if (index < sizeof(rx.payload)) rx.payload[index] = b;
      } else if (rx.pos == 6u + rx.len) {
        rx.rckA = b;
      } else {
        if (rx.ckA == rx.rckA && rx.ckB == b) ubxHandleFrame();
        rx.pos = 0;
        return;
      }
  }
  rx.pos++;
}

void Gnss::ubxHandleFrame() {
  if (ubxRx_.cls != 0x05 || ubxRx_.len < 2 || ack_ != Ack::Waiting) return;
  if (ubxRx_.payload[0] != ackCls_ || ubxRx_.payload[1] != ackId_) return;
  if (ubxRx_.id == 0x01) {
    SZ_LOGIF("GNSS UBX ACK (0x%02X/0x%02X)", ackCls_, ackId_);
    ack_ = Ack::Ok;
  } else {
    SZ_LOGWF("GNSS UBX NAK (0x%02X/0x%02X)", ackCls_, ackId_);
    ack_ = Ack::Failed;
    ubxFails_++;
  }
}

void Gnss::ubxSetRate(uint16_t measMs) {
  uint8_t pl[6] = {(uint8_t)(measMs & 0xFF), (uint8_t)(measMs >> 8),
                   0x01, 0x00,  // navRate = 1
                   0x01, 0x00};  // timeRef = GPS
  SZ_LOGDF("GNSS CFG-RATE meas=%ums...", measMs);
  ubxWrite(0x06, 0x08, pl, sizeof(pl));
}

void Gnss::ubxSetUart(uint32_t baud) {
  uint8_t pl[20] = {
      0x01, 0x00,  // portID = UART1
      0x00, 0x00,  // txReady
      0xD0, 0x08, 0x00, 0x00,  // mode 8N1
      (uint8_t)(baud & 0xFF), (uint8_t)((baud >> 8) & 0xFF),
      (uint8_t)((baud >> 16) & 0xFF), (uint8_t)((baud >> 24) & 0xFF),
      0x01, 0x00,  // inProtoMask = UBX
      0x03, 0x00,  // outProtoMask = UBX+NMEA
      0x00, 0x00,  // flags
      0x00, 0x00   // reserved
  };
  SZ_LOGDF("GNSS CFG-PRT baud=%lu...", (unsigned long)baud);
  ubxWrite(0x06, 0x00, pl, sizeof(pl));
}

void Gnss::ubxSave() {
  uint8_t pl[12] = {0x00, 0x00, 0x00, 0x00,  // clearMask = nic
                    0x1F, 0x1F, 0x00, 0x00,  // saveMask = wszystko
                    0x00, 0x00, 0x00, 0x00};  // loadMask = nic
  ubxWrite(0x06, 0x09, pl, sizeof(pl));
}
