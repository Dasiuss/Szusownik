import { describe, expect, it } from "vitest";
import type { Position } from "./mapData.ts";
import { findRoute, snapToPiste, snapToRoute, trimRoute, type RouteResult } from "./mapRouting.ts";
import { lineFeature, planeElevation, straightPiste } from "../../test/skiArea.ts";

const A0: Position = [10.98, 46.97];
const A1: Position = [10.984, 46.966];
const B1: Position = [10.988, 46.96];

function segmentDistance(a: Position, b: Position): number {
  const latitude = ((a[1] + b[1]) / 2) * Math.PI / 180;
  const longitudeScale = 111320 * Math.max(Math.cos(latitude), 0.1);
  return Math.hypot((b[0] - a[0]) * longitudeScale, (b[1] - a[1]) * 111320);
}

function renderedRouteLength(route: RouteResult): number {
  let total = 0;
  for (const feature of route.segments.features) {
    const coordinates = feature.geometry.coordinates;
    for (let index = 1; index < coordinates.length; index += 1) {
      total += segmentDistance(coordinates[index - 1], coordinates[index]);
    }
  }
  return total;
}

describe("findRoute", () => {
  it("start i cel na tej samej trasie", async () => {
    const route = await findRoute([straightPiste("piste/A", A0, A1)], A0, A1);
    expect(route.sequence.map((item) => item.uid)).toEqual(["piste/A"]);
    expect(route.distanceM).toBeGreaterThan(400);
    expect(route.distanceM).toBeLessThan(700);
    expect(route.segments.features.length).toBeGreaterThan(0);
  });

  it("łączy dwie trasy stykające się końcami", async () => {
    const features = [straightPiste("piste/A", A0, A1), straightPiste("piste/B", A1, B1)];
    const route = await findRoute(features, A0, B1);
    expect(route.sequence.map((item) => item.uid)).toEqual(["piste/A", "piste/B"]);
  });

  it("prowadzi przez wyciąg, gdy trasy nie stykają się bezpośrednio", async () => {
    // Dwie osobne trasy ~1,4 km od siebie, połączone tylko wyciągiem.
    const topA: Position = [10.975, 46.975];
    const bottomA: Position = [10.98, 46.965];
    const topB: Position = [10.995, 46.975];
    const bottomB: Position = [10.99, 46.965];
    const features = [
      straightPiste("piste/A", topA, bottomA),
      lineFeature("lift/L", [bottomA, topB], { routeKind: "lift", aerialway: "chair_lift", name: "Krzesełko" }),
      straightPiste("piste/B", topB, bottomB),
    ];
    const route = await findRoute(features, topA, bottomB);
    const uids = route.sequence.map((item) => item.uid);
    expect(uids).toContain("lift/L");
    expect(route.sequence.find((item) => item.uid === "lift/L")?.kind).toBe("lift");
  });

  it("łączy piesze dojście do wyciągu do 150 m, ale trasa–trasa nadal 100 m", async () => {
    const topA: Position = [10.3, 47.0];
    const bottomA: Position = [10.302, 46.998];
    // ~130 m na wschód od końca trasy A (1° długości ≈ 76 km na 47°N).
    const liftBottom: Position = [10.3037, 46.998];
    const bottomB: Position = [10.3, 46.996];
    const lift = lineFeature("lift/L", [liftBottom, topA], { routeKind: "lift", aerialway: "chair_lift", name: "Wyciąg" });
    const route = await findRoute(
      [straightPiste("piste/A", topA, bottomA), lift, straightPiste("piste/B", topA, bottomB)],
      bottomA,
      bottomB,
    );
    expect(route.sequence.map((item) => item.uid)).toContain("lift/L");

    // Bez wyciągu 130-metrowa przerwa między trasami nie może być skrótem.
    await expect(findRoute(
      [straightPiste("piste/A", topA, bottomA), straightPiste("piste/B", topA, bottomB)],
      bottomA,
      bottomB,
    )).rejects.toThrow(/połączenia/);
  });

  it("snapToPiste domyślnie 100 m, z promieniem parkingowym 350 m", () => {
    const piste = straightPiste("piste/A", A0, A1);
    const point: Position = [A0[0] - 0.002, A0[1] + 0.002]; // ~240 m od trasy
    expect(snapToPiste([piste], point)).toBeNull();
    expect(snapToPiste([piste], point, undefined, 350)).not.toBeNull();
  });

  it("rzuca, gdy punkt jest dalej niż 100 m od trasy", async () => {
    await expect(findRoute([straightPiste("piste/A", A0, A1)], [11.2, 46.9], A1)).rejects.toThrow(/100 m/);
  });

  it("rzuca, gdy nie ma ścieżki", async () => {
    await expect(findRoute([straightPiste("piste/A", A0, A1)], A0, [10.99, 46.96])).rejects.toThrow();
  });

  it("wybiera dłuższą łatwą trasę zamiast krótszej czarnej (koszt leksykograficzny)", async () => {
    const start: Position = [10.98, 46.97];
    const end: Position = [10.99, 46.96];
    const black = straightPiste("piste/black", start, end, { difficulty: "expert" });
    const easy = lineFeature("piste/easy", [start, [10.986, 46.968], end], { difficulty: "easy" });

    const route = await findRoute([black, easy], start, end);
    expect(route.sequence.map((item) => item.uid)).toContain("piste/easy");
    expect(route.cost[3]).toBe(0); // blackDistance
  });
});

describe("snapToRoute / trimRoute", () => {
  it("snapuje pozycję do trasy i skraca ją od początku", async () => {
    const route = await findRoute([straightPiste("piste/A", A0, A1)], A0, A1);

    const snapped = snapToRoute(route, A0);
    expect(snapped).not.toBeNull();
    expect(snapped!.offsetM).toBeLessThan(1);
    expect(snapped!.alongM).toBeLessThan(5);

    const trimmed = trimRoute(route, 100);
    expect(trimmed).not.toBeNull();
    expect(trimmed!.distanceM).toBeLessThan(route.distanceM);
    expect(trimmed!.distanceM).toBeGreaterThan(0);
    expect(trimmed!.distanceM).toBeCloseTo(renderedRouteLength(trimmed!), 0);
  });

  it("dystans panelu routingu obejmuje wszystkie odcinki narysowanej trasy", async () => {
    const features = [
      straightPiste("piste/A", A0, [10.982, 46.968]),
      straightPiste("piste/B", [10.982, 46.968], A1),
      straightPiste("piste/C", A1, B1),
    ];
    const route = await findRoute(features, A0, B1);
    expect(route.sequence.map((item) => item.uid)).toEqual(["piste/A", "piste/B", "piste/C"]);
    expect(route.distanceM).toBeCloseTo(renderedRouteLength(route), 0);
    expect(route.distanceM).toBeGreaterThan(segmentDistance(A0, B1));
  });
});

describe("elevation", () => {
  it("wysokość maleje w dół trasy (sanity providera)", () => {
    expect(planeElevation(A0)).toBeGreaterThan(planeElevation(A1));
  });
});
