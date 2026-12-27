# Indeks nagrań terenowych

> **Plik generowany.** Źródło: `scripts/gen-test-data-index.mjs`. Uruchom `node scripts/gen-test-data-index.mjs` z katalogu repo; nie edytuj tego pliku ręcznie — zmieniaj skrypt i regeneruj.

Indeks obejmuje wyłącznie foldery `test data/Nagrania Szusownik Blue` i `test data/Nagrania Szusownik Red` (nagrania z 2026-11-28 do 2026-12-03 UTC). Nie obejmuje starego pliku `test data/20260926_181420.csv` ani pozostałych fixture’ów projektu. Pliki nagrań pozostają nietknięte — skrypt tylko je czyta.

Skróty w tabelach: **Blue** = `Nagrania Szusownik Blue`, **Red** = `Nagrania Szusownik Red`. Czasy są w UTC. `Czas` pliku to ostatni − pierwszy znacznik czasu (zawiera luki wewnątrz pliku). `Dystans` to suma odległości haversine między kolejnymi próbkami. `Max luka` to największy odstęp między kolejnymi próbkami w pliku.

## Struktura danych

- Nazwa CSV: `YYYYMMDD_HHMMSS.csv` — data i czas UTC startu pliku.
- CSV v2 ma nagłówek `timestamp,lat,lon,speed,altitude_gps,heading,altitude_baro,gnss_fix_valid,gnss_fix_age_ms,gnss_satellites,gnss_satellites_age_ms,gnss_hdop,gnss_hdop_age_ms`; `speed` jest w km/h (Doppler), wysokości w m, `heading` w stopniach.
- Plik `<nazwa>.csv.meta` (`v=1`, `csv=/<nazwa>`) powstaje po potwierdzonym ruchu (> 5 km/h przez 3 s); PWA listuje wyłącznie pliki z `.meta`. Pliki bez `.meta` zostają na karcie, ale nie są listowane. W tych folderach nie ma plików `.rest`.
- Odstępy między próbkami (wszystkie niepuste pliki): ≤2 s — 80908, 3–5 s — 10, 6–20 s — 55, >20 s — 12 (łącznie 80985 odstępów).
- `record.state` to plik stanu globalnego rekordu ze SD (nie jest CSV i nie ma `.meta`); poniżej surowa treść i dekodowanie.

| Folder | `record.state` (surowy) | Znaczenie |
|---|---|---|
| Blue | `1,802,0,0,-,0,0,-` | potwierdzony rekord 80,2 km/h, needsPwaSync=0, brak kandydata prowizorycznego, syncActive=0 |
| Red | `1,1002,0,975,2026-12-02T14:45:59.702Z,0,0,-` | potwierdzony rekord 100,2 km/h, needsPwaSync=0, prowizoryczny 97,5 km/h @ 2026-12-02T14:45:59.702Z, syncActive=0 |

## Podsumowanie folderów

| Folder | CSV | `.meta` | Wiersze | Czas (suma) | Zakres czasów | Obszar (lat / lon) | Max km/h | Dystans | Puste | 1-wiersz. | Bez `.meta` | Fix ważny |
|---|---:|---:|---:|---:|---|---|---:|---:|---:|---:|---:|---|
| Blue | 88 | 81 | 10491 | 5,22 h | 2026-11-28 07:47:35 UTC – 2026-11-28 13:39:42 UTC | 46,919–46,977 / 10,924–11,003 | 80,2 | 51,6 km | 0 | 10 | 7 | 10491/10491 |
| Red | 471 | 420 | 71050 | 43,06 h | 2026-11-29 07:11:10 UTC – 2026-12-03 05:47:40 UTC | 46,849–46,977 / 10,918–11,085 | 100,2 | 380,2 km | 3 | 121 | 51 | 71050/71050 |

Czas i dystans folderu to sumy po plikach (z lukami wewnątrz plików). Zbiór obejmuje okolice 46,9–47,0 N / 10,9–11,0 E; w dniu 2026-12-02 pojawia się dodatkowo obszar południowo-wschodni (46,85–46,90 N / 11,04–11,08 E).

