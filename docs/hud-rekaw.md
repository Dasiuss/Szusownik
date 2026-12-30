# HudRekaw — odbiornik HUD (ESP8266 + ST7789)

Drugie urządzenie obok Szusownika: dostaje przez ESP-NOW pełny stan (pozycję i
statystyki), a tact-switchem wybiera lokalnie ekran: mapę z bieżącą pozycją albo
statystyki. Nie zapisuje danych i nie pobiera plików — to wyłącznie wyświetlacz.

> Projekt powstał przez przeniesienie projektu testowego DisplayTest
> (`hud_receiver`) do tego repo jako rozwiązanie docelowe. DisplayTest zostaje
> jako archiwum i nie jest dalej rozwijany.

> **Status sprzętowy: zmiany protokołu ESP-NOW (unicast, parowanie
> `'P'`/`'Q'`, potwierdzenie trasy `'K'`, okna radia z backoffem) NIE zostały
> jeszcze potwierdzone na sprzęcie** — brak testu na realnym ESP32-S3 + ESP8266.
> Niepotwierdzone jest m.in. to, czy ESP8266 odbiera niezaszyfrowany unicast bez
> dodania nadawcy do listy peerów (wg dokumentacji ESP-NOW tak, ale nie
> zweryfikowano tego na sprzęcie).

> **Status sprzętowy tact-switcha: NIE potwierdzony sprzętowo.** Logika przycisku
> (GPIO4/D2, debounce) i przełączania ekranu ma testy hostowe; realne wlutowanie
> i naciśnięcie przycisku na urządzeniu pozostaje testem manualnym.

## 1. Sprzęt

- Moduł: **ESP-12F / NodeMCU ESP8266**, flash **4 MB**.
- Ekran: **ST7789 1,54" 240×240** po sprzętowym SPI.
- Wyświetlacz GeekMagic SmallTV / SmallTV-Ultra.
- Orientacja: `TFT_ROTATION` w `src/config/config.h` (domyślnie **3** = obraz
  obrócony o 90° w lewo). Ekran jest kwadratowy, więc obrót nie zmienia layoutu
  ani mapy — kompensuje montaż urządzenia obróconego w prawo (port na boku).
  Sztukę zamontowaną odwrotnie (przy 3 obraz jest do góry nogami) buduje się z
  nadpisaniem:
  `--build-property "compiler.cpp.extra_flags=-DTFT_ROTATION=1"`.

| Sygnał | GPIO |
| --- | --- |
| MOSI | 13 |
| SCK | 14 |
| CS | — (zwarty do GND) |
| DC | 0 |
| RST | 2 |
| Podświetlenie (aktywne w stanie niskim) | 5 |
| Przycisk zmiany ekranu (tact-switch do GND) | 4 (D2) |

Podświetlenie jest włączane w `setup()` (`Display::begin`). Układ pinów jest w
`firmware/HudRekaw/src/config/config.h`.

Przycisk na GPIO4 (D2) zwierają do GND, wewnętrzny pull-up (`INPUT_PULLUP`),
aktywny niski; debounce programowy (`BUTTON_DEBOUNCE_MS` = 40 ms). Każde
naciśnięcie przełącza ekran mapa ↔ statystyki. Po starcie wyświetlane są
statystyki; wybrany ekran jest tylko w RAM (bez zapisu do flasha).

## 2. Łączność (ESP-NOW + WiFi)

ESP-NOW nie ma asocjacji — oba radia muszą być na tym samym kanale. Schemat:

- Oba radia pracują na **kanale `HUD_LINK_CHANNEL` (1)**. Pakiety `'U'` (pełny
  stan HUD: telemetria + pozycja), `'R'` (chunk trasy) i `'K'` (potwierdzenie
  trasy) idą **unicastem** do MAC-a Huda zapisanego w NVS Szusownika.
  **`'P'` (prośba o parowanie) jest jedynym broadcastem** i leci wyłącznie w
  trybie parowania.
- Radio Szusownika jest **domyślnie wyłączone** (oszczędzanie SoC). Szusownik
  otwiera je na krótkie okno tylko na czas wysyłki zaległych pakietów i gasi po
  sprzętowym ACK-u unicastu (albo po marginesie `HUD_TX_ACK_GRACE_MS`).
