#include <catch_amalgamated.hpp>

#include "core/rotation.h"

using namespace core;

static const RotationConfig CONFIG{0.3f, 5.0f, 3000, 120000};

TEST_CASE("rotacja: uzbraja sie po potwierdzonym ruchu i domyka po postoju") {
  RotationState state;
  REQUIRE(state.update(10.0f, true, 1000, CONFIG) == RotationEvent::None);  // start ruchu
  REQUIRE_FALSE(state.armed);
  REQUIRE(state.update(10.0f, true, 4000, CONFIG) == RotationEvent::None);  // 3 s ruchu -> uzbrojona
  REQUIRE(state.armed);

  REQUIRE(state.update(0.0f, true, 5000, CONFIG) == RotationEvent::None);  // start postoju
  REQUIRE(state.update(0.0f, true, 8000, CONFIG) == RotationEvent::Roll);  // 3 s postoju -> rolka
  REQUIRE_FALSE(state.armed);
}

TEST_CASE("rotacja: bez poprawnego fixa nie roluje") {
  RotationState state;
  state.armed = true;
  state.stoppedSince = 1000;
  state.stoppedTiming = true;
  REQUIRE(state.update(0.0f, false, 90000, CONFIG) == RotationEvent::None);
  REQUIRE_FALSE(state.stoppedTiming);
  REQUIRE(state.armed);  // uzbrojenie nietkniete
  REQUIRE(state.update(0.0f, true, 91000, CONFIG) == RotationEvent::None);  // postoj liczy sie od nowa
  REQUIRE(state.update(0.0f, true, 93999, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 94000, CONFIG) == RotationEvent::Roll);
}

TEST_CASE("rotacja: strefa histerezy nie uzbraja") {
  RotationState state;
  REQUIRE(state.update(1.0f, true, 0, CONFIG) == RotationEvent::None);  // miedzy 0.3 i 5.0
  REQUIRE(state.update(1.0f, true, 100000, CONFIG) == RotationEvent::None);
  REQUIRE_FALSE(state.armed);
}

TEST_CASE("rotacja: jeden postoj = jedna rolka") {
  RotationState state;
  state.armed = true;
  state.stoppedSince = 1000;
  state.stoppedTiming = true;
  REQUIRE(state.update(0.0f, true, 4000, CONFIG) == RotationEvent::Roll);
  REQUIRE(state.update(0.0f, true, 9000, CONFIG) == RotationEvent::None);  // juz rozbrojona
  REQUIRE(state.update(0.0f, true, 200000, CONFIG) == RotationEvent::StopConfirmed);
  REQUIRE(state.update(0.0f, true, 210000, CONFIG) == RotationEvent::None);  // potwierdzenie tylko raz
}

