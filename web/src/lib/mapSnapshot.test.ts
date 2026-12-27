// Pilnuje zawartości snapshotu OSM w `web/public/overpass-ischgl.json`:
//  - elementy leżą w obszarze mapy (albo przynajmniej go przecinają),
//  - w danych są trasy i wyciągi po obu stronach granicy (Ischgl i Samnaun),
//  - nie ma wyciągów w statusie projektu/budowy ani lin technicznych.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ISCHGL_BOUNDS, normalizeSkiData } from "./mapData.ts";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SNAPSHOT = path.join(WEB_ROOT, "public", "overpass-ischgl.json");

interface SnapshotElement {
  type: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: { lon: number; lat: number }[];
  members?: { geometry?: { lon: number; lat: number }[] }[];
}

const elements: SnapshotElement[] = JSON.parse(readFileSync(SNAPSHOT, "utf8")).elements;

function pointsOf(element: SnapshotElement): [number, number][] {
  const points: [number, number][] = [];
  for (const point of element.geometry ?? []) points.push([point.lon, point.lat]);
  for (const member of element.members ?? []) {
    for (const point of member.geometry ?? []) points.push([point.lon, point.lat]);
  }
  return points;
}

const inside = ([lon, lat]: [number, number]): boolean =>
  lon >= ISCHGL_BOUNDS[0] && lon <= ISCHGL_BOUNDS[2] && lat >= ISCHGL_BOUNDS[1] && lat <= ISCHGL_BOUNDS[3];

describe("snapshot tras", () => {
  it("każdy element z geometrią dotyka obszaru mapy", () => {
    const outside = elements
      .filter((element) => {
        const points = pointsOf(element);
        return points.length > 0 && !points.some(inside);
      })
      .map((element) => `${element.type}/${element.id}`);
    expect(outside).toEqual([]);
  });

  it("zawiera trasy i wyciągi z Ischgl oraz Samnaun", () => {
    const refs = new Set(elements.map((element) => element.tags?.ref).filter(Boolean));
    for (const ref of ["4", "1a", "60", "80"]) expect(refs.has(ref)).toBe(true);
    const lifts = elements.filter((element) => element.tags?.aerialway).map((element) => element.tags?.name ?? "");
    for (const lift of ["Pardatschgratbahn", "Silvrettabahn I", "Mullerbahn"]) expect(lifts).toContain(lift);
  });

  it("każdy wyciąg osobowy ma oficjalne godziny zimowe, a zip_line nie ma godzin", () => {
    const data = normalizeSkiData(elements as never);
    const passengerLifts = data.lifts.features.filter((feature) => feature.properties.aerialway !== "zip_line");
    expect(passengerLifts).toHaveLength(47);
    expect(passengerLifts.filter((feature) => !feature.properties.openingHours).map((feature) => feature.properties.name)).toEqual([]);
    const zipLines = data.lifts.features.filter((feature) => feature.properties.aerialway === "zip_line");
    expect(zipLines.length).toBeGreaterThan(0);
    expect(zipLines.every((feature) => feature.properties.openingHours === "")).toBe(true);

    const hoursByName = new Map(passengerLifts.map((feature) => [feature.properties.name, feature.properties.openingHours]));
    expect(hoursByName.get("Silvrettabahn I")).toBe("08:30–17:00");
    expect(hoursByName.get("Höllbodenbahn")).toBe("09:00–16:30");
    expect(hoursByName.get("Gampenbahn")).toBe("09:30–16:00");
    expect(hoursByName.get("Twinliner")).toBe("08:15–17:00");
    expect(hoursByName.get("Alp Trida Sattelbahn")).toBe("08:30–16:00");
    expect(hoursByName.get("Musellalift")).toBe("09:30–12:00, 13:00–16:00");
    expect(hoursByName.get("P3")).toBe("09:30–12:00, 13:00–16:00");
    expect(hoursByName.get("Förderband Übungsareal")).toBe("09:00–16:00");
  });

  it("normalizacja odsiewa wyciągi w statusie projektu, budowy i liny techniczne", () => {
    const data = normalizeSkiData(elements as never);
    const inactive = data.lifts.features
      .filter((feature) => ["proposed", "construction", "abandoned", "disused", "razed", "station", "explosive"].includes(feature.properties.aerialway))
      .map((feature) => feature.properties.uid);
    expect(inactive).toEqual([]);
    expect(data.lifts.features.some((feature) => /Projekt/i.test(feature.properties.name))).toBe(false);
  });
});
