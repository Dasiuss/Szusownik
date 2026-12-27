import { describe, expect, it } from "vitest";
import type { Position, SkiFeature } from "./mapData.ts";
import { lineFeature } from "../../test/skiArea.ts";
import { groupFeatureStats, referenceCoordinateForFeatures } from "./mapSelection.ts";

const first: Position = [10.3, 47.0];
const middle: Position = [10.3, 46.999];
const last: Position = [10.3, 46.997];

function elevationByLatitude([, latitude]: Position): number | null {
  return (latitude - 46.99) * 1000;
}

describe("groupFeatureStats", () => {
  it("sumuje dystans wszystkich odcinków trasy i liczy różnicę wysokości z całej geometrii", () => {
    const features: SkiFeature[] = [
      lineFeature("way/1", [first, middle]),
      lineFeature("way/2", [middle, last]),
    ];
    const stats = groupFeatureStats(features, elevationByLatitude);
    // 0.003° szerokości geograficznej ≈ 333,96 m
    expect(stats.lengthM).toBeCloseTo(333.96, 1);
    // 47.0 -> 46.997 = 3 m różnicy na płaszczyźnie testowej
    expect(stats.elevationDifferenceM).toBeCloseTo(3, 5);
  });

  it("nie łączy odcinków odległością między nimi — bierze tylko długość geometrii", () => {
    const features: SkiFeature[] = [
      lineFeature("way/1", [first, middle]),
      lineFeature("way/2", [middle, last]),
    ];
    const stats = groupFeatureStats(features, () => null);
    expect(stats.lengthM).toBeCloseTo(333.96, 1);
    expect(stats.elevationDifferenceM).toBeNull();
  });

  it("pomija brak wysokości i zwraca null przy mniej niż dwóch próbkach DEM", () => {
    const features: SkiFeature[] = [
      lineFeature("way/1", [first, middle]),
      lineFeature("way/2", [middle, last]),
    ];
    const stats = groupFeatureStats(features, (coordinate) => coordinate === first ? 1200 : null);
    expect(stats.elevationDifferenceM).toBeNull();
  });

  it("liczy długość także dla trasy w postaci polygonu", () => {
    const loop: SkiFeature = {
      type: "Feature",
      id: "way/loop",
      properties: lineFeature("way/loop", [first, middle]).properties,
      geometry: {
        type: "Polygon",
        coordinates: [[first, [10.301, 47.0], [10.301, 46.999], first]],
      },
    };
    const stats = groupFeatureStats([loop], () => null);
    expect(stats.lengthM).toBeGreaterThan(300);
    expect(stats.lengthM).toBeLessThan(340);
  });
});

describe("referenceCoordinateForFeatures", () => {
  it("zwraca środek pełnej geometrii ważony długością odcinków", () => {
    const features: SkiFeature[] = [
      lineFeature("way/1", [first, middle]),
      lineFeature("way/2", [middle, last]),
    ];
    const reference = referenceCoordinateForFeatures(features);
    expect(reference).not.toBeNull();
    expect(reference![0]).toBeCloseTo(10.3, 6);
    // połowa 0,003° od pierwszego końca = 0,0015° na południe
    expect(reference![1]).toBeCloseTo(46.9985, 6);
  });

  it("zwraca null dla pustej grupy", () => {
    expect(referenceCoordinateForFeatures([])).toBeNull();
  });
});
