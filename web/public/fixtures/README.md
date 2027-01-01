# Fixture PWA — demo (generowane)

Plik `ride.csv` to **generowane** dane demonstracyjne, a nie nagranie z
urządzenia: syntetyczny dzień narciarski osadzony na prawdziwej geometrii OSM
Ischgl/Samnaun. Powstaje z `scripts/gen-demo-ride.mjs` na podstawie
`scripts/data/demo-ischgl.json` (Flimjochbahn + zjazd trasą `11`, potem
Velillbahn + zjazd trasą `7`; 2 zjazdy). Format to poprawny CSV v2, ale wartości GNSS są
modelowane. Szczegóły: `docs/wymagania-PWA.md` §8.

Przy seedowaniu PWA przesuwa timestampy do bieżącego czasu i zapisuje plik jako
`demo-ride.csv` (`DEMO_SOURCE_FILE`). Osierocone pliki `demo-*` są usuwane.

Regeneracja fixture (development):

1. (Opcjonalnie) podmień snapshot geometrii `scripts/data/demo-ischgl.json`.
2. Uruchom generator: `node scripts/gen-demo-ride.mjs` albo `npm run gen:demo`
   (w `web/`).
3. Zwiększ wersję klucza `DEMO_SEEDED_KEY` w `web/src/lib/data.ts`, żeby
   istniejące instalacje pobrały nowy plik, i zaktualizuj klucz oraz hash w
   `web/src/lib/demoFixture.test.ts` (test pilnuje, żeby szły w parze).

Plik musi mieć nagłówek v2:

```text
timestamp,lat,lon,speed,altitude_gps,heading,altitude_baro,gnss_fix_valid,gnss_fix_age_ms,gnss_satellites,gnss_satellites_age_ms,gnss_hdop,gnss_hdop_age_ms
```

Fixture powinien zawierać co najmniej **2 zjazdy** (tu: 2 zjazdy, każdy = wyciąg
+ zjazd). Zmiany pilnuje `web/src/lib/demoFixture.test.ts`.
