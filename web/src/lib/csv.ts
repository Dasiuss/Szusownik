import Papa from "papaparse";

export interface Sample {
  t: string; // timestamp z urządzenia (ISO) — przy >1 Hz może powtarzać się
  lat: number;
  lon: number;
  speed: number; // km/h (Doppler z urządzenia)
  altGps: number; // m (wysokość z GPS)
  hdg: number; // stopnie
  altBaro: number; // m (wysokość barometryczna, standardowa atmosfera)
  gnssFixValid: boolean | null;
  gnssFixAgeMs: number | null;
  gnssSatellites: number | null;
  gnssSatellitesAgeMs: number | null;
  gnssHdop: number | null;
  gnssHdopAgeMs: number | null;
}

export const DEVICE_CSV_V2_HEADER =
  "timestamp,lat,lon,speed,altitude_gps,heading,altitude_baro,gnss_fix_valid,gnss_fix_age_ms,gnss_satellites,gnss_satellites_age_ms,gnss_hdop,gnss_hdop_age_ms";

function requiredNumber(value: unknown, name: string): number {
  const raw = typeof value === "string" ? value.trim() : "";
  const number = raw ? Number(raw) : NaN;
  if (!Number.isFinite(number)) throw new Error(`Złe pole ${name}: ${String(value)}`);
  return number;
}

function optionalNumber(value: unknown, name: string, integer = false): number | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  const number = Number(raw);
  if (!Number.isFinite(number) || number < 0 || (integer && !Number.isInteger(number))) {
    throw new Error(`Złe pole ${name}: ${String(value)}`);
  }
  return number;
}

function optionalBoolean(value: unknown, name: string): boolean | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  if (raw === "1") return true;
  if (raw === "0") return false;
  throw new Error(`Złe pole ${name}: ${String(value)}`);
}

/** Wiersz pominięty jako uszkodzony; `line` = numer linii w pliku (od 1). */
export interface SkippedRow {
  line: number;
  reason: string;
}

export interface DeviceCsv {
  samples: Sample[];
  skipped: SkippedRow[];
}

const DEVICE_CSV_COLUMNS = DEVICE_CSV_V2_HEADER.split(",").length;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

function requiredInRange(value: unknown, name: string, limit: number): number {
  const number = requiredNumber(value, name);
  if (Math.abs(number) > limit) throw new Error(`Złe pole ${name}: ${String(value)}`);
  return number;
}

function parseRow(row: string[]): Sample {
  if (row.length !== DEVICE_CSV_COLUMNS) {
    throw new Error(`Liczba pól ${row.length} zamiast ${DEVICE_CSV_COLUMNS}`);
  }
  const t = row[0].trim();
  if (!ISO_UTC.test(t) || !Number.isFinite(Date.parse(t))) throw new Error(`Zły timestamp: ${t}`);
  return {
    t,
    lat: requiredInRange(row[1], "lat", 90),
    lon: requiredInRange(row[2], "lon", 180),
    speed: requiredNumber(row[3], "speed"),
    altGps: requiredNumber(row[4], "altitude_gps"),
    hdg: requiredNumber(row[5], "heading"),
    altBaro: requiredNumber(row[6], "altitude_baro"),
    gnssFixValid: optionalBoolean(row[7], "gnss_fix_valid"),
    gnssFixAgeMs: optionalNumber(row[8], "gnss_fix_age_ms", true),
    gnssSatellites: optionalNumber(row[9], "gnss_satellites", true),
    gnssSatellitesAgeMs: optionalNumber(row[10], "gnss_satellites_age_ms", true),
    gnssHdop: optionalNumber(row[11], "gnss_hdop"),
    gnssHdopAgeMs: optionalNumber(row[12], "gnss_hdop_age_ms", true),
  };
}

/**
 * Parsuje surowy CSV v2; puste metryki GNSS pozostają null. Uszkodzony wiersz
 * (np. po błędzie zapisu na kartę) jest pomijany i zgłaszany w `skipped`, żeby
 * nie skreślał całej jazdy. Zły nagłówek nadal odrzuca cały plik.
 */
export function readDeviceCsv(text: string): DeviceCsv {
  const rows = Papa.parse<string[]>(text, {
    delimiter: ",",
    newline: "\n",
    // Firmware nie używa cudzysłowów. Domyślny `"` w uszkodzonym wierszu
    // połknąłby kolejne, poprawne linie, więc podstawiamy znak spoza tekstu.
    quoteChar: "\uFFFF",
  }).data;

  const header = (rows[0] ?? []).map((field) => field.trim()).join(",");
  if (header !== DEVICE_CSV_V2_HEADER) {
    throw new Error(`Nieobsługiwany nagłówek CSV: ${header}`);
  }

  const samples: Sample[] = [];
  const skipped: SkippedRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row.length === 1 && !row[0].trim()) continue; // pusta linia
    try {
      samples.push(parseRow(row));
    } catch (error) {
      skipped.push({ line: i + 1, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { samples, skipped };
}

/** Same poprawne próbki z CSV v2 (patrz `readDeviceCsv`). */
export function parseDeviceCsv(text: string): Sample[] {
  return readDeviceCsv(text).samples;
}

export function serializeDeviceCsvV2(samples: Sample[]): string {
  const rows = samples.map((sample) => [
    sample.t,
    sample.lat,
    sample.lon,
    sample.speed,
    sample.altGps,
    sample.hdg,
    sample.altBaro,
    sample.gnssFixValid === null ? "" : sample.gnssFixValid ? 1 : 0,
    sample.gnssFixAgeMs ?? "",
    sample.gnssSatellites ?? "",
    sample.gnssSatellitesAgeMs ?? "",
    sample.gnssHdop ?? "",
    sample.gnssHdopAgeMs ?? "",
  ].join(","));
  return [DEVICE_CSV_V2_HEADER, ...rows].join("\n") + "\n";
}
