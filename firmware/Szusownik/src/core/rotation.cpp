#include "rotation.h"

namespace core {

void RotationState::beginCandidate(unsigned long now) {
  if (armed || parked || candidateTiming) return;
  candidateTiming = true;
  candidateSince = now;
}

RotationEvent RotationState::update(float kmh, bool fixValid, unsigned long now,
                                    const RotationConfig& config) {
  // Licznik kandydata działa niezależnie od fixa: długi brak fixa po rolce
  // też nie może zostawić pliku na zawsze bez znacznika. Sprawdzamy go przed
  // uzbrojeniem, żeby ruch po >= stopConfirmMs nie zamaskował potwierdzonego
  // postoju (realna pętla woła update co iterację, więc próg zadziała na czas).
  if (!armed && !parked && candidateTiming && now - candidateSince >= config.stopConfirmMs) {
    candidateTiming = false;
    parked = true;
    return RotationEvent::StopConfirmed;
  }

  // Bez poprawnego fixa nie znamy prędkości (przy braku fixa kmh = 0), więc nie
  // rolujemy — inaczej zanik fixa w ruchu fałszywie ciąłby przejazd.
  if (!fixValid) {
    stoppedTiming = false;
    movingTiming = false;
    return RotationEvent::None;
  }
  if (kmh < config.stopBelowKmh) {
    movingTiming = false;
    if (!stoppedTiming) {
      stoppedSince = now;
      stoppedTiming = true;
    }
    if (armed && now - stoppedSince >= config.holdMs) {
      armed = false;
      parked = false;
      stoppedTiming = false;
      candidateTiming = true;
      candidateSince = now;  // 120 s liczymy od rolki
      return RotationEvent::Roll;
    }
  } else if (kmh > config.rearmAboveKmh) {
    stoppedTiming = false;
    if (!movingTiming) {
      movingSince = now;
      movingTiming = true;
    }
    if (!armed && now - movingSince >= config.holdMs) {
      armed = true;
      movingTiming = false;
      candidateTiming = false;
      if (parked) {
        parked = false;
        return RotationEvent::RearmAfterStop;
      }
    }
  } else {
    // Strefa histerezy: ani bezruch, ani uzbrajający ruch — zeruj liczniki,
    // ale nie zmieniaj stanu uzbrojenia.
    stoppedTiming = false;
    movingTiming = false;
  }
  return RotationEvent::None;
}

}  // namespace core