## Podsumowanie wg dni

| Folder | Dzień (z nazw plików) | CSV | `.meta` | Wiersze | Czas (suma) | Max km/h | Dystans | Obszar (lat / lon) | Max luka | Uwagi |
|---|---|---:|---:|---:|---:|---:|---:|---|---:|---|
| Blue | 20261128 | 88 | 81 | 10491 | 5,22 h | 80,2 | 51,6 km | 46,919–46,977 / 10,924–11,003 | 1596 s | — |
| Red | 20261129 | 141 | 127 | 17278 | 7,99 h | 84,6 | 81,3 km | 46,916–46,976 / 10,918–11,010 | 481 s | 3 puste CSV |
| Red | 20261130 | 55 | 55 | 15613 | 6,73 h | 79,7 | 90,1 km | 46,916–46,977 / 10,918–11,009 | 40 s | — |
| Red | 20261201 | 149 | 134 | 17859 | 6,90 h | 93,9 | 98,0 km | 46,942–46,976 / 10,933–11,010 | 164 s | — |
| Red | 20261202 | 126 | 104 | 20300 | 21,44 h | 100,2 | 110,7 km | 46,849–46,973 / 11,007–11,085 | 48112 s | przejście przez północ UTC: `20261202_162042.csv` (koniec 2026-12-03 05:47:40 UTC) |

## Warto zobaczyć (lista kuratorowana)

Ręcznie wybrane pliki; skrypt sprawdza tylko, że istnieją (opisy nie są przeliczane automatycznie).

| Folder | Plik | Dlaczego warto |
|---|---|---|
| Blue | `20261128_103312.csv` | najwyższa prędkość w Blue: max 80,2 km/h, 227 wierszy, 154 s, zjazd (2752 → 2519 m). |
| Blue | `20261128_082706.csv` | pełny cykl podjazd + zjazd w jednym pliku: 451 wierszy, 622 s, max 76,2 km/h, ok. 2,6 km. |
| Blue | `20261128_092622.csv` | długi ciągły zapis (wyciąg i zjazdy): 656 wierszy, 860 s, max 72,2 km/h, ok. 3,7 km. |
| Blue | `20261128_105338.csv` | wolny zapis ze wzrostem wysokości 2651 → 3252 m (max 19,9 km/h) — kandydat na przejazd wyciągiem; 617 wierszy, 1232 s. |
| Blue | `20261128_094258.csv` | długa luka 1596 s w jednym pliku: 289 wierszy, 2170 s, max 10,3 km/h. |
| Blue | `20261128_121028.csv` | plik bez `.meta` z niemal nieruchomym zapisem: 64 wiersze, 126 s, max 3,9 km/h. |
| Blue | `20261128_101910.csv` | plik bez `.meta` (nie jest listowany przez PWA): 59 wierszy, 116 s, max 4,5 km/h. |
| Blue | `20261128_133830.csv` | plik bez `.meta` mimo jazdy: 40 wierszy, 72 s, max 26,2 km/h — przypadek brzegowy. |
| Blue | `20261128_094044.csv` | początek serii 7 plików jednowierszowych 09:40:44–09:40:56 (3 z `.meta`, 4 bez). |
| Red | `20261202_113610.csv` | najwyższa prędkość całego zbioru: 100,2 km/h, 380 wierszy, 346 s. |
| Red | `20261202_144458.csv` | jeden z najszybszych zjazdów: max 97,5 km/h, 479 wierszy, 260 s, ok. 3,3 km. |
| Red | `20261201_075158.csv` | najwięcej wierszy w jednym pliku: 2063 wiersze, 2772 s, 11,8 km, max 93,9 km/h, bez dużych luk. |
| Red | `20261130_091922.csv` | długi ciągły plik z `.meta`: 1296 wierszy, 2436 s, 8,3 km, max 65,2 km/h, max luka 2 s. |
| Red | `20261202_151458.csv` | długi plik z luką 2452 s: 1908 wierszy, 3942 s, 10,5 km, max 78,2 km/h. |
| Red | `20261202_162042.csv` | rekordowa luka 48112 s (ok. 13 h 22 min) i przejście przez północ UTC: koniec 2026-12-03 05:47:40 UTC. |
| Red | `20261202_123912.csv` | długi zapis przy bardzo niskiej prędkości: 1534 wiersze, 3066 s, max 4,1 km/h, bez `.meta`. |
| Red | `20261202_140750.csv` | wolny zapis ze wzrostem wysokości 1798 → 2718 m (max 17,7 km/h) — kandydat na przejazd wyciągiem; 457 wierszy, 912 s. |
| Red | `20261202_085444.csv` | jeden z plików z obszaru południowo-wschodniego 2026-12-02: 777 wierszy, 1306 s, max 88,3 km/h. |
| Red | `20261201_113222.csv` | 180 wierszy, 358 s bez `.meta`, średnio 0,2 km/h (prawie bezruch). |
| Red | `20261129_090303.csv` | jeden z trzech pustych plików CSV (0 B, bez nagłówka); pozostałe to 20261129_112129.csv i 20261129_151927.csv. |
| Red | `20261129_120608.csv` | początek serii 13 plików jednowierszowych 12:06:08–12:06:32 (10 z `.meta`, 3 bez). |