- HudRekaw próbuje sieci z `secrets.h`. Gdy żadnej nie ma w zasięgu, wiąże
  radio na `HUD_LINK_CHANNEL` (`wifi_set_channel`) i co 30 s ponawia skan.
- Gdy HudRekaw **połączy się z routerem**, przechodzi na kanał routera. Jeśli
  router nie nadaje na kanale 1, traci łączność z Szusownikiem (który zostaje na
  kanale 1). Router na kanale 1 (jak sieć testowa `Doas`) nie przeszkadza — oba
  radia zostają na tym samym kanale. W terenie dobieramy więc sieć na kanale 1
  albo nie trzymamy żadnej w zasięgu.
- SoftAP `HudRekaw` / `hudrekaw` służy tylko do programowania/OTA.

Sekrety (lista sieci, hasło OTA) są w `firmware/HudRekaw/secrets.h`
(gitignored). Szablon: `secrets.example.h`. Bez `secrets.h` firmware buduje się
z listą pustą i domyślnym hasłem OTA.

## 3. Protokół ESP-NOW

SSOT: `protocol/hud-espnow-v1.json`. Generator `scripts/gen-hud-protocol.mjs`
tworzy ten sam nagłówek do obu firmware:

- `firmware/Szusownik/src/config/hud_protocol.h` (nadajnik),
- `firmware/HudRekaw/src/config/hud_protocol.h` (odbiornik).

Zmiana protokołu: edytuj JSON, uruchom `node scripts/gen-hud-protocol.mjs`
(albo `npm run gen:hud-protocol` w `web/`). Test
`web/src/lib/hudProtocol.test.ts` pilnuje, że oba pliki są aktualne.

### Pakiet `'U'` (pełny stan HUD: telemetria + pozycja) — 29 B, Szusownik -> HudRekaw, unicast

| Bajt | Znaczenie |
| --- | --- |
| 0 | `U` |
| 1 | sekwencja uint8 |
| 2..3 | speed uint16 LE [km/h] — bieżąca prędkość |
| 4..5 | max zjazdu uint16 LE [km/h] (`RunTracker::displayMaxKmh`) |
| 6..7 | max dnia uint16 LE [km/h] (od włączenia Szusownika) |
| 8..9 | dystans uint16 LE (`total`, km × `HUD_TOT_SCALE`) |
| 10..11 | czas zjazdu uint16 LE [s] (`RunTracker::displayRunTimeSec`) |
| 12..13 | godzina lokalna uint16 LE: minuty od północy 0..1439 albo `HUD_CLOCK_UNKNOWN` (0xFFFF) |
| 14..15 | wysokość uint16 LE [m] (fuzja baro+GPS, clamp 0..65535) |
| 16 | flagi: bit0 = `hasPosition` (jest pozycja); pozostałe bity 0 |
| 17 | segmentIndex uint8: bieżący odcinek trasy, `HUD_SEGMENT_NONE` = brak |
| 18 | zoom (indeks 0..4) |
| 19..22 | lat int32 LE (stopnie × 1e7) |
| 23..26 | lon int32 LE (stopnie × 1e7) |
| 27..28 | fisheye uint16 LE (klamp 100..500) |

**TOT jest w jednostkach `km × HUD_TOT_SCALE` (×10)**, czyli km z jednym
miejscem po przecinku (np. `1234` → `123.4 km`). Odbiornik formatuje to przez
`hudFormatTenthsKm` (`src/core/hud_format`). Czas zjazdu jest w sekundach;
`hudFormatRunTime` pokazuje `MM:SS` z clampem do `99:59`. Godzinę lokalną
(format `HH:MM`, brak czasu → `--:--`) liczy Szusownik (`localMinutesOfDay`
z UTC + `SZ_HUD_TZ_OFFSET_MIN`) i wysyła jako minuty od północy. Wysokość jest
w metrach; Szusownik clampuje ją do `uint16` (0..65535), a odbiornik formatuje
bez jednostki.

`hasPosition = false` przed pierwszym fixem; po pierwszym fixie flaga zostaje
`true`, a lat/lon niosą ostatnie znane wartości (mapa i ekran nie gasną przy
chwilowej utracie fixa). Pakiet **nie niesie trybu ekranu** — HudRekaw wybiera
ekran lokalnie tact-switchem.

