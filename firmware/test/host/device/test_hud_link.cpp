// Prawdziwy hud_link.cpp na atrapie ESP-NOW. Test gra rolę odbiornika HudRekaw.
#include <catch_amalgamated.hpp>

#include <vector>

#include "config/config.h"
#include "core/route.h"
#include "link/hud_link.h"
#include <Preferences.h>
#include <esp_now.h>
#include <esp_wifi.h>

namespace {

using Mac = std::vector<uint8_t>;
const Mac HUD = {2, 0, 0, 0, 0, 1};
const Mac OTHER = {2, 0, 0, 0, 0, 2};
const Mac ALL = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

class Rig {
 public:
  HudLink link;
  HudInput in;
  bool present = true;           // HudRekaw w zasięgu (potwierdza unicast)
  bool confirms = true;          // odsyła 'K' (potwierdzenie trasy)
  Mac confirmFrom = HUD;
  std::vector<Mac> pairReplies;  // kto odpowiada na 'P' (prośbę o parowanie)
  std::vector<uint8_t> route;    // złożona trasa
  int routeBursts = 0;
  unsigned long onMs = 0;

  explicit Rig(bool paired = true) {
    fake::resetArduino();
    fake::radio = fake::Radio();
    fake::nvs.clear();
    if (paired) fake::nvs["hudlink/mac"] = HUD;
    in.fix = true;
    in.speedKmh = 42;
    in.latE7 = 469500000;
    in.lonE7 = 110000000;
  }
  void run(unsigned long ms, bool paused = false) {
    for (unsigned long i = 0; i < ms; i++) {
      fake::advance(1);
      answer();
      link.tick(millis(), in, paused);
      if (fake::wifiOn) onMs++;
    }
  }
  int count(char type) const {
    int n = 0;
    for (const auto& p : fake::radio.sent) n += p.data[0] == static_cast<uint8_t>(type);
    return n;
  }

 private:
  void answer() {
    while (!fake::radio.inflight.empty()) {
      const fake::Packet p = fake::radio.inflight.front();
      const bool broadcast = p.to == ALL;
      fake::radio.complete(broadcast || present);
      if (broadcast) {
        for (const Mac& mac : pairReplies) fake::radio.receive(mac, {HUD_PKT_PAIR_RESP, 0});
      } else if (present && p.data[0] == HUD_PKT_ROUTE) {
        collect(p.data);
      }
    }
  }
  void collect(const std::vector<uint8_t>& d) {
    if (d[2] == 0) {
      route.clear();
      routeBursts++;
    }
    route.insert(route.end(), d.begin() + HUD_PKT_ROUTE_HEADER_SIZE, d.end());
    if (confirms && d[2] + 1 == d[3]) {
      fake::radio.receive(confirmFrom,
                          {HUD_PKT_ROUTE_CONFIRM, 0, d[6], d[7], d[8], d[9], 1, 0});
    }
  }
};

std::vector<uint8_t> blob(size_t n) {
  std::vector<uint8_t> v(n);
  for (size_t i = 0; i < n; i++) v[i] = static_cast<uint8_t>(i * 7);
  return v;
}

}  // namespace

TEST_CASE("HUD link: stan leci unicastem co sekunde, a radio glownie spi") {
  Rig rig;
  REQUIRE(rig.link.begin());
  REQUIRE(rig.link.paired());
  rig.run(10000);
  REQUIRE(rig.count(HUD_PKT_STATE) >= 9);
  REQUIRE(rig.count(HUD_PKT_STATE) <= 12);
  for (const auto& p : fake::radio.sent) REQUIRE(p.to == HUD);
  REQUIRE(fake::radio.sent[0].data.size() == HUD_PKT_STATE_SIZE);
  REQUIRE(fake::radio.sent[0].data[2] == 42);
  REQUIRE(fake::wifiChannel == HUD_LINK_CHANNEL);
  REQUIRE(rig.onMs < 500);
}

TEST_CASE("HUD link: nieobecny odbiornik spowalnia nadawanie, powrot je przyspiesza") {
  Rig rig;
  rig.present = false;
  REQUIRE(rig.link.begin());
  rig.run(30000);
  const int away = rig.count(HUD_PKT_STATE);
  REQUIRE(away <= 30000 / HUD_SEND_BACKOFF_MS + 2);
  rig.present = true;
  rig.run(30000);
  REQUIRE(rig.count(HUD_PKT_STATE) - away >= 25);
}

