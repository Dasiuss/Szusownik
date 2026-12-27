// Zachowanie danych tras względem obszaru mapy:
//  - trasy i wyciągi są przycinane do bboxa (żeby nie rysowały się poza mapą),
//  - wyciągi w statusie „projekt"/„w budowie"/„nieczynny" nie są pokazywane.

import { describe, expect, it } from "vitest";
import { clipSkiDataToBounds, normalizeSkiData, ISCHGL_BOUNDS, type SkiData } from "./mapData.ts";

const BOUNDS: [number, number, number, number] = ISCHGL_BOUNDS;

function element(id: number, tags: Record<string, string>, coordinates: [number, number][]) {
  return {
    type: "way" as const,
    id,
    tags,
    geometry: coordinates.map(([lon, lat]) => ({ lon, lat })),
  };
}

describe("normalizeSkiData — status wyciągu", () => {
  it("pomija wyciągi w projekcie, budowie, nieczynne i liny techniczne", () => {
    const data = normalizeSkiData([
      element(1, { aerialway: "proposed", name: "(Projekt) Fernerkogelbahn" }, [[10.29, 46.98], [10.30, 46.99]]),
      element(2, { aerialway: "construction", name: "W budowie" }, [[10.29, 46.98], [10.30, 46.99]]),
      element(3, { aerialway: "disused", name: "Nieczynny" }, [[10.29, 46.98], [10.30, 46.99]]),
      element(4, { aerialway: "station", name: "Stacja" }, [[10.29, 46.98], [10.30, 46.99]]),
      element(5, { aerialway: "explosive", name: "Odstrzał" }, [[10.29, 46.98], [10.30, 46.99]]),
      element(6, { aerialway: "t-bar", name: "Testbahn" }, [[10.30, 46.98], [10.31, 46.98]]),
    ]);
    expect(data.lifts.features.map((feature) => feature.properties.name)).toEqual(["Testbahn"]);
  });
});

describe("clipSkiDataToBounds", () => {
  const data: SkiData = normalizeSkiData([
    element(10, { "piste:type": "downhill", ref: "1" }, [[10.2, 46.96], [10.23, 46.96], [10.26, 46.96]]),
    element(11, { "piste:type": "downhill", ref: "2" }, [[10.15, 46.95], [10.19, 46.95]]),
  ]);

  it("przycina trasę do bboxa", () => {
    const clipped = clipSkiDataToBounds(data, BOUNDS);
    const piste = clipped.pistes.features.find((feature) => feature.properties.ref === "1");
    expect(piste).toBeDefined();
    const coordinates = piste!.geometry.type === "LineString" ? piste!.geometry.coordinates : [];
    expect(coordinates.length).toBeGreaterThanOrEqual(2);
    for (const [lon, lat] of coordinates) {
      expect(lon).toBeGreaterThanOrEqual(BOUNDS[0] - 1e-9);
      expect(lon).toBeLessThanOrEqual(BOUNDS[2] + 1e-9);
      expect(lat).toBeGreaterThanOrEqual(BOUNDS[1] - 1e-9);
      expect(lat).toBeLessThanOrEqual(BOUNDS[3] + 1e-9);
    }
  });

  it("usuwa trasę całkowicie poza bboxem", () => {
    const clipped = clipSkiDataToBounds(data, BOUNDS);
    expect(clipped.pistes.features.some((feature) => feature.properties.ref === "2")).toBe(false);
    expect(clipped.lines.every((feature) => feature.properties.ref !== "2")).toBe(true);
  });
});
