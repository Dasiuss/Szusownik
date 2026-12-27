// Generator indeksu nagrań terenowych w `test data/INDEKS.md`.
//
// Skrypt czyta wyłącznie pliki z folderów wymienionych w FOLDERS (CSV, .meta,
// record.state) i zapisuje jedynie `test data/INDEKS.md`. Nie modyfikuje danych.
//
// Uruchomienie (z katalogu repo):
//   node scripts/gen-test-data-index.mjs

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(here, "..");
const TEST_DATA = join(REPO_ROOT, "test data");
const OUTPUT_PATH = join(TEST_DATA, "INDEKS.md");

const FOLDERS = ["Nagrania Szusownik Blue", "Nagrania Szusownik Red"];
const SHORT = {
  "Nagrania Szusownik Blue": "Blue",
  "Nagrania Szusownik Red": "Red",
};

const CSV_HEADER =
  "timestamp,lat,lon,speed,altitude_gps,heading,altitude_baro,gnss_fix_valid,gnss_fix_age_ms,gnss_satellites,gnss_satellites_age_ms,gnss_hdop,gnss_hdop_age_ms";

// Lista kuratorowana: ręcznie wybrane pliki i opisy. Skrypt sprawdza, że każdy
// wskazany plik istnieje. Po zmianie danych liczby w opisach trzeba zweryfikować.
const CURATED = [
  {
    folder: "Nagrania Szusownik Blue",
    file: "20261128_103312.csv",
    note: "najwyższa prędkość w Blue: max 80,2 km/h, 227 wierszy, 154 s, zjazd (2752 → 2519 m).",
  },
  {
    folder: "Nagrania Szusownik Blue",
    file: "20261128_082706.csv",
    note: "pełny cykl podjazd + zjazd w jednym pliku: 451 wierszy, 622 s, max 76,2 km/h, ok. 2,6 km.",
  },
  {
    folder: "Nagrania Szusownik Blue",
    file: "20261128_092622.csv",
    note: "długi ciągły zapis (wyciąg i zjazdy): 656 wierszy, 860 s, max 72,2 km/h, ok. 3,7 km.",
  },
  {
    folder: "Nagrania Szusownik Blue",
    file: "20261128_105338.csv",
    note: "wolny zapis ze wzrostem wysokości 2651 → 3252 m (max 19,9 km/h) — kandydat na przejazd wyciągiem; 617 wierszy, 1232 s.",
  },
  {
    folder: "Nagrania Szusownik Blue",
    file: "20261128_094258.csv",
    note: "długa luka 1596 s w jednym pliku: 289 wierszy, 2170 s, max 10,3 km/h.",
  },
  {
    folder: "Nagrania Szusownik Blue",
    file: "20261128_121028.csv",
    note: "plik bez `.meta` z niemal nieruchomym zapisem: 64 wiersze, 126 s, max 3,9 km/h.",
  },
  {
    folder: "Nagrania Szusownik Blue",
    file: "20261128_101910.csv",
    note: "plik bez `.meta` (nie jest listowany przez PWA): 59 wierszy, 116 s, max 4,5 km/h.",
  },
  {
    folder: "Nagrania Szusownik Blue",
    file: "20261128_133830.csv",
    note: "plik bez `.meta` mimo jazdy: 40 wierszy, 72 s, max 26,2 km/h — przypadek brzegowy.",
  },
  {
    folder: "Nagrania Szusownik Blue",
    file: "20261128_094044.csv",
    note: "początek serii 7 plików jednowierszowych 09:40:44–09:40:56 (3 z `.meta`, 4 bez).",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261202_113610.csv",
    note: "najwyższa prędkość całego zbioru: 100,2 km/h, 380 wierszy, 346 s.",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261202_144458.csv",
    note: "jeden z najszybszych zjazdów: max 97,5 km/h, 479 wierszy, 260 s, ok. 3,3 km.",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261201_075158.csv",
    note: "najwięcej wierszy w jednym pliku: 2063 wiersze, 2772 s, 11,8 km, max 93,9 km/h, bez dużych luk.",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261130_091922.csv",
    note: "długi ciągły plik z `.meta`: 1296 wierszy, 2436 s, 8,3 km, max 65,2 km/h, max luka 2 s.",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261202_151458.csv",
    note: "długi plik z luką 2452 s: 1908 wierszy, 3942 s, 10,5 km, max 78,2 km/h.",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261202_162042.csv",
    note: "rekordowa luka 48112 s (ok. 13 h 22 min) i przejście przez północ UTC: koniec 2026-12-03 05:47:40 UTC.",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261202_123912.csv",
    note: "długi zapis przy bardzo niskiej prędkości: 1534 wiersze, 3066 s, max 4,1 km/h, bez `.meta`.",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261202_140750.csv",
    note: "wolny zapis ze wzrostem wysokości 1798 → 2718 m (max 17,7 km/h) — kandydat na przejazd wyciągiem; 457 wierszy, 912 s.",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261202_085444.csv",
    note: "jeden z plików z obszaru południowo-wschodniego 2026-12-02: 777 wierszy, 1306 s, max 88,3 km/h.",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261201_113222.csv",
    note: "180 wierszy, 358 s bez `.meta`, średnio 0,2 km/h (prawie bezruch).",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261129_090303.csv",
    note: "jeden z trzech pustych plików CSV (0 B, bez nagłówka); pozostałe to 20261129_112129.csv i 20261129_151927.csv.",
  },
  {
    folder: "Nagrania Szusownik Red",
    file: "20261129_120608.csv",
    note: "początek serii 13 plików jednowierszowych 12:06:08–12:06:32 (10 z `.meta`, 3 bez).",
  },
];

