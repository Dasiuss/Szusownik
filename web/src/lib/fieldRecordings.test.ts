// Regresja na nagraniach terenowych z obu urządzeń (`test data/`). Liczby są
// zapisem dzisiejszego wyniku analizy, nie zmierzoną prawdą o jeździe: świadoma
// zmiana parsera, cięcia zjazdów albo potwierdzania rekordów ma je zaktualizować.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readDeviceCsv } from "./csv.ts";
import { analyzeMergedSamples, type SampleSource } from "./runs.ts";

const timezone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Vienna"; // dni są lokalne, wynik nie może zależeć od komputera
});
afterAll(() => {
  if (timezone === undefined) delete process.env.TZ;
  else process.env.TZ = timezone;
});

function summarize(device: "Blue" | "Red") {
  const dir = fileURLToPath(new URL(`../../../test data/Nagrania Szusownik ${device}/`, import.meta.url));
  const sources: SampleSource[] = [];
  const unreadable: string[] = [];
  let skippedRows = 0;
  let samples = 0;
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".csv")).sort()) {
    try {
      const parsed = readDeviceCsv(readFileSync(dir + file, "utf8"));
      skippedRows += parsed.skipped.length;
      samples += parsed.samples.length;
      sources.push({ file, samples: parsed.samples });
    } catch {
      unreadable.push(file);
    }
  }
  const days = analyzeMergedSamples(sources).map(({ dayKey, runs }) => ({
    dayKey,
    runs: runs.length,
    confirmed: runs.filter((run) => run.confirmedMaxSpeed !== null).length,
    km: Math.round(runs.reduce((sum, run) => sum + run.distanceM, 0) / 100) / 10,
    max: Math.max(0, ...runs.map((run) => run.confirmedMaxSpeed ?? 0)),
  }));
  return { unreadable, skippedRows, samples, days };
}

describe("nagrania terenowe", () => {
  it("Szusownik Blue: zjazdy, dystans i rekordy bez zmian", () => {
    expect(summarize("Blue")).toMatchInlineSnapshot(`
      {
        "days": [
          {
            "confirmed": 19,
            "dayKey": "2026-11-28",
            "km": 26.3,
            "max": 80.2,
            "runs": 51,
          },
        ],
        "samples": 10491,
        "skippedRows": 0,
        "unreadable": [],
      }
    `);
  }, 60_000);

  it("Szusownik Red: zjazdy, dystans i rekordy bez zmian", () => {
    expect(summarize("Red")).toMatchInlineSnapshot(`
      {
        "days": [
          {
            "confirmed": 23,
            "dayKey": "2026-11-29",
            "km": 46.4,
            "max": 84.2,
            "runs": 85,
          },
          {
            "confirmed": 13,
            "dayKey": "2026-11-30",
            "km": 58.3,
            "max": 79.1,
            "runs": 59,
          },
          {
            "confirmed": 29,
            "dayKey": "2026-12-01",
            "km": 62.7,
            "max": 93.9,
            "runs": 57,
          },
          {
            "confirmed": 25,
            "dayKey": "2026-12-02",
            "km": 67.3,
            "max": 100.2,
            "runs": 63,
          },
          {
            "confirmed": 0,
            "dayKey": "2026-12-03",
            "km": 0,
            "max": 0,
            "runs": 2,
          },
        ],
        "samples": 71050,
        "skippedRows": 0,
        "unreadable": [
          "20261129_090303.csv",
          "20261129_112129.csv",
          "20261129_151927.csv",
        ],
      }
    `);
  }, 60_000);
});