TEST_CASE("rotacja: progi sa scisle, a warunek trwa pelne 3 sekundy") {
  RotationState state;

  // Dokladnie 5 km/h nie uzbraja. Dopiero >5 km/h rozpoczyna licznik.
  REQUIRE(state.update(5.0f, true, 1000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(5.01f, true, 3999, CONFIG) == RotationEvent::None);
  REQUIRE_FALSE(state.armed);
  REQUIRE(state.update(5.01f, true, 6998, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(5.01f, true, 6999, CONFIG) == RotationEvent::None);
  REQUIRE(state.armed);

  // Dokladnie 0.3 km/h nie rozpoczyna rolki; dopiero <0.3 przez 3 s ja wywoluje.
  REQUIRE(state.update(0.3f, true, 8000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.29f, true, 10999, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.29f, true, 13999, CONFIG) == RotationEvent::Roll);
}

TEST_CASE("rotacja: wejscie w strefe histerezy zeruje licznik postoju") {
  RotationState state;
  state.armed = true;

  REQUIRE(state.update(0.0f, true, 1000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.3f, true, 2500, CONFIG) == RotationEvent::None);  // warunek postoju przerwany
  REQUIRE(state.update(0.0f, true, 3999, CONFIG) == RotationEvent::None);  // nowy licznik
  REQUIRE(state.update(0.0f, true, 6998, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 6999, CONFIG) == RotationEvent::Roll);
}

TEST_CASE("rotacja: utrata fixa zerowa licznik uzbrajania") {
  RotationState state;

  REQUIRE(state.update(6.0f, true, 1000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, false, 2500, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(6.0f, true, 3999, CONFIG) == RotationEvent::None);  // nowy licznik ruchu
  REQUIRE(state.update(6.0f, true, 6998, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(6.0f, true, 6999, CONFIG) == RotationEvent::None);
  REQUIRE(state.armed);
}

TEST_CASE("rotacja: timer poprawnie startuje przy millis rownym zero") {
  RotationState state;
  state.armed = true;

  REQUIRE(state.update(0.0f, true, 0, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 2999, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 3000, CONFIG) == RotationEvent::Roll);

  RotationState moving;
  REQUIRE(moving.update(6.0f, true, 0, CONFIG) == RotationEvent::None);
  REQUIRE(moving.update(6.0f, true, 2999, CONFIG) == RotationEvent::None);
  REQUIRE(moving.update(6.0f, true, 3000, CONFIG) == RotationEvent::None);
  REQUIRE(moving.armed);
}

TEST_CASE("rotacja: kolejny postoj roluje dopiero po ponownym uzbrojeniu") {
  RotationState state;
  state.armed = true;

  REQUIRE(state.update(0.0f, true, 1000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 4000, CONFIG) == RotationEvent::Roll);
  REQUIRE(state.update(0.0f, true, 5000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(6.0f, true, 6000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(6.0f, true, 9000, CONFIG) == RotationEvent::None);
  REQUIRE(state.armed);
  REQUIRE(state.update(0.0f, true, 10000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 13000, CONFIG) == RotationEvent::Roll);
}

TEST_CASE("rotacja: krotki postoj (<120 s) nie tworzy pliku postojowego") {
  RotationState state;
  state.armed = true;

  REQUIRE(state.update(0.0f, true, 1000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 4000, CONFIG) == RotationEvent::Roll);
  REQUIRE(state.update(0.0f, true, 100000, CONFIG) == RotationEvent::None);
  REQUIRE_FALSE(state.parked);

  // Ruch przed uplywem 120 s: zwykle uzbrojenie, bez zamykania pliku.
  REQUIRE(state.update(6.0f, true, 103000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(6.0f, true, 105999, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(6.0f, true, 106000, CONFIG) == RotationEvent::None);
  REQUIRE(state.armed);
  REQUIRE_FALSE(state.parked);
  // Po uzbrojeniu stary licznik kandydata (minąłby o 124000) juz nie dziala.
  REQUIRE(state.update(6.0f, true, 200000, CONFIG) == RotationEvent::None);
  REQUIRE_FALSE(state.parked);
}

TEST_CASE("rotacja: postoj >=120 s potwierdza plik postojowy i zamyka go po powrocie ruchu") {
  RotationState state;
  state.armed = true;

  REQUIRE(state.update(0.0f, true, 1000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 4000, CONFIG) == RotationEvent::Roll);
  REQUIRE(state.update(0.0f, true, 123999, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 124000, CONFIG) == RotationEvent::StopConfirmed);
  REQUIRE(state.parked);
  REQUIRE_FALSE(state.armed);

  // Kolejne wywolania nie powtarzaja zdarzenia i nie roluja ponownie.
  REQUIRE(state.update(0.0f, true, 180000, CONFIG) == RotationEvent::None);

  // Powrot ruchu: po 3 s >5 km/h zamykamy plik postojowy.
  REQUIRE(state.update(6.0f, true, 200000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(6.0f, true, 202999, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(6.0f, true, 203000, CONFIG) == RotationEvent::RearmAfterStop);
  REQUIRE(state.armed);
  REQUIRE_FALSE(state.parked);

  // Nastepny postoj dziala od nowa, ze swiezym licznikiem 120 s.
  REQUIRE(state.update(0.0f, true, 210000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 213000, CONFIG) == RotationEvent::Roll);
  REQUIRE(state.update(0.0f, true, 332999, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 333000, CONFIG) == RotationEvent::StopConfirmed);
}

TEST_CASE("rotacja: potwierdzenie postoju dziala nawet bez fixa") {
  RotationState state;
  state.armed = true;
  REQUIRE(state.update(0.0f, true, 1000, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 4000, CONFIG) == RotationEvent::Roll);

  // Brak fixa zeruje liczniki predkosci, ale nie zatrzymuje zegara kandydata.
  REQUIRE(state.update(0.0f, false, 123999, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, false, 124000, CONFIG) == RotationEvent::StopConfirmed);
  REQUIRE(state.parked);
}

TEST_CASE("rotacja: beginCandidate startuje 120 s od otwarcia pliku i nie resetuje licznika po rolce") {
  RotationState state;
  state.beginCandidate(1000);
  REQUIRE(state.update(0.0f, true, 120999, CONFIG) == RotationEvent::None);
  REQUIRE(state.update(0.0f, true, 121000, CONFIG) == RotationEvent::StopConfirmed);
  REQUIRE(state.parked);

  RotationState afterRoll;
  afterRoll.armed = true;
  REQUIRE(afterRoll.update(0.0f, true, 1000, CONFIG) == RotationEvent::None);
  REQUIRE(afterRoll.update(0.0f, true, 4000, CONFIG) == RotationEvent::Roll);
  afterRoll.beginCandidate(9000);  // otwarcie pliku-kandydata nie przesuwa granicy 120 s od rolki
  REQUIRE(afterRoll.update(0.0f, true, 123999, CONFIG) == RotationEvent::None);
  REQUIRE(afterRoll.update(0.0f, true, 124000, CONFIG) == RotationEvent::StopConfirmed);
}