## Automatyczne wyróżnienia

### Najwyższa prędkość (top 5)

| Folder | Plik | Wiersze | Czas | Max km/h | Śr. km/h | Dystans | Max luka |
|---|---|---:|---:|---:|---:|---:|---:|
| Red | `20261202_113610.csv` | 380 | 346 s | 100,2 | 52,3 | 1,7 km | 2 s |
| Red | `20261202_144458.csv` | 479 | 260 s | 97,5 | 55,1 | 3,3 km | 2 s |
| Red | `20261202_112748.csv` | 417 | 500 s | 96,9 | 39,0 | 2,1 km | 2 s |
| Red | `20261202_112424.csv` | 145 | 76 s | 96,4 | 62,2 | 0,5 km | 2 s |
| Red | `20261202_100214.csv` | 176 | 124 s | 96,3 | 53,9 | 0,8 km | 2 s |

### Najdłuższy czas pliku (top 5)

| Folder | Plik | Wiersze | Czas | Max km/h | Śr. km/h | Dystans | Max luka |
|---|---|---:|---:|---:|---:|---:|---:|
| Red | `20261202_162042.csv` | 210 | 48418 s | 42,1 | 20,5 | 1,7 km | 48112 s |
| Red | `20261202_151458.csv` | 1908 | 3942 s | 78,2 | 45,7 | 10,5 km | 2452 s |
| Red | `20261202_123912.csv` | 1534 | 3066 s | 4,1 | 0,8 | 1,1 km | 2 s |
| Red | `20261201_075158.csv` | 2063 | 2772 s | 93,9 | 31,9 | 11,8 km | 2 s |
| Red | `20261130_091922.csv` | 1296 | 2436 s | 65,2 | 14,2 | 8,3 km | 2 s |

### Największe luki między próbkami (≥ 60 s)

| Folder | Plik | Max luka | Następna próbka po luce (UTC) | Wiersze | Czas pliku |
|---|---|---:|---|---:|---:|
| Red | `20261202_162042.csv` | 48112 s (13 h 22 min) | 2026-12-03 05:46:50 UTC | 210 | 48418 s |
| Red | `20261202_151458.csv` | 2452 s (40,9 min) | 2026-12-02 16:14:26 UTC | 1908 | 3942 s |
| Blue | `20261128_094258.csv` | 1596 s (26,6 min) | 2026-11-28 10:18:46 UTC | 289 | 2170 s |
| Red | `20261129_141034.csv` | 481 s (8,0 min) | 2026-11-29 14:21:36 UTC | 596 | 2078 s |
| Red | `20261201_121058.csv` | 164 s (2,7 min) | 2026-12-01 12:27:02 UTC | 926 | 1048 s |