Usunięte z `'U'` przy tej zmianie: `heading` (kurs — po wywaleniu strzałki
nieużywany), `remaining` (REM — stałe 0), flaga `frame` (nieużywana) oraz
`HUD_ANGLE_MIN/MAX`. `averageKmh` zostało przemianowane na `maxDayKmh`.

### Pakiet `'P'` (prośba o parowanie) — 2 B, Szusownik -> broadcast

| Bajt | Znaczenie |
| --- | --- |
| 0 | `P` |
| 1 | sekwencja uint8 |

Jedyny pakiet nadawany **broadcastem** i tylko w trybie parowania (gdy Szusownik
nie zna MAC-a Huda).

### Pakiet `'Q'` (odpowiedź na parowanie) — 2 B, HudRekaw -> Szusownik, unicast

| Bajt | Znaczenie |
| --- | --- |
| 0 | `Q` |
| 1 | sekwencja uint8 |

MAC Huda Szusownik bierze z metadanych ESP-NOW (adres nadawcy ramki), nie z
treści pakietu.

### Pakiet `'K'` (potwierdzenie trasy) — 8 B, HudRekaw -> Szusownik, unicast

| Bajt | Znaczenie |
| --- | --- |
| 0 | `K` |
| 1 | sekwencja uint8 |
| 2..5 | routeCrc uint32 LE (CRC32 trzymanego bloba) |
| 6 | flagi: bit0 = ma trasę |
| 7 | zarezerwowane (0) |

Wysyłany po złożeniu i walidacji całej trasy oraz **od razu po tym, jak Hud
uzna się za sparowanego** (żeby Szusownik poznał, jaką trasę Hud trzyma — po
restarcie Huda jest pusta). Zastąpił dawny heartbeat `'H'`: obecność Huda
wykrywa teraz sprzętowy ACK ESP-NOW dla unicastu.

### Pakiet `'R'` (chunk trasy) — 10 B nagłówka + do 200 B, Szusownik -> HudRekaw, unicast

| Bajt | Znaczenie |
| --- | --- |
| 0 | `R` |
| 1 | sekwencja uint8 |
| 2 | chunkIndex uint8 (0..chunkCount-1) |
| 3 | chunkCount uint8 |
| 4..5 | totalLen uint16 LE (długość bloba) |
| 6..9 | routeCrc uint32 LE (CRC32 całego bloba) |
| 10.. | payload (do `HUD_ROUTE_CHUNK_BYTES` = 200 B) |

Szusownik dzieli blob trasy (SSOT `protocol/route-v1.json`) na chunki i wysyła je
tylko, gdy odbiornik jest dostępny (niedawny ACK) i zgłasza inną wersję
(`routeCrc`). HudRekaw składa chunki, waliduje CRC całości, zapamiętuje trasę w
RAM i odpowiada pakietem `'K'` (potwierdzenie trasy). Pusty blob (pointCount=0) =
CLEAR.

Bez potwierdzenia Szusownik ponawia wysyłkę **rzadko, nie non-stop**: jedno okno
(burst = do `HUD_ROUTE_MAX_CYCLES` cykli chunków) startuje co najwyżej raz na
`SZ_HUD_ROUTE_RESEND_MS` (**9 s**), a nowa trasa (`setRoute`) wysyła się od razu,
z pominięciem progu. Każdy chunk czeka na sprzętowy ACK najwyżej
`HUD_ROUTE_CHUNK_ACK_TIMEOUT_MS` (250 ms); jego brak przerywa transfer. Po
wysłaniu całego burstu Szusownik czeka na `'K'` (potwierdzenie trasy) przez
`HUD_ROUTE_CONFIRM_TIMEOUT_MS` (1 s) i w razie braku powtarza cykl (do
`HUD_ROUTE_MAX_CYCLES` = 3). Bramką potwierdzenia jest zgodność `routeCrc` z CRC
trzymanego bloba; tożsamością jest sam CRC32, także dla pustej trasy (CLEAR):
flaga `hasRoute` jest dla niej fałszywa, więc **nie** bramkuje potwierdzenia.
`'K'` liczy się tylko od **sparowanego** Huda (porównanie MAC-a nadawcy), więc po
przypisaniu innego odbiornika stary CRC nie zablokuje wysyłki. Trasa odrzucona
przy dekodowaniu nie zmienia tej, którą HudRekaw już pokazuje.

