// Fixture małego ośrodka narciarskiego dla testów mapy i routingu.
// Współrzędne to [lon, lat] (kolejność GeoJSON/MapLibre). Leżą w bboxie
// Ischgl/Samnaun, żeby dało się je testować razem z clippingiem mapy.

import type { OverpassElement, Position, SkiLineFeature, SkiProperties } from "../src/lib/mapData.ts";

/** Płaszczyzna wysokości: maleje na południe i wschód (zjazd w dół). */
export function planeElevation([longitude, latitude]: Position): number {
  return 1000 - (latitude - 46.99) * 1000 - (longitude - 10.3) * 3000;
}

export function lineFeature(
  uid: string,
  coordinates: Position[],
  overrides: Partial<SkiProperties> = {},
): SkiLineFeature {
  const routeKind = overrides.routeKind ?? "piste";
  const difficulty = overrides.difficulty ?? "easy";
  const properties: SkiProperties = {
    uid,
    label: overrides.label ?? uid,
    name: overrides.name ?? uid,
    ref: overrides.ref ?? "",
    difficulty,
    difficultyColor: overrides.difficultyColor ?? "#22c55e",
    pisteType: overrides.pisteType ?? "downhill",
    grooming: overrides.grooming ?? "classic",
    warning: overrides.warning ?? false,
    site: overrides.site ?? null,
    aerialway: overrides.aerialway ?? "",
    openingHours: overrides.openingHours ?? "",
    routeKind,
  };
  return { type: "Feature", id: uid, properties, geometry: { type: "LineString", coordinates } };
}

/** Prosta trasa z dwóch punktów o danej długości (stopnie ~ metry/111320). */
export function straightPiste(uid: string, start: Position, end: Position, overrides?: Partial<SkiProperties>) {
  return lineFeature(uid, [start, end], overrides);
}

export function midPoint(first: Position, second: Position): Position {
  return [(first[0] + second[0]) / 2, (first[1] + second[1]) / 2];
}

/** Surowa odpowiedź Overpass (elementy) do testów normalizeSkiData. */
export function overpassElements(): OverpassElement[] {
  return [
    {
      type: "way" as const,
      id: 1,
      tags: { "piste:type": "downhill", "piste:difficulty": "easy", name: "Łatwa", ref: "1", "piste:grooming": "classic" },
      geometry: [
        { lon: 10.3, lat: 47.0 },
        { lon: 10.302, lat: 46.998 },
        { lon: 10.304, lat: 46.996 },
      ],
    },
    {
      type: "way" as const,
      id: 2,
      tags: { "piste:type": "downhill", "piste:difficulty": "expert", name: "Czarna" },
      geometry: [
        { lon: 10.304, lat: 46.996 },
        { lon: 10.306, lat: 46.993 },
      ],
    },
    {
      type: "way" as const,
      id: 3,
      tags: { "piste:type": "downhill", "piste:grooming": "no", name: "Zamknięta" },
      geometry: [
        { lon: 10.3, lat: 47.0 },
        { lon: 10.301, lat: 46.999 },
      ],
    },
    {
      type: "way" as const,
      id: 4,
      tags: { "piste:type": "downhill", "piste:difficulty": "freeride", name: "Freeride" },
      geometry: [
        { lon: 10.3, lat: 47.0 },
        { lon: 10.3005, lat: 46.9995 },
      ],
    },
    {
      type: "way" as const,
      id: 5,
      tags: { aerialway: "chair_lift", name: "Krzesełko", ref: "A" },
      geometry: [
        { lon: 10.304, lat: 46.996 },
        { lon: 10.3, lat: 47.0 },
      ],
    },
    {
      // Zamknięty way piste -> polygon.
      type: "way" as const,
      id: 6,
      tags: { "piste:type": "downhill", "piste:difficulty": "intermediate", name: "Pętla" },
      geometry: [
        { lon: 10.31, lat: 46.995 },
        { lon: 10.311, lat: 46.995 },
        { lon: 10.311, lat: 46.994 },
        { lon: 10.31, lat: 46.995 },
      ],
    },
    {
      type: "relation" as const,
      id: 100,
      tags: { site: "piste", name: "Ośrodek Testowy" },
      members: [
        { type: "way", ref: 1, role: "" },
        { type: "way", ref: 5, role: "" },
      ],
    },
    {
      // Way bez geometrii / nieistotny (droga) — pomijany.
      type: "way" as const,
      id: 7,
      tags: { highway: "track" },
    },
  ];
}
