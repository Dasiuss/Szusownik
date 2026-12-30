// Prawdziwy link.cpp z HudRekaw na atrapach WiFi i ESP-NOW (ESP8266).
#include <catch_amalgamated.hpp>

#include <string>
#include <vector>

#include "config/config.h"
#include "link/link.h"
#include <ESP8266WiFi.h>
#include <espnow.h>

namespace {

using Bytes = std::vector<uint8_t>;
const Bytes SZUS = {2, 0, 0, 0, 0, 1};
const Bytes OTHER = {2, 0, 0, 0, 0, 2};

// Golden z firmware/test/host/test_route.cpp: 6 punktów, CRC 26EA8EF9.
const Bytes ROUTE = {
    0x01, 0x00, 0x60, 0x00, 0xfc, 0x1b, 0x80, 0x77, 0x8e, 0x06, 0x06, 0x00, 0x02, 0x00,
    0xe4, 0x07, 0x00, 0x00, 0x00, 0x00, 0x98, 0x00, 0x23, 0xff, 0x30, 0x01, 0xd7, 0xfd,
    0xc8, 0x01, 0x8c, 0xfc, 0x30, 0x01, 0xb4, 0xfe, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01,
    0x00, 0x00, 0x22, 0x06, 0x31, 0x01, 0x0c, 0x22, 0x06, 0xe4, 0x07, 0x47, 0x61, 0x69,
    0x73, 0x6c, 0x61, 0x63, 0x68, 0x6b, 0x6f, 0x67, 0x6c, 0xf9, 0x8e, 0xea, 0x26};

struct Rig {
  Link link;
  Rig() {
    fake::resetArduino();
    fake::radio8266 = fake::Radio8266();
    fake::wifi8266 = fake::Wifi8266();
    link.begin();
  }
  void state(const Bytes& from, uint8_t speed) {
    Bytes p(HUD_PKT_STATE_SIZE, 0);
    p[0] = HUD_PKT_STATE;
    p[2] = speed;
    fake::radio8266.receive(from, p);
  }
  void route(const Bytes& blob) {
    Bytes p = {HUD_PKT_ROUTE, 0, 0, 1, static_cast<uint8_t>(blob.size()), 0, 0xf9, 0x8e, 0xea, 0x26};
    p.insert(p.end(), blob.begin(), blob.end());
    fake::radio8266.receive(SZUS, p);
    link.poll();
  }
  void run(unsigned long ms) {
    for (unsigned long i = 0; i < ms; i++) {
      fake::advance(1);
      link.poll();
    }
  }
};

}  // namespace

TEST_CASE("HudRekaw link: niesparowany odpowiada na prosbe o parowanie") {
  Rig rig;
  fake::radio8266.receive(SZUS, {HUD_PKT_PAIR_REQ, 0});
  rig.link.poll();
  REQUIRE(fake::radio8266.sent.size() == 1);
  REQUIRE(fake::radio8266.sent[0].to == SZUS);
  REQUIRE(fake::radio8266.sent[0].data[0] == HUD_PKT_PAIR_RESP);
  REQUIRE_FALSE(rig.link.paired());  // paruje dopiero pierwszy unicast
}

TEST_CASE("HudRekaw link: sparowany odpowiada tylko swojemu Szusownikowi") {
  Rig rig;
  rig.state(SZUS, 50);
  rig.link.poll();
  REQUIRE(rig.link.paired());
  fake::radio8266.sent.clear();
  fake::radio8266.receive(OTHER, {HUD_PKT_PAIR_REQ, 0});
  rig.link.poll();
  REQUIRE(fake::radio8266.sent.empty());
  fake::radio8266.receive(SZUS, {HUD_PKT_PAIR_REQ, 0});
  rig.link.poll();
  REQUIRE(fake::radio8266.sent.size() == 1);
}

TEST_CASE("HudRekaw link: stan jest swiezy do limitu ciszy") {
  Rig rig;
  REQUIRE_FALSE(rig.link.linkFresh());
  rig.state(SZUS, 73);
  REQUIRE(rig.link.takeStateDirty());
  REQUIRE_FALSE(rig.link.takeStateDirty());
  REQUIRE(rig.link.state().speed == 73);
  fake::advance(LINK_TIMEOUT_MS - 1);
  REQUIRE(rig.link.linkFresh());
  fake::advance(1);
  REQUIRE_FALSE(rig.link.linkFresh());
}

TEST_CASE("HudRekaw link: po starcie zglasza pusta trase, po odebraniu jej CRC") {
  Rig rig;
  rig.state(SZUS, 0);
  rig.link.poll();
  REQUIRE(fake::radio8266.sent.back().data ==
          Bytes{HUD_PKT_ROUTE_CONFIRM, 0, 0, 0, 0, 0, 0, 0});
  rig.route(ROUTE);
  REQUIRE(rig.link.routeHasRoute());
  REQUIRE(rig.link.takeRouteDirty());
  REQUIRE(rig.link.route().pointCount == 6);
  REQUIRE(fake::radio8266.sent.back().data ==
          Bytes{HUD_PKT_ROUTE_CONFIRM, 1, 0xf9, 0x8e, 0xea, 0x26, 1, 0});
}

// Znany, nienaprawiony problem: nieudane dekodowanie nadpisuje trasę na ekranie.
// [!shouldfail] zaczerwieni zestaw po naprawie; wtedy trzeba zdjąć znacznik.
TEST_CASE("HudRekaw link: uszkodzona trasa nie psuje poprzedniej", "[!shouldfail]") {
  Rig rig;
  rig.route(ROUTE);
  REQUIRE(rig.link.takeRouteDirty());
  Bytes bad = ROUTE;
  bad[20] ^= 0xFF;
  rig.route(bad);
  REQUIRE_FALSE(rig.link.takeRouteDirty());
  REQUIRE(rig.link.route().valid);
  REQUIRE(rig.link.route().east[1] == 152);
  REQUIRE(rig.link.routeCrc() == 0x26EA8EF9u);
}

TEST_CASE("HudRekaw link: WiFi przechodzi po sieciach, a bez nich wraca na kanal ESP-NOW") {
  Rig rig;
  REQUIRE(fake::wifi8266.attempts == std::vector<std::string>{"siec-a"});
  rig.run(NET_ATTEMPT_TIMEOUT_MS + 2);
  REQUIRE(fake::wifi8266.radioChannel == HUD_LINK_CHANNEL);
  rig.run(NET_SEARCH_INTERVAL_MS + 2);
  REQUIRE(fake::wifi8266.attempts.back() == "siec-b");

  fake::wifi8266.status = WL_CONNECTED;
  fake::wifi8266.channel = 6;
  rig.run(1);
  REQUIRE(rig.link.wifiConnected());
  REQUIRE(rig.link.channel() == 6);
  fake::wifi8266.status = WL_DISCONNECTED;
  rig.run(1);
  REQUIRE_FALSE(rig.link.wifiConnected());
  REQUIRE(rig.link.channel() == HUD_LINK_CHANNEL);
}