const nf = (value, digits = 1) => Number(value).toFixed(digits).replace(".", ",");
const fmtBytes = (bytes) => `${bytes} B`;
const fmtTs = (ms) =>
  new Date(ms).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
const fmtDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const hourLabel = (seconds) => `${nf(seconds / 3600, 2)} h`;
const kmLabel = (meters) => `${nf(meters / 1000, 1)} km`;
const gapLabel = (seconds) => {
  if (seconds >= 3600) {
    const h = Math.floor(seconds / 3600);
    const m = Math.round((seconds % 3600) / 60);
    return `${seconds} s (${h} h ${m} min)`;
  }
  if (seconds >= 60) return `${seconds} s (${nf(seconds / 60, 1)} min)`;
  return `${seconds} s`;
};

const escapeCell = (text) => String(text).replace(/\|/g, "\\|");

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dp / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function analyseCsv(folder, name) {
  const folderPath = join(TEST_DATA, folder);
  const filePath = join(folderPath, name);
  const buf = readFileSync(filePath);
  const text = buf.toString("utf8");
  const meta = existsSync(`${filePath}.meta`);
  const bytes = statSync(filePath).size;
  const base = {
    folder,
    short: SHORT[folder],
    file: name,
    bytes,
    meta,
    empty: false,
    rows: 0,
    headerOk: true,
    hasBom: buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf,
    lineEnding: "brak",
    malformedRows: 0,
    fixValid: 0,
    fixInvalid: 0,
    fixMissing: 0,
    zeroAltRows: 0,
    distanceM: 0,
    maxSpeed: 0,
    minLat: Infinity,
    maxLat: -Infinity,
    minLon: Infinity,
    maxLon: -Infinity,
    startMs: NaN,
    endMs: NaN,
    durationS: 0,
    maxGapS: 0,
    maxGapAfterMs: NaN,
    intervals: { le2: 0, mid: 0, long: 0, veryLong: 0 },
  };

  if (bytes === 0) return { ...base, empty: true };

  const lines = text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  base.lineEnding = text.includes("\r\n") ? "CRLF" : "LF";
  base.headerOk = lines[0] === CSV_HEADER;
  const dataLines = lines.slice(1).filter((line) => line.length > 0);
  base.rows = dataLines.length;
  if (base.rows === 0) return base;

  const rows = dataLines.map((line) => line.split(","));
  const timestamps = [];
  const speeds = [];

  for (const row of rows) {
    if (row.length !== 13) base.malformedRows++;
    const t = Date.parse(row[0]);
    timestamps.push(t);
    const lat = Number(row[1]);
    const lon = Number(row[2]);
    const speed = Number(row[3]);
    const altGps = Number(row[4]);
    speeds.push(speed);
    base.maxSpeed = Math.max(base.maxSpeed, speed);
    if (altGps === 0) base.zeroAltRows++;
    const fix = Number(row[7]);
    if (row[7] === "" || !Number.isFinite(fix)) base.fixMissing++;
    else if (fix === 1) base.fixValid++;
    else base.fixInvalid++;
    base.minLat = Math.min(base.minLat, lat);
    base.maxLat = Math.max(base.maxLat, lat);
    base.minLon = Math.min(base.minLon, lon);
    base.maxLon = Math.max(base.maxLon, lon);
  }

  const validTimestamps = timestamps.filter((t) => Number.isFinite(t));
  base.startMs = validTimestamps[0];
  base.endMs = validTimestamps[validTimestamps.length - 1];
  base.durationS = Math.round((base.endMs - base.startMs) / 1000);
  base.avgSpeed = speeds.reduce((a, b) => a + b, 0) / speeds.length;

  for (let i = 1; i < timestamps.length; i++) {
    const dt = (timestamps[i] - timestamps[i - 1]) / 1000;
    if (dt <= 2) base.intervals.le2++;
    else if (dt <= 5) base.intervals.mid++;
    else if (dt <= 20) base.intervals.long++;
    else base.intervals.veryLong++;
    if (dt > base.maxGapS) {
      base.maxGapS = dt;
      base.maxGapAfterMs = timestamps[i];
    }
    base.distanceM += haversineMeters(
      Number(rows[i - 1][1]),
      Number(rows[i - 1][2]),
      Number(rows[i][1]),
      Number(rows[i][2]),
    );
  }
  base.maxGapS = Math.round(base.maxGapS);
  return base;
}