### Anomalie i przypadki brzegowe

- **Blue — puste pliki CSV:** brak.
- **Red — puste pliki CSV:** `20261129_090303.csv` (0 B), `20261129_112129.csv` (0 B), `20261129_151927.csv` (0 B).

**Pliki jednowierszowe — serie:**

| Folder | Zakres plików | Liczba plików | Rozpiętość | Z `.meta` | Bez `.meta` |
|---|---|---:|---:|---:|---:|
| Blue | `20261128_094044.csv` … `20261128_094056.csv` | 7 | 12 s | 3 | 4 |
| Blue | `20261128_104156.csv` … `20261128_104200.csv` | 3 | 4 s | 3 | 0 |
| Red | `20261129_120608.csv` … `20261129_120632.csv` | 13 | 24 s | 10 | 3 |
| Red | `20261129_121910.csv` | 1 | 0 s | 1 | 0 |
| Red | `20261129_151402.csv` … `20261129_151422.csv` | 11 | 20 s | 9 | 2 |
| Red | `20261201_083818.csv` … `20261201_083926.csv` | 33 | 68 s | 30 | 3 |
| Red | `20261201_144952.csv` … `20261201_145106.csv` | 30 | 74 s | 19 | 11 |
| Red | `20261202_084026.csv` | 1 | 0 s | 0 | 1 |
| Red | `20261202_100846.csv` … `20261202_100932.csv` | 16 | 46 s | 10 | 6 |
| Red | `20261202_115738.csv` … `20261202_115758.csv` | 11 | 20 s | 1 | 10 |
| Red | `20261202_143434.csv` … `20261202_143446.csv` | 5 | 12 s | 2 | 3 |

**Pliki bez `.meta` (w tym puste):**

- Blue (7): `20261128_094050.csv`, `20261128_094052.csv`, `20261128_094054.csv`, `20261128_094056.csv`, `20261128_101910.csv`, `20261128_121028.csv`, `20261128_133830.csv`
- Red (51): `20261129_072938.csv`, `20261129_090303.csv`, `20261129_092500.csv`, `20261129_112129.csv`, `20261129_120312.csv`, `20261129_120618.csv`, `20261129_120628.csv`, `20261129_120630.csv`, `20261129_123000.csv`, `20261129_130700.csv`, `20261129_151406.csv`, `20261129_151416.csv`, `20261129_151927.csv`, `20261129_152300.csv`, `20261201_083828.csv`, `20261201_083849.csv`, `20261201_083918.csv`, `20261201_113222.csv`, `20261201_144954.csv`, `20261201_144956.csv`, `20261201_145000.csv`, `20261201_145002.csv`, `20261201_145014.csv`, `20261201_145024.csv`, `20261201_145030.csv`, `20261201_145034.csv`, `20261201_145036.csv`, `20261201_145046.csv`, `20261201_145104.csv`, `20261202_084026.csv`, `20261202_100848.csv`, `20261202_100854.csv`, `20261202_100858.csv`, `20261202_100900.csv`, `20261202_100902.csv`, `20261202_100932.csv`, `20261202_115738.csv`, `20261202_115740.csv`, `20261202_115742.csv`, `20261202_115744.csv`, `20261202_115746.csv`, `20261202_115748.csv`, `20261202_115752.csv`, `20261202_115754.csv`, `20261202_115756.csv`, `20261202_115758.csv`, `20261202_123912.csv`, `20261202_135424.csv`, `20261202_143440.csv`, `20261202_143442.csv`, `20261202_143444.csv`

