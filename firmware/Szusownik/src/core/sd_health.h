#pragma once

// Czysty stan "czy nagranie naprawdę trafia na kartę" — źródło komunikatu
// "BLAD SD" na OLED. Awarię kasuje dopiero potwierdzony zapis, a nie samo
// otwarcie pliku, więc komunikat nie miga przy karcie, na którą nie da się pisać.

namespace core {

class SdHealth {
 public:
  void mounted(bool ok) { mounted_ = ok; }
  void openAttempt(bool ok, unsigned long nowMs) {
    lastAttemptMs_ = nowMs;
    attempted_ = true;
    if (!ok) failing_ = true;
  }
  void writeFailed() { failing_ = true; }
  // Wynik porównania rozmiaru pliku na karcie z liczbą zapisanych bajtów.
  void verified(bool ok) { failing_ = !ok; }

  bool fault() const { return !mounted_ || failing_; }
  // Przy awarii nowy plik próbujemy otworzyć najwyżej co retryMs, żeby
  // zepsuta karta nie blokowała pętli przy każdej próbce GNSS.
  bool canOpen(unsigned long nowMs, unsigned long retryMs) const {
    if (!mounted_) return false;
    return !failing_ || !attempted_ || nowMs - lastAttemptMs_ >= retryMs;
  }

 private:
  bool mounted_ = false;
  bool failing_ = false;
  bool attempted_ = false;
  unsigned long lastAttemptMs_ = 0;
};

}  // namespace core