function loadFolder(folder) {
  const folderPath = join(TEST_DATA, folder);
  if (!existsSync(folderPath) || !statSync(folderPath).isDirectory()) {
    throw new Error(`Brak folderu nagrań: ${folder}`);
  }
  const allNames = readdirSync(folderPath);
  const csvNames = allNames.filter((n) => n.endsWith(".csv")).sort();
  const metaNames = new Set(allNames.filter((n) => n.endsWith(".csv.meta")));
  const orphanMeta = [...metaNames].filter(
    (metaName) => !csvNames.includes(metaName.slice(0, -5)),
  );
  const files = csvNames.map((name) => analyseCsv(folder, name));
  const metaMismatch = csvNames.filter((name) => {
    if (!metaNames.has(`${name}.meta`)) return false;
    const content = readFileSync(join(folderPath, `${name}.meta`), "utf8").replace(/\r\n/g, "\n");
    return content !== `v=1\ncsv=/${name}\n`;
  });
  return { folder, short: SHORT[folder], files, orphanMeta, metaMismatch };
}

function folderSummary(group) {
  const nonEmpty = group.files.filter((f) => !f.empty);
  const rows = nonEmpty.reduce((a, f) => a + f.rows, 0);
  const durationS = nonEmpty.reduce((a, f) => a + f.durationS, 0);
  const distanceM = nonEmpty.reduce((a, f) => a + f.distanceM, 0);
  const maxSpeed = Math.max(...nonEmpty.map((f) => f.maxSpeed));
  const startMs = Math.min(...nonEmpty.map((f) => f.startMs));
  const endMs = Math.max(...nonEmpty.map((f) => f.endMs));
  const bbox = {
    minLat: Math.min(...nonEmpty.map((f) => f.minLat)),
    maxLat: Math.max(...nonEmpty.map((f) => f.maxLat)),
    minLon: Math.min(...nonEmpty.map((f) => f.minLon)),
    maxLon: Math.max(...nonEmpty.map((f) => f.maxLon)),
  };
  const fixValid = nonEmpty.reduce((a, f) => a + f.fixValid, 0);
  const fixInvalid = nonEmpty.reduce((a, f) => a + f.fixInvalid, 0);
  const fixMissing = nonEmpty.reduce((a, f) => a + f.fixMissing, 0);
  return {
    csvCount: group.files.length,
    metaCount: group.files.filter((f) => f.meta).length,
    rows,
    durationS,
    distanceM,
    maxSpeed,
    startMs,
    endMs,
    bbox,
    fixValid,
    fixInvalid,
    fixMissing,
    empty: group.files.filter((f) => f.empty),
    oneRow: nonEmpty.filter((f) => f.rows === 1),
    noMeta: group.files.filter((f) => !f.meta),
    nonEmpty,
    zeroAltRows: nonEmpty.reduce((a, f) => a + f.zeroAltRows, 0),
    zeroAltFiles: nonEmpty.filter((f) => f.zeroAltRows > 0),
    headerMismatch: nonEmpty.filter((f) => !f.headerOk),
    bomFiles: group.files.filter((f) => f.hasBom),
    nonCrlf: nonEmpty.filter((f) => f.lineEnding !== "CRLF"),
    malformedRows: nonEmpty.reduce((a, f) => a + f.malformedRows, 0),
    maxGapFiles: nonEmpty.filter((f) => f.maxGapS >= 60),
  };
}