TEST_CASE("HUD link: bez parowania nic nie nadaje") {
  Rig rig(false);
  REQUIRE(rig.link.begin());
  rig.run(10000);
  REQUIRE(fake::radio.sent.empty());
}

TEST_CASE("HUD link: parowanie z jednym odbiornikiem jest zapamietane") {
  Rig rig(false);
  REQUIRE(rig.link.begin());
  rig.pairReplies = {HUD, HUD};  // powtórzona odpowiedź tego samego urządzenia
  rig.link.requestPairing();
  rig.run(1000);
  HudPairResult result;
  REQUIRE(rig.link.takePairResult(result));
  REQUIRE(result == HudPairResult::Ok);
  REQUIRE_FALSE(rig.link.takePairResult(result));  // wynik jest jednorazowy
  REQUIRE(memcmp(rig.link.peerMac(), HUD.data(), 6) == 0);

  HudLink restarted;
  REQUIRE(restarted.begin());
  REQUIRE(restarted.paired());
}

TEST_CASE("HUD link: zero, dwa odbiorniki albo awaria radia nie paruja") {
  HudPairResult result;
  for (const auto& replies : {std::vector<Mac>{}, std::vector<Mac>{HUD, OTHER}}) {
    Rig rig;
    REQUIRE(rig.link.begin());
    rig.pairReplies = replies;
    rig.link.requestPairing();
    rig.run(1000);
    REQUIRE(rig.link.takePairResult(result));
    REQUIRE(result == (replies.empty() ? HudPairResult::None : HudPairResult::TooMany));
    REQUIRE_FALSE(rig.link.paired());
    REQUIRE(fake::nvs.count("hudlink/mac") == 0);
  }
  Rig rig;
  REQUIRE(rig.link.begin());
  fake::radio.failInit = true;
  rig.link.requestPairing();
  rig.run(10);
  REQUIRE(rig.link.takePairResult(result));
  REQUIRE(result == HudPairResult::Error);
}

TEST_CASE("HUD link: trasa dochodzi w calosci i po potwierdzeniu nie jest ponawiana") {
  Rig rig;
  REQUIRE(rig.link.begin());
  rig.run(2000);
  const auto data = blob(950);
  rig.link.setRoute(data.data(), data.size(), 0x1234ABCD);
  rig.run(30000);
  REQUIRE(rig.route == data);
  REQUIRE(rig.routeBursts == 1);

  const auto shorter = blob(120);  // nowa trasa leci od razu
  rig.link.setRoute(shorter.data(), shorter.size(), 0x55);
  rig.run(1000);
  REQUIRE(rig.route == shorter);
}

TEST_CASE("HUD link: bez potwierdzenia trasa jest ponawiana, a stan nadal dochodzi") {
  Rig rig;
  rig.confirms = false;
  REQUIRE(rig.link.begin());
  rig.run(2000);
  const auto data = blob(450);
  rig.link.setRoute(data.data(), data.size(), 0x77);
  rig.run(5000);
  REQUIRE(rig.routeBursts == HUD_ROUTE_MAX_CYCLES);
  const int states = rig.count(HUD_PKT_STATE);
  rig.confirms = true;
  rig.run(20000);
  REQUIRE(rig.routeBursts == HUD_ROUTE_MAX_CYCLES + 1);
  REQUIRE(rig.count(HUD_PKT_STATE) > states);
}

TEST_CASE("HUD link: potwierdzenie z obcego urzadzenia sie nie liczy") {
  Rig rig;
  rig.confirmFrom = OTHER;
  REQUIRE(rig.link.begin());
  rig.run(2000);
  const auto data = blob(100);
  rig.link.setRoute(data.data(), data.size(), 0x77);
  rig.run(5000);
  REQUIRE(rig.routeBursts == HUD_ROUTE_MAX_CYCLES);
}

TEST_CASE("HUD link: transfer BLE wycisza radio, po nim stan wraca od razu") {
  Rig rig;
  REQUIRE(rig.link.begin());
  rig.run(3000);
  const size_t before = fake::radio.sent.size();
  rig.run(10000, true);
  REQUIRE(fake::radio.sent.size() == before);
  REQUIRE_FALSE(fake::wifiOn);
  rig.run(5);
  REQUIRE(fake::radio.sent.size() == before + 1);
}