- **Blue — `altitude_gps = 0.0`:** 6 w 6 plikach (`20261128_074735.csv`, `20261128_121726.csv`, `20261128_125227.csv`, `20261128_125400.csv`, `20261128_125524.csv`, `20261128_131915.csv`); prawdziwa wysokość dla tych próbek jest w `altitude_baro`.
- **Red — `altitude_gps = 0.0`:** 27 w 27 plikach (`20261129_071110.csv`, `20261129_071710.csv`, `20261129_074407.csv`, `20261129_092740.csv`, `20261129_100718.csv`, `20261129_111343.csv`, `20261129_111724.csv`, `20261129_112133.csv`, `20261129_120338.csv`, `20261129_121328.csv`, `20261129_121910.csv`, `20261129_121931.csv`, `20261129_122450.csv`, `20261129_122720.csv`, `20261129_122832.csv`, `20261129_123421.csv`, `20261129_130851.csv`, `20261129_134940.csv`, `20261129_151943.csv`, `20261129_152300.csv`, `20261130_075540.csv`, `20261130_100956.csv`, `20261130_111757.csv`, `20261201_071024.csv`, `20261201_091346.csv`, `20261201_095716.csv`, `20261202_075012.csv`); prawdziwa wysokość dla tych próbek jest w `altitude_baro`.

**Kontrola spójności:**

| Sprawdzenie | Blue | Red |
|---|---|---|
| Nagłówek CSV v2 | OK (88) | OK w 468 niepustych; 3 puste bez nagłówka |
| UTF-8 bez BOM | OK | OK |
| CRLF w niepustych | OK | OK |
| Poprawne 13-kolumnowe wiersze | OK | OK |
| `gnss_fix_valid = 1` we wszystkich wierszach | OK (10491/10491) | OK (71050/71050) |
| Pary `.meta` bez sierot | OK | OK |

## Gdzie szukać czego

| Czego szukasz | Gdzie zajrzeć |
|---|---|
| Najszybsze próbki / zjazdy | „Najwyższa prędkość (top 5)”, „Warto zobaczyć” i maxima w podsumowaniu folderów |
| Długie ciągłe nagrania (bez dużych luk) | „Najdłuższy czas pliku”, ale sprawdź kolumnę `Max luka`; czyste przykłady: `Red/20261201_075158.csv`, `Red/20261130_091922.csv` |
| Przejazd wyciągiem / wolny ruch pod górę | `Blue/20261128_105338.csv`, `Red/20261202_140750.csv` (wzrost wysokości przy niskiej prędkości) |
| Prawie nieruchomy zapis / postój | `Red/20261202_123912.csv`, `Red/20261201_113222.csv`, `Blue/20261128_121028.csv` |
| Luki w próbkowaniu i przejścia przez północ | „Największe luki między próbkami (≥ 60 s)” oraz `Red/20261202_162042.csv` |
| Pliki brzegowe (puste, jednowierszowe, bez `.meta`) | „Anomalie i przypadki brzegowe” |
| Inny rejon dnia 2026-12-02 | `Red/20261202_085444.csv`, `Red/20261202_144458.csv`; zakres współrzędnych w tabeli dni |

## Jak aktualizować indeks

Dokumentacja tworzenia i odświeżania indeksu znajduje się w tym pliku (folder `test data/`): `INDEKS.md` jest generowany w całości przez `scripts/gen-test-data-index.mjs` (Node, bez zależności).

1. Regeneracja z katalogu repo: `node scripts/gen-test-data-index.mjs`. Skrypt nadpisuje wyłącznie `test data/INDEKS.md`.
2. Nowy folder nagrań: dopisz jego nazwę do tablicy `FOLDERS` w skrypcie (i ewentualnie skrót w `SHORT`) i uruchom skrypt. Skrypt czyta pliki `.csv`, `.csv.meta` i `record.state` tylko do odczytu.
3. Lista „Warto zobaczyć” jest ręczna: dodaj/usuń wpis w tablicy `CURATED` (folder, plik, opis). Skrypt zatrzyma się z błędem, jeśli wskażesz nieistniejący plik lub duplikat; opisy liczbowe trzeba zweryfikować ręcznie po zmianie danych.
4. Progi automatycznych sekcji (top 5, luki ≥ 60 s, serie plików jednowierszowych) są w funkcjach `topBy`, `oneRowBursts` i szablonie w `main()`.
5. Skrypt nie modyfikuje żadnego pliku w folderach nagrań i celowo nie indeksuje rootowego `test data/20260926_181420.csv`.