function daySummary(group) {
  const days = new Map();
  for (const file of group.files) {
    const day = file.file.slice(0, 8);
    if (!days.has(day)) {
      days.set(day, {
        folder: group.short,
        day,
        csv: 0,
        meta: 0,
        empty: 0,
        rows: 0,
        durationS: 0,
        distanceM: 0,
        maxSpeed: 0,
        maxGapS: 0,
        minLat: Infinity,
        maxLat: -Infinity,
        minLon: Infinity,
        maxLon: -Infinity,
        startMs: Infinity,
        endMs: -Infinity,
        crossMidnight: [],
      });
    }
    const d = days.get(day);
    d.csv++;
    if (file.meta) d.meta++;
    if (file.empty) {
      d.empty++;
      continue;
    }
    d.rows += file.rows;
    d.durationS += file.durationS;
    d.distanceM += file.distanceM;
    d.maxSpeed = Math.max(d.maxSpeed, file.maxSpeed);
    d.maxGapS = Math.max(d.maxGapS, file.maxGapS);
    d.minLat = Math.min(d.minLat, file.minLat);
    d.maxLat = Math.max(d.maxLat, file.maxLat);
    d.minLon = Math.min(d.minLon, file.minLon);
    d.maxLon = Math.max(d.maxLon, file.maxLon);
    d.startMs = Math.min(d.startMs, file.startMs);
    d.endMs = Math.max(d.endMs, file.endMs);
    if (fmtDay(file.startMs) !== fmtDay(file.endMs)) d.crossMidnight.push(file);
  }
  return [...days.values()].sort((a, b) => {
    if (a.folder !== b.folder) return a.folder === "Blue" ? -1 : 1;
    return a.day.localeCompare(b.day);
  });
}

function oneRowBursts(group) {
  const one = group.files
    .filter((f) => !f.empty && f.rows === 1)
    .sort((a, b) => a.startMs - b.startMs);
  const bursts = [];
  for (const file of one) {
    const last = bursts[bursts.length - 1];
    if (last && file.startMs - last.endMs <= 60_000) {
      last.endMs = file.startMs;
      last.files.push(file);
    } else {
      bursts.push({ startMs: file.startMs, endMs: file.startMs, files: [file] });
    }
  }
  return bursts;
}

function decodeRecordState(raw) {
  const parts = raw.trim().split(",");
  if (parts.length !== 8 || parts[0] !== "1") return "nieznany format";
  const confirmed = Number(parts[1]) / 10;
  const provisional = Number(parts[3]) / 10;
  const syncing = Number(parts[6]) / 10;
  const bits = [
    `potwierdzony rekord ${nf(confirmed, 1)} km/h`,
    `needsPwaSync=${parts[2]}`,
  ];
  if (parts[3] === "0") bits.push("brak kandydata prowizorycznego");
  else bits.push(`prowizoryczny ${nf(provisional, 1)} km/h @ ${parts[4]}`);
  bits.push(`syncActive=${parts[5]}`);
  if (parts[5] === "1") bits.push(`synchronizowany ${nf(syncing, 1)} km/h @ ${parts[7]}`);
  return bits.join(", ");
}

function readRecordState(folder) {
  const path = join(TEST_DATA, folder, "record.state");
  if (!existsSync(path)) return null;
  const raw = readFileSync(path, "utf8").trim();
  return { raw, decoded: decodeRecordState(raw) };
}

function topBy(files, selector, count) {
  return [...files].sort((a, b) => selector(b) - selector(a)).slice(0, count);
}

