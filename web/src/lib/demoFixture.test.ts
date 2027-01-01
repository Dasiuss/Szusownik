// Weryfikuje, że demo-fixture (`public/fixtures/ride.csv`) przechodzi przez
// logikę PWA i daje sensowne zjazdy z dopasowanymi trasami. Fixture jest
// syntetyczny, ale osadzony na prawdziwej geometrii Ischgl/Samnaun
// i dopasowywany do pełnego snapshotu tras, tego samego co w aplikacji.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { accelerationKmhPerS } from "./chartSeries.ts";
import { parseDeviceCsv } from "./csv.ts";
import { DEMO_SEEDED_KEY } from "./data.ts";
import { normalizeSkiData } from "./mapData.ts";
import { matchRunRoutes } from "./routeMatching.ts";
import { enrich, splitRuns } from "./runs.ts";

const FIXTURE = fileURLToPath(new URL("../../public/fixtures/ride.csv", import.meta.url));
const SKI_SNAPSHOT = fileURLToPath(new URL("../../public/overpass-ischgl.json", import.meta.url));

describe("demo fixture", () => {
  const samples = parseDeviceCsv(readFileSync(FIXTURE, "utf8"));

  it("parsuje się i jest posortowany po czasie", () => {
    expect(samples.length).toBeGreaterThan(1000);
    for (let i = 1; i < samples.length; i += 1) {
      expect(Date.parse(samples[i].t)).toBeGreaterThanOrEqual(Date.parse(samples[i - 1].t));
    }
  });

  it("daje dokładnie dwa zjazdy", () => {
    const runs = splitRuns(enrich(samples));
    expect(runs).toHaveLength(2);
    // Każdy zjazd obejmuje podejście (wyciąg) + zjazd.
    expect(runs.every((run) => run.distanceM > 1000)).toBe(true);
  });

  it("prowadzi dwiema różnymi trasami, każdą raz: 11, potem 7", () => {
    const { elements } = JSON.parse(readFileSync(SKI_SNAPSHOT, "utf8"));
    const features = normalizeSkiData(elements).lines;
    const names = splitRuns(enrich(samples)).map((run) => matchRunRoutes(features, run.samples).routeName);
    expect(names).toEqual(["11", "7"]);
  });

  it("zmiana pliku demo idzie w parze z nowym kluczem seedowania", () => {
    // Regresja: demo podmieniono z Sölden na Ischgl bez podbicia klucza, więc
    // zainstalowane aplikacje zostały ze starym przejazdem. Po regeneracji
    // fixture podbij DEMO_SEEDED_KEY i zaktualizuj oba pola tutaj.
    const text = readFileSync(FIXTURE, "utf8").replace(/\r\n/g, "\n");
    const hash = createHash("sha256").update(text).digest("hex").slice(0, 16);
    expect({ key: DEMO_SEEDED_KEY, hash }).toEqual({ key: "demo-seeded-v7", hash: "155bf7cae7e3a2b9" });
  });

  it("ma potwierdzone maksimum (zielone kryteria jakości)", () => {
    const runs = splitRuns(enrich(samples));
    expect(runs.some((run) => run.confirmedMaxSpeed !== null)).toBe(true);
    const best = Math.max(...runs.map((run) => run.confirmedMaxSpeed ?? 0));
    expect(best).toBeGreaterThan(70);
  });

  it("ma ciągły profil prędkości — bez sztucznych skoków rozdmuchujących przyspieszenie", () => {
    // Regresja: generator miał nieciągłości na granicach faz zjazdu
    // (progress 0,1 i 0,9), które dawały pik przyspieszenia dziesiątki km/h/s.
    const accel = accelerationKmhPerS(enrich(samples));
    const maxAbs = Math.max(...accel.map((value) => (value === null ? 0 : Math.abs(value))));
    expect(maxAbs).toBeLessThan(8);
  });
});