Podmiana trasy w trakcie wysyłki (`setRoute`, np. na krótszą albo CLEAR) przerywa
bieżący burst i przelicza liczbę chunków — dalej leci już nowy blob, a długość
chunku jest zawsze brana z aktualnej trasy (żadnego odczytu poza bloba).

### Parowanie (z PWA)

W PWA (Ustawienia → „HUD (HudRekaw)") jest przycisk **„Paruj"**. PWA wysyła do
Szusownika komendę CTRL `PAIR`; Szusownik czyści zapisany MAC w NVS i przez
`HUD_PAIR_COLLECT_MS` (0,6 s) nadaje `'P'` (prośba o parowanie) co
`HUD_PAIR_REQ_MS` (200 ms), zbierając odpowiedzi `'Q'` (odpowiedź na parowanie),
deduplikowane po MAC nadawcy. Wynik jest raportowany do PWA przez STATUS:

- dokładnie jeden -> MAC zapisany w NVS i natychmiastowy unicast (żeby Hud
  oznaczył się jako sparowany), STATUS `paired <MAC>`,
- zero -> STATUS `err:pair-none`,
- więcej niż jeden -> nie parujemy, STATUS `err:pair-multi`.

Szusownik od razu po odebraniu `PAIR` ustawia STATUS `pair wait` (początek
parowania), a MAC trafia do INFO (`peerMac`) **przed** STATUS-em wyniku — PWA
czyta INFO zaraz po STATUS-ie, więc przy odwrotnej kolejności pokazałaby stary
`peerMac`. PWA uznaje wynik dopiero, gdy STATUS różni się od tego sprzed
parowania (dzięki temu powtórne „Paruj" nie zwraca poprzedniego wyniku), a
przycisk jest zablokowany, gdy trwa transfer pliku. W trakcie transferu firmware
odpowiada `err:busy` — wtedy radio HUD jest zamknięte (transfer ma priorytet), a
parowanie wykonałoby się dopiero po nim. W NVS Szusownika jest zawsze najwyżej
jeden MAC.

HudRekaw **nie trzyma MAC-a w NVS**: po starcie jest niesparowany i uznaje się za
sparowanego, gdy dostanie od Szusownika pakiet inny niż `'P'` (prośba o
parowanie), czyli unicast `'U'` (pełny stan HUD) lub `'R'` (chunk trasy) —
zapamiętując wtedy nadawcę w RAM i **od razu wysyłając `'K'` (potwierdzenie
trasy)** ze swoim aktualnym stanem trasy. Na `'P'` (prośba o
parowanie) odpowiada `'Q'` (odpowiedź na parowanie), gdy jest niesparowany
**albo** gdy `'P'` (prośba o parowanie) przyszło od jego Szusownika — to pozwala
sparować ponownie po wyczyszczeniu MAC-a w Szusowniku bez restartu Huda, a obcy
Szusownik nadal nie przejmie Huda. Reguła jest czystą funkcją
`hudShouldAnswerPair()` w `src/core/hud_packet`.

## 4. Tryb ekranu i częstotliwość wysyłki

Ekran wybiera **lokalnie HudRekaw** tact-switchem (GPIO4/D2): po starcie
statystyki, każde naciśnięcie przełącza mapa ↔ statystyki. Wybór żyje tylko w
RAM (bez zapisu do flasha). Szusownik nie zna i nie wybiera trybu — zawsze
wysyła jeden pełny stan `'U'` (telemetria + pozycja), a HudRekaw decyduje, co z
niego rysuje. Nie ma progu prędkości ani osobnych pakietów.

Wysyłka periodyczna:

- potwierdzone łącze (niedawny ACK): `'U'` co `HUD_SEND_STATE_MS` (1 s),
- brak potwierdzonego łącza: nie częściej niż `HUD_SEND_BACKOFF_MS` (3 s),
- pierwszy fix: natychmiastowe okno (poza rytmem), żeby pozycja trafiła od razu,
- zmiana trasy: transfer `'R'` ma pierwszeństwo przed oknem `'U'`,
- transfer BLE: radio wyłączone i okno wstrzymane; po transferze wznowienie od
  razu (bez czekania na koniec okresu).

Przed pierwszym fixem `'U'` leci z `hasPosition = false` (na mapie HudRekaw
pokazuje wtedy `NO POSITION`, a na statystykach `BRAK GPS`); po pierwszym fixie
flaga zostaje `true` z ostatnią znaną pozycją.

### Ekran statystyk (ST7789 240×240)

Zatwierdzony układ „v3 / K1” (mockup: `docs/mockups/hud-statystyki-v3.html`,
kolory: `docs/mockups/hud-statystyki-kolory.html`):

- **Góra:** po lewej ikona góry 18×16 px (kontur `COLOR_CYAN`, poszarpana biała
  czapa `COLOR_WHITE`) i wysokość [m] (`FreeSansBold12pt7b`, od x=26, baseline
  18); po prawej zegar `HH:MM` lub `--:--` (ten sam font, prawy brzeg x=236,
  baseline 18). Oba bez etykiet.
- **Środek:** prędkość `FreeSansBold24pt7b` w skali 3× (105 px), wyśrodkowana
  na x=120, baseline 124; bez `km/h` i bez `PREDKOSC`.
- **Dół:** pionowa podziałka `COLOR_GRAY` na x=120 (y=132..239), bez tekstów
  przy niej; dwie kolumny z etykietami w klasycznym foncie 5×7:
  - lewa (zjazd): `MAX ZJAZDU` (`COLOR_VIOLET_BRIGHT` = 0xB45F) i `CZAS ZJAZDU`
    (`COLOR_ORANGE`),
  - prawa (dzień): `MAX DNIA` (`COLOR_RED`) i `DYSTANS` (`COLOR_YELLOW`).
  Wartości `FreeSansBold18pt7b` (białe; szare, gdy brak świeżego łącza),
  jednostki 5×7 szare (`km/h`, `km`). Etykiety są pełne, bez polskich znaków
  (font ASCII-only).
- **Statusy jako tekst** (bez kropki linku i strzałki kursu):
  - brak świeżego łącza (`linkFresh() == false`): górny rząd zastępuje
    pomarańczowy `BRAK SZUSOWNIKA` (FreeSans9pt7b, wyśrodkowany), a wartości
    są szare,
  - świeże łącze bez pierwszego fixa (`hasPosition == false`): przy ikonie
    zamiast wysokości jest pomarańczowy `BRAK GPS`; zegar nadal pokazuje
    ostatni znany czas albo `--:--`.
- Rysowanie jest przyrostowe: layout (tło, podziałka, etykiety) rysuje się raz,
  potem odświeżane są tylko zmienione pola. Ekran statystyk **nie zależy od
  trasy** — odcinki trasy pokazuje mapa.

### Okna radia i backoff

Radio Szusownika jest **domyślnie wyłączone** — używamy wariantu „light"
(`esp_wifi_stop()` / `esp_wifi_start()`): sterownik WiFi zostaje zainicjowany,
gaśnie tylko PHY. Zmierzony koszt przełączenia na realnym ESP32-S3 to ~1,45 ms
(OFF) + ~2,73 ms (ON) ≈ 4,2 ms na cykl, bez wycieków heapy. Szusownik otwiera
radio tylko na czas wysyłki i gasi je po sprzętowym ACK-u unicastu (albo po
`HUD_TX_ACK_GRACE_MS` jako margines).

- Okres okien: `'U'` co `HUD_SEND_STATE_MS` (1 s).
- Gdy łącze **nie jest potwierdzone** (brak niedawnego ACK), Szusownik nadaje nie
  częściej niż `HUD_SEND_BACKOFF_MS` (3 s).
- Obecność Huda wykrywamy **wyłącznie po sprzętowym ACK-u ESP-NOW** dla unicastu
  (send callback, `ESP_NOW_SEND_SUCCESS`). Łącze uznajemy za aktualne, gdy ACK
  był w ciągu `HUD_LINK_TIMEOUT_MS` (11 s).

Pola realne: speed, max zjazdu, max dnia, dystans (TOT), czas zjazdu, godzina
lokalna, wysokość, lat/lon. Pola stałe na razie: zoom `HUD_LOCATION_ZOOM` (1),
fisheye `HUD_FISHEYE` (220).

### Zdarzenia z callbacków ESP-NOW (synchronizacja)

Callback odbioru i wysyłki ESP-NOW działają w tasku WiFi, obok pętli głównej.
Zamiast dzielić z nimi stan, Szusownik **przekazuje zdarzenia do pętli głównej**:

- odbiór (`'Q'` — odpowiedź na parowanie, `'K'` — potwierdzenie trasy) trafia do
  małego pierścienia (`HudLink::rxQ_`, 8 slotów) chronionego spinlockiem
  (`portMUX_TYPE`); licznik odpowiedzi na `'P'` (prośba o parowanie) i stan
  potwierdzenia trasy zmienia wyłącznie `tick()`, po opróżnieniu pierścienia.
  Spóźniona odpowiedź `'Q'` poza oknem parowania jest ignorowana.
- z callbacku wysyłki pętla czyta tylko licznik wysyłek i znacznik błędu
  (akcesory pod tym samym spinlockiem) oraz czas ostatniego ACK-a.

`volatile` samo nie synchronizuje między rdzeniami, więc wszystkie wspólne pola
przechodzą przez sekcję krytyczną albo przez pierścień zdarzeń.

Znacznik czasu dla `tick()` bierzemy **na miejscu wywołania** (świeży `millis()`),
bo od początku `loop()` do `tick()` może wystąpić blokujący skan katalogu SD
(`refreshInfo` po wyczyszczeniu MAC-a przy parowaniu). Ze starym czasem okno
zbierania odpowiedzi na `'P'` startowałoby z przeszłości i domykało się po
pierwszej prośbie.

### Współistnienie z BLE

WiFi/ESP-NOW dzieli radio z BLE. W trakcie transferu pliku (`BleFiles::busy()`)
Szusownik **zamyka radio** i wstrzymuje wysyłkę ESP-NOW, żeby nie zabierać pasma
sprawdzonemu profilowi BLE (`docs/ble-transfer.md`). Po zakończeniu transferu
wznawia od razu (bez czekania na koniec okresu).

## 5. Mapa

Odbiornik trzyma całą mapę w flash: `firmware/HudRekaw/src/map/map_data.h`
(generowany — nie edytować ręcznie). Generuje go `scripts/build-map.mjs` z
danych OpenStreetMap (Overpass) i waliduje kierunek tras przez Open-Meteo:

```powershell
node scripts/build-map.mjs                      # profil ischgl (domyślny)
node scripts/build-map.mjs --profile wroclaw    # profil Wrocław (testy)
node scripts/build-map.mjs --refresh            # ponowne pobranie z Overpass
```

Cache danych i raport kierunków lądują w `scripts/data/`.

Profil `ischgl` używa **tego samego obszaru i tego samego wycinka OSM co PWA**
(bbox `10.235, 46.92, 10.408, 47.016` — Silvretta Arena: Ischgl + Samnaun,
źródło `scripts/data/overpass-pwa.json`). Dzięki temu HUD ma te same trasy i
czynne wyciągi pasażerskie co aplikacja (PWA pokazuje dodatkowo `zip_line`,
których HUD nie rysuje). Elementy spoza obszaru są odsiewane przy
generowaniu, a statusy `proposed`/`construction`/`disused` i typy
niepasażerskie (`station`, `explosive` itp.) pomijane. Mapa jest rysowana
środkowo na rowerzyście z projekcją „rybiego oka"; przy profilu Wrocław nie ma
tras narciarskich, więc widok pozostaje zorientowany na północ.

Rysowanie jest pełnym przerysowaniem (żadnego dirty-rect — obrót i fisheye
zmieniają układ nieliniowo). Wszystkie polilinie lecą w **jednej transakcji
SPI** (`startWrite`/`endWrite` w `Display::drawMap`), a segmenty rysuje
niskopoziomowy `Display::drawMapLine` przez `writePixel()`. Uwaga: `drawLine`
z Adafruit_GFX sam otwiera i zamyka transakcję na segment, więc nie da się go
użyć wewnątrz wspólnej transakcji. Bez zmiany wyglądu.

Przerysowanie ma **martwą strefę**: odpala się dopiero, gdy rower przesunął się
o `MAP_REDRAW_MOVE_M` (5 m) względem **ostatnio narysowanej** pozycji albo kurs
zmienił się o `MAP_REDRAW_BEARING_DEG` (8°, z zawijaniem 0/360). Wejście w mapę,
zmiana zoomu/fisheye lub trasy wymusza rysunek niezależnie od progu. Dzięki temu
przy postoju (i szumie GNSS) ekran nie miga — ekran mapy jest wybierany lokalnie
przyciskiem.
Gdy w stanie `'U'` nie ma jeszcze pozycji (`hasPosition == false`), `drawMap`
rysuje ekran `NO POSITION` zamiast mapy.

Logika progu jest czysta (`mapShouldRedraw` w `src/core/map_math`) i pokryta
testami hostowymi (`firmware/test/host/hudrekaw/test_map_math.cpp`).

W repo jest zbudowany profil **Ischgl/Samnaun** (2493 punkty, 324 trasy,
47 wyciągów, `map_data.h` ~52 KB). `build-map.mjs`
domyślnie buduje profil `ischgl`, więc do wgrania mapy Wrocław trzeba
jawnie podać `--profile wroclaw`.

Bufor kandydatów labeli (`gLabelCandidates`) jest **statyczny** — nigdy lokalny.
ESP8266 ma tylko 4 KB stosu zadania `loop()` (`CONT_STACKSIZE`), a tablica
`MAP_MAX_CANDIDATES` (220 × ~20 B ≈ 4,4 KB) na stosie przepełnia go i resetuje
urządzenie przy pierwszej ramce `'U'` (pełny stan HUD) (objaw: mapa mignie i wraca ekran statystyk,
a podgląd pokazuje `last packet: never`).

### Tryb nawigacji (trasa na mapie)

Gdy Szusownik przekazał trasę (pakiety `'R'` — chunk trasy), odbiornik rysuje ją **na wierzchu**
mapy jako grubą jasnofioletową linię (`COLOR_ROUTE`, grubość
`ROUTE_LINE_THICKNESS`), bez zmiany
obecnej orientacji mapy (nadal wg najbliższej trasy zjazdowej). Punkty trasy są w
metrach względem origin trasy; odbiornik przesuwa je do układu własnej mapy
(`MAP_ORIGIN_*`) i przepuszcza przez tę samą projekcję „rybiego oka".

Na dole **mapy** pojawiają się **bieżący + 2 następne odcinki trasy**
(`HUD_SEGMENTS_SHOWN`), z bieżącym w kolorze trasy. `segmentIndex` przychodzi z
pakietu `'U'` (pełny stan HUD) (liczy go Szusownik z GNSS); ekran statystyk nie
zależy od trasy i zawsze pokazuje pełny układ statów. Trasa trzymana jest **tylko w RAM** (brak zapisu
we flashu). Po restarcie odbiornik ma pustą trasę i nie zna jeszcze Szusownika;
gdy Szusownik przypisze go unicastem, Hud od razu zgłasza pakietem `'K'`
(potwierdzenie trasy) swój aktualny stan (pusty blob), więc CRC się nie zgadza
i Szusownik dosyła trasę ponownie. Potwierdzeniem dostarczenia jest jawny pakiet
`'K'` (potwierdzenie trasy) — patrz §3 — a nie heartbeat.
Zmiana trasy wymusza przerysowanie mapy (`routeCrc` w martwej strefie).

Nazwy odcinków trasy i nazwy wgrane w mapę flash są czystym ASCII. Zarówno PWA
(`routeTransfer.ts`), jak i generator mapy (`scripts/build-map.mjs`) korzystają
ze wspólnej transliteracji `web/src/lib/asciiFold.mjs`: niemieckie `ä/ö/ü`→`a/o/u`,
`ß`→`ss`, polskie `ł`→`l` i pokrewne. Bez tego znaki bez rozkładu NFD (np. `ß`,
`ł`) byłyby po prostu wyrzucane, a oba wyświetlacze mają czcionki tylko ASCII.

## 6. Budowanie i wgrywanie (wyłącznie OTA)

HudRekaw wgrywa się **tylko przez OTA po Wi-Fi**. Nie używaj wgrywania
szeregowego ani portu COM — urządzenie nie ma w projekcie ścieżki programowania
po kablu.

1. Ustal adres IP przez `arduino-cli board list` albo `http://hud-rekaw.local/`
   i sprawdź dostępność: `curl.exe http://<ip>/`.
2. Skompiluj do jawnego katalogu wyjściowego:

```powershell
arduino-cli compile --fqbn "esp8266:esp8266:nodemcuv2:eesz=4M1M" --output-dir build/hudrekaw firmware/HudRekaw
```

3. Możesz spróbować OTA przez `arduino-cli` (espota):

```powershell
arduino-cli upload -p <ip> --fqbn "esp8266:esp8266:nodemcuv2:eesz=4M1M" --upload-field password=<OTA_PASSWORD> firmware/HudRekaw
```

```

Espota może zakończyć się po `Authenticating...OK` błędem `No response from device`.
Wtedy użyj niezawodnego endpointu HTTP `/update`:

```powershell
curl.exe -u admin:<OTA_PASSWORD> -F "firmware=@build/hudrekaw/HudRekaw.ino.bin" http://<ip>/update
```

Sukces: `Update Success! Rebooting...`. Po restarcie odczekaj około 15–30 s i
sprawdź `curl.exe http://<ip>/` (nagłówek `HudRekaw v1`). Przy braku
`secrets.h` urządzenie uruchamia SoftAP `HudRekaw` / `hudrekaw` pod
`192.168.4.1`; OTA wykonuje się wtedy pod tym adresem. Pełne warunki sieci i
hasła są w `AGENTS.md`.

Biblioteki: `Adafruit GFX`, `Adafruit ST7735 and ST7789`, `ESP8266WiFi`,
`ESP8266WebServer`, `ESP8266HTTPUpdateServer`, `ESP8266mDNS`, `ArduinoOTA`
(część core ESP8266). Odbiornik ma też podgląd stanu pod `http://<ip>/` oraz
`/update`.

## 7. Struktura modułów

- `src/config/` — piny, kolory, stałe, `hud_protocol.h` (generowany).
- `src/core/` — czysta logika bez Arduino (dekodowanie pakietu `'U'`, reguła
  parowania `hudShouldAnswerPair`, logika przycisku `hudToggleScreen`/`HudButton`,
  matematyka mapy, format TOT / godziny / czasu zjazdu); pokryta testami hostowymi.
- `src/display/` — ST7789: layout statystyk (przyrostowo) i rysowanie mapy.
- `src/link/` — hybryda WiFi + odbiór ESP-NOW + stan łącza.
- `src/web/` — serwer HTTP, ArduinoOTA, `/update`.
- `src/map/map_data.h` — wygenerowana mapa.

## 8. Testy

- Hostowe (Catch2): `firmware/test/host/hudrekaw/test_*.cpp` —
  `powershell -ExecutionPolicy Bypass -File firmware/test/host/run.ps1`
  (buduje też testy Szusownika). Reguła parowania Huda
  (`hudShouldAnswerPair`) ma test w `test_hud_packet.cpp`, a przełączanie ekranu
  i debounce przycisku w `test_hud_control.cpp`.
- Kontrakt protokołu: `web/src/lib/hudProtocol.test.ts` (`npm test` w `web/`).
- Render statystyk (układ v3/K1: pozycje, kolory, ikona, podziałka, statusy),
  realne ESP-NOW, WiFi i OTA pozostają manualne (`docs/testy.md`).

## 9. Ograniczenia

- Stan `'U'` (telemetria + pozycja) to pojedynczy unicast potwierdzony tylko
  sprzętowym ACK-iem link-layer (bez retransmisji na poziomie aplikacji) —
  kolejny pakiet i tak nadchodzi w następnym okresie, więc brak ACK nie zatrzymuje
  nadawania (łącze przechodzi tylko w backoff `HUD_SEND_BACKOFF_MS`). Trasa `'R'`
  ma mocniejszą ochronę: chunki z indeksem i CRC całości, a potwierdzeniem
  dostarczenia jest jawny pakiet `'K'` z CRC trzymanego bloba (ponawianie w
  oknach, max `HUD_ROUTE_MAX_CYCLES` cykli; sam CRC32 — obejmuje też CLEAR).
- Utrata fixa nie czyści ekranu — rysowana jest ostatnia znana pozycja.
- Wybrany ekran (mapa/statystyki) nie jest zapamiętywany — po restarcie HudRekaw
  wraca do statystyk.
- Przy połączeniu z routerem HudRekaw zmienia kanał i traci łączność z
  Szusownikiem (kanał 1). Docelowo oba urządzenia są poza zasięgiem routera.
- Ekran statystyk nie wyświetla już kursu ani pozostałego dystansu — pola
  `heading` i `remaining` zostały usunięte z pakietu `'U'`; `maxDay` jest
  osobnym polem (koniec z nazwą `average`).