function fileTableRow(f, extra = "") {
  return `| ${f.short} | \`${f.file}\` | ${f.rows} | ${f.durationS} s | ${nf(f.maxSpeed, 1)} | ${nf(f.avgSpeed ?? 0, 1)} | ${kmLabel(f.distanceM)} | ${f.maxGapS} s${extra} |`;
}

function main() {
  // Walidacja listy kuratorowanej zanim cokolwiek zostanie zapisane.
  const seenCurated = new Set();
  for (const entry of CURATED) {
    if (!FOLDERS.includes(entry.folder)) {
      throw new Error(`CURATED: nieznany folder ${entry.folder}`);
    }
    const key = `${entry.folder}/${entry.file}`;
    if (seenCurated.has(key)) throw new Error(`CURATED: duplikat ${key}`);
    seenCurated.add(key);
    if (!existsSync(join(TEST_DATA, entry.folder, entry.file))) {
      throw new Error(`CURATED: brak pliku ${key}`);
    }
  }

  const groups = FOLDERS.map(loadFolder);
  const summaries = new Map(groups.map((g) => [g.folder, folderSummary(g)]));
  const allFiles = groups.flatMap((g) => g.files);
  const nonEmptyAll = allFiles.filter((f) => !f.empty);

  const totalIntervals = nonEmptyAll.reduce(
    (acc, f) => {
      acc.le2 += f.intervals.le2;
      acc.mid += f.intervals.mid;
      acc.long += f.intervals.long;
      acc.veryLong += f.intervals.veryLong;
      return acc;
    },
    { le2: 0, mid: 0, long: 0, veryLong: 0 },
  );
  const intervalTotal =
    totalIntervals.le2 + totalIntervals.mid + totalIntervals.long + totalIntervals.veryLong;

  const out = [];
  const push = (line = "") => out.push(line);

  push("# Indeks nagrań terenowych");
  push();
  push(
    "> **Plik generowany.** Źródło: `scripts/gen-test-data-index.mjs`. Uruchom `node scripts/gen-test-data-index.mjs` z katalogu repo; nie edytuj tego pliku ręcznie — zmieniaj skrypt i regeneruj.",
  );
  push();
  push(
    "Indeks obejmuje wyłącznie foldery `test data/Nagrania Szusownik Blue` i `test data/Nagrania Szusownik Red` (nagrania z 2026-11-28 do 2026-12-03 UTC). Nie obejmuje starego pliku `test data/20260926_181420.csv` ani pozostałych fixture’ów projektu. Pliki nagrań pozostają nietknięte — skrypt tylko je czyta.",
  );
  push();
  push(
    "Skróty w tabelach: **Blue** = `Nagrania Szusownik Blue`, **Red** = `Nagrania Szusownik Red`. Czasy są w UTC. `Czas` pliku to ostatni − pierwszy znacznik czasu (zawiera luki wewnątrz pliku). `Dystans` to suma odległości haversine między kolejnymi próbkami. `Max luka` to największy odstęp między kolejnymi próbkami w pliku.",
  );
  push();

  push("## Struktura danych");
  push();
  push("- Nazwa CSV: `YYYYMMDD_HHMMSS.csv` — data i czas UTC startu pliku.");
  push(
    "- CSV v2 ma nagłówek `timestamp,lat,lon,speed,altitude_gps,heading,altitude_baro,gnss_fix_valid,gnss_fix_age_ms,gnss_satellites,gnss_satellites_age_ms,gnss_hdop,gnss_hdop_age_ms`; `speed` jest w km/h (Doppler), wysokości w m, `heading` w stopniach.",
  );
  push(
    "- Plik `<nazwa>.csv.meta` (`v=1`, `csv=/<nazwa>`) powstaje po potwierdzonym ruchu (> 5 km/h przez 3 s); PWA listuje wyłącznie pliki z `.meta`. Pliki bez `.meta` zostają na karcie, ale nie są listowane. W tych folderach nie ma plików `.rest`.",
  );
  push(
    `- Odstępy między próbkami (wszystkie niepuste pliki): ≤2 s — ${totalIntervals.le2}, 3–5 s — ${totalIntervals.mid}, 6–20 s — ${totalIntervals.long}, >20 s — ${totalIntervals.veryLong} (łącznie ${intervalTotal} odstępów).`,
  );
  push(
    "- `record.state` to plik stanu globalnego rekordu ze SD (nie jest CSV i nie ma `.meta`); poniżej surowa treść i dekodowanie.",
  );
  push();

  push("| Folder | `record.state` (surowy) | Znaczenie |");
  push("|---|---|---|");
  for (const group of groups) {
    const state = readRecordState(group.folder);
    if (state) {
      push(
        `| ${group.short} | \`${escapeCell(state.raw)}\` | ${escapeCell(state.decoded)} |`,
      );
    } else {
      push(`| ${group.short} | — | brak pliku |`);
    }
  }
  push();

  push("## Podsumowanie folderów");
  push();
  push(
    "| Folder | CSV | `.meta` | Wiersze | Czas (suma) | Zakres czasów | Obszar (lat / lon) | Max km/h | Dystans | Puste | 1-wiersz. | Bez `.meta` | Fix ważny |",
  );
  push("|---|---:|---:|---:|---:|---|---|---:|---:|---:|---:|---:|---|");
  for (const group of groups) {
    const s = summaries.get(group.folder);
    const fixText = `${s.fixValid}/${s.rows}${s.fixInvalid || s.fixMissing ? ` (błędne: ${s.fixInvalid}, brak: ${s.fixMissing})` : ""}`;
    push(
      `| ${group.short} | ${s.csvCount} | ${s.metaCount} | ${s.rows} | ${hourLabel(s.durationS)} | ${fmtTs(s.startMs)} – ${fmtTs(s.endMs)} | ${nf(s.bbox.minLat, 3)}–${nf(s.bbox.maxLat, 3)} / ${nf(s.bbox.minLon, 3)}–${nf(s.bbox.maxLon, 3)} | ${nf(s.maxSpeed, 1)} | ${kmLabel(s.distanceM)} | ${s.empty.length} | ${s.oneRow.length} | ${s.noMeta.length} | ${fixText} |`,
    );
  }
  push();
  push(
    "Czas i dystans folderu to sumy po plikach (z lukami wewnątrz plików). Zbiór obejmuje okolice 46,9–47,0 N / 10,9–11,0 E; w dniu 2026-12-02 pojawia się dodatkowo obszar południowo-wschodni (46,85–46,90 N / 11,04–11,08 E).",
  );
  push();

  push("## Podsumowanie wg dni");
  push();
  push(
    "| Folder | Dzień (z nazw plików) | CSV | `.meta` | Wiersze | Czas (suma) | Max km/h | Dystans | Obszar (lat / lon) | Max luka | Uwagi |",
  );
  push("|---|---|---:|---:|---:|---:|---:|---:|---|---:|---|");
  for (const group of groups) {
    for (const d of daySummary(group)) {
      const notes = [];
      if (d.empty) notes.push(`${d.empty} puste CSV`);
      if (d.crossMidnight.length) {
        notes.push(
          `przejście przez północ UTC: ${d.crossMidnight.map((f) => `\`${f.file}\` (koniec ${fmtTs(f.endMs)})`).join(", ")}`,
        );
      }
      push(
        `| ${d.folder} | ${d.day} | ${d.csv} | ${d.meta} | ${d.rows} | ${hourLabel(d.durationS)} | ${nf(d.maxSpeed, 1)} | ${kmLabel(d.distanceM)} | ${nf(d.minLat, 3)}–${nf(d.maxLat, 3)} / ${nf(d.minLon, 3)}–${nf(d.maxLon, 3)} | ${d.maxGapS} s | ${notes.join("; ") || "—"} |`,
      );
    }
  }
  push();

  push("## Warto zobaczyć (lista kuratorowana)");
  push();
  push(
    "Ręcznie wybrane pliki; skrypt sprawdza tylko, że istnieją (opisy nie są przeliczane automatycznie).",
  );
  push();
  push("| Folder | Plik | Dlaczego warto |");
  push("|---|---|---|");
  for (const entry of CURATED) {
    push(`| ${SHORT[entry.folder]} | \`${entry.file}\` | ${escapeCell(entry.note)} |`);
  }
  push();

  push("## Automatyczne wyróżnienia");
  push();
  push("### Najwyższa prędkość (top 5)");
  push();
  push("| Folder | Plik | Wiersze | Czas | Max km/h | Śr. km/h | Dystans | Max luka |");
  push("|---|---|---:|---:|---:|---:|---:|---:|");
  for (const f of topBy(allFiles, (x) => x.maxSpeed, 5)) push(fileTableRow(f));
  push();
  push("### Najdłuższy czas pliku (top 5)");
  push();
  push("| Folder | Plik | Wiersze | Czas | Max km/h | Śr. km/h | Dystans | Max luka |");
  push("|---|---|---:|---:|---:|---:|---:|---:|");
  for (const f of topBy(nonEmptyAll, (x) => x.durationS, 5)) push(fileTableRow(f));
  push();
  push("### Największe luki między próbkami (≥ 60 s)");
  push();
  push("| Folder | Plik | Max luka | Następna próbka po luce (UTC) | Wiersze | Czas pliku |");
  push("|---|---|---:|---|---:|---:|");
  for (const f of topBy(nonEmptyAll.filter((x) => x.maxGapS >= 60), (x) => x.maxGapS, 20)) {
    push(`| ${f.short} | \`${f.file}\` | ${gapLabel(f.maxGapS)} | ${fmtTs(f.maxGapAfterMs)} | ${f.rows} | ${f.durationS} s |`);
  }
  push();

  push("### Anomalie i przypadki brzegowe");
  push();
  for (const group of groups) {
    const s = summaries.get(group.folder);
    const emptyText = s.empty.length
      ? s.empty.map((f) => `\`${f.file}\` (${fmtBytes(f.bytes)})`).join(", ")
      : "brak";
    push(`- **${group.short} — puste pliki CSV:** ${emptyText}.`);
  }
  push();
  push("**Pliki jednowierszowe — serie:**");
  push();
  push("| Folder | Zakres plików | Liczba plików | Rozpiętość | Z `.meta` | Bez `.meta` |");
  push("|---|---|---:|---:|---:|---:|");
  for (const group of groups) {
    for (const b of oneRowBursts(group)) {
      const first = b.files[0].file;
      const last = b.files[b.files.length - 1].file;
      const range = first === last ? `\`${first}\`` : `\`${first}\` … \`${last}\``;
      const span = Math.round((b.endMs - b.startMs) / 1000);
      push(
        `| ${group.short} | ${range} | ${b.files.length} | ${span} s | ${b.files.filter((f) => f.meta).length} | ${b.files.filter((f) => !f.meta).length} |`,
      );
    }
  }
  push();
  push("**Pliki bez `.meta` (w tym puste):**");
  push();
  for (const group of groups) {
    const s = summaries.get(group.folder);
    push(`- ${group.short} (${s.noMeta.length}): ${s.noMeta.map((f) => `\`${f.file}\``).join(", ")}`);
  }
  push();
  for (const group of groups) {
    const s = summaries.get(group.folder);
    const zeroNote = s.zeroAltFiles.length
      ? `${s.zeroAltRows} w ${s.zeroAltFiles.length} plikach`
      : "0";
    const zeroFiles = s.zeroAltFiles.length
      ? ` (${s.zeroAltFiles.map((f) => `\`${f.file}\``).join(", ")})`
      : "";
    push(
      `- **${group.short} — \`altitude_gps = 0.0\`:** ${zeroNote}${zeroFiles}; prawdziwa wysokość dla tych próbek jest w \`altitude_baro\`.`,
    );
  }
  push();
  push("**Kontrola spójności:**");
  push();
  push("| Sprawdzenie | Blue | Red |");
  push("|---|---|---|");
  {
    const rowsChecks = [
      [
        "Nagłówek CSV v2",
        (s) => {
          const bad = s.headerMismatch.length;
          const empty = s.empty.length;
          if (bad === 0 && empty === 0) return `OK (${s.nonEmpty.length})`;
          if (bad === 0 && empty > 0) {
            return `OK w ${s.nonEmpty.length} niepustych; ${empty} puste bez nagłówka`;
          }
          return `${bad} niezgodnych`;
        },
      ],
      ["UTF-8 bez BOM", (s) => (s.bomFiles.length ? `${s.bomFiles.length} z BOM` : "OK")],
      ["CRLF w niepustych", (s) => (s.nonCrlf.length ? `${s.nonCrlf.length} z LF` : "OK")],
      [
        "Poprawne 13-kolumnowe wiersze",
        (s) => (s.malformedRows ? `${s.malformedRows} uszkodzonych` : "OK"),
      ],
      [
        "`gnss_fix_valid = 1` we wszystkich wierszach",
        (s) =>
          s.fixInvalid || s.fixMissing
            ? `błędne: ${s.fixInvalid}, brak: ${s.fixMissing}`
            : `OK (${s.fixValid}/${s.rows})`,
      ],
    ];
    for (const [label, fn] of rowsChecks) {
      const cells = groups.map((g) => fn(summaries.get(g.folder)));
      push(`| ${label} | ${cells.join(" | ")} |`);
    }
    const metaCells = groups.map((g) => {
      const parts = [];
      if (g.orphanMeta.length) parts.push(`sieroty: ${g.orphanMeta.length}`);
      if (g.metaMismatch.length) parts.push(`zła treść: ${g.metaMismatch.length}`);
      return parts.length ? parts.join(", ") : "OK";
    });
    push(`| Pary \`.meta\` bez sierot | ${metaCells.join(" | ")} |`);
  }
  push();

  push("## Gdzie szukać czego");
  push();
  push("| Czego szukasz | Gdzie zajrzeć |");
  push("|---|---|");
  push(
    "| Najszybsze próbki / zjazdy | „Najwyższa prędkość (top 5)”, „Warto zobaczyć” i maxima w podsumowaniu folderów |",
  );
  push(
    "| Długie ciągłe nagrania (bez dużych luk) | „Najdłuższy czas pliku”, ale sprawdź kolumnę `Max luka`; czyste przykłady: `Red/20261201_075158.csv`, `Red/20261130_091922.csv` |",
  );
  push(
    "| Przejazd wyciągiem / wolny ruch pod górę | `Blue/20261128_105338.csv`, `Red/20261202_140750.csv` (wzrost wysokości przy niskiej prędkości) |",
  );
  push(
    "| Prawie nieruchomy zapis / postój | `Red/20261202_123912.csv`, `Red/20261201_113222.csv`, `Blue/20261128_121028.csv` |",
  );
  push(
    "| Luki w próbkowaniu i przejścia przez północ | „Największe luki między próbkami (≥ 60 s)” oraz `Red/20261202_162042.csv` |",
  );
  push(
    "| Pliki brzegowe (puste, jednowierszowe, bez `.meta`) | „Anomalie i przypadki brzegowe” |",
  );
  push(
    "| Inny rejon dnia 2026-12-02 | `Red/20261202_085444.csv`, `Red/20261202_144458.csv`; zakres współrzędnych w tabeli dni |",
  );
  push();

  push("## Jak aktualizować indeks");
  push();
  push(
    "Dokumentacja tworzenia i odświeżania indeksu znajduje się w tym pliku (folder `test data/`): `INDEKS.md` jest generowany w całości przez `scripts/gen-test-data-index.mjs` (Node, bez zależności).",
  );
  push();
  push("1. Regeneracja z katalogu repo: `node scripts/gen-test-data-index.mjs`. Skrypt nadpisuje wyłącznie `test data/INDEKS.md`.",);
  push(
    "2. Nowy folder nagrań: dopisz jego nazwę do tablicy `FOLDERS` w skrypcie (i ewentualnie skrót w `SHORT`) i uruchom skrypt. Skrypt czyta pliki `.csv`, `.csv.meta` i `record.state` tylko do odczytu.",
  );
  push(
    "3. Lista „Warto zobaczyć” jest ręczna: dodaj/usuń wpis w tablicy `CURATED` (folder, plik, opis). Skrypt zatrzyma się z błędem, jeśli wskażesz nieistniejący plik lub duplikat; opisy liczbowe trzeba zweryfikować ręcznie po zmianie danych.",
  );
  push(
    "4. Progi automatycznych sekcji (top 5, luki ≥ 60 s, serie plików jednowierszowych) są w funkcjach `topBy`, `oneRowBursts` i szablonie w `main()`.",
  );
  push(
    "5. Skrypt nie modyfikuje żadnego pliku w folderach nagrań i celowo nie indeksuje rootowego `test data/20260926_181420.csv`.",
  );
  push();

  const output = `${out.join("\n")}`;
  writeFileSync(OUTPUT_PATH, output, "utf8");
  console.log(`Zapisano ${OUTPUT_PATH} (${output.length} znaków)`);
}

main();
