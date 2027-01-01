import { describe, expect, it, vi } from "vitest";
import { overpassElements } from "../../test/skiArea.ts";
import { readFileSync } from "node:fs";
import { DEFAULT_NAVIGATION_START, ISCHGL_BOUNDS, PARKINGS, PARKING_SNAP_RADIUS_M, loadSkiData, normalizeSkiData } from "./mapData.ts";
import { snapToPiste } from "./mapRouting.ts";

const data = normalizeSkiData(overpassElements());

describe("normalizeSkiData", () => {
  it("bierze tylko trasy downhill, pomijając grooming=no i freeride", () => {
    const ids = data.pistes.features.map((feature) => feature.id);
    expect(ids).toContain("way/1");
    expect(ids).toContain("way/2");
    expect(ids).not.toContain("way/3"); // grooming=no
    expect(ids).not.toContain("way/4"); // freeride
    expect(ids).not.toContain("way/7"); // highway
  });

  it("klasyfikuje wyciąg po aerialway i rozwiązuje nazwę ośrodka z relacji", () => {
    expect(data.lifts.features.map((feature) => feature.id)).toEqual(["way/5"]);
    const easy = data.pistes.features.find((feature) => feature.id === "way/1")!;
    expect(easy.properties.site).toBe("Ośrodek Testowy");
    expect(easy.properties.difficulty).toBe("easy");
    expect(easy.properties.difficultyColor).toBeTruthy();
  });

  it("zamknięty way trasy staje się polygonem; `lines` zawiera tylko linie", () => {
    const loop = data.pistes.features.find((feature) => feature.id === "way/6")!;
    expect(loop.geometry.type).toBe("Polygon");
    expect(data.lines.every((feature) => feature.geometry.type === "LineString")).toBe(true);
    expect(data.lines.length).toBe(3); // way/1, way/2, way/5
  });

  it("przypisuje wyciągom oficjalne godziny, a trasom opening_hours z OSM", () => {
    const dataWithHours = normalizeSkiData([
      {
        type: "way",
        id: 10,
        tags: { aerialway: "gondola", name: "Silvrettabahn I", ref: "A1" },
        geometry: [{ lon: 10.3, lat: 47.0 }, { lon: 10.31, lat: 46.99 }],
      },
      {
        type: "way",
        id: 11,
        tags: { aerialway: "chair_lift", name: "Lift bez tabeli", ref: "ZZ", opening_hours: "Mo-Su 08:00-15:00" },
        geometry: [{ lon: 10.3, lat: 47.0 }, { lon: 10.31, lat: 46.99 }],
      },
      {
        type: "way",
        id: 12,
        tags: { "piste:type": "downhill", name: "Trasa z godzinami", opening_hours: " Mo-Su 08:00-16:00 " },
        geometry: [{ lon: 10.3, lat: 47.0 }, { lon: 10.31, lat: 46.99 }],
      },
      {
        type: "way",
        id: 13,
        tags: { aerialway: "gondola", name: "Silvrettabahn I", ref: "A1", opening_hours: "Mo-Su 08:00-20:00" },
        geometry: [{ lon: 10.3, lat: 47.0 }, { lon: 10.31, lat: 46.99 }],
      },
      {
        type: "way",
        id: 14,
        tags: { aerialway: "zip_line", name: "SKYFLY", ref: "A1", opening_hours: "Mo-Su 08:00-18:00" },
        geometry: [{ lon: 10.3, lat: 47.0 }, { lon: 10.31, lat: 46.99 }],
      },
    ]);
    const hours = (uid: string) => {
      const feature = [...dataWithHours.lifts.features, ...dataWithHours.pistes.features]
        .find((candidate) => candidate.properties.uid === uid);
      return feature?.properties.openingHours;
    };
    expect(hours("way/10")).toBe("08:30–17:00");
    expect(hours("way/11")).toBe("Mo-Su 08:00-15:00");
    expect(hours("way/12")).toBe("Mo-Su 08:00-16:00");
    expect(hours("way/13")).toBe("08:30–17:00");
    expect(hours("way/14")).toBe("");
  });

  it("deduplikuje cechy po uid", () => {
    const duplicated = normalizeSkiData(
      [...overpassElements(), ...overpassElements()],
    );
    const ids = duplicated.pistes.features.map((feature) => feature.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("parkingi w Ischgl", () => {
  it("ma sześć parkingów w obszarze mapy i domyślny start z P1", () => {
    expect(PARKINGS).toHaveLength(6);
    expect(new Set(PARKINGS.map((parking) => parking.id)).size).toBe(6);
    expect(PARKINGS[0].name).toBe("Silvrettaparkplatz West P1");
    expect(PARKINGS.map((parking) => parking.name)).toContain("Parking Lounge");
    expect(DEFAULT_NAVIGATION_START).toEqual(PARKINGS[0].coordinates);
    for (const parking of PARKINGS) {
      const [lon, lat] = parking.coordinates;
      expect(lon).toBeGreaterThanOrEqual(ISCHGL_BOUNDS[0]);
      expect(lon).toBeLessThanOrEqual(ISCHGL_BOUNDS[2]);
      expect(lat).toBeGreaterThanOrEqual(ISCHGL_BOUNDS[1]);
      expect(lat).toBeLessThanOrEqual(ISCHGL_BOUNDS[3]);
    }
  });

  it("z każdego parkingu da się wyznaczyć trasę (snap do piste w promieniu parkingowym)", () => {
    const snapshot = new URL("../../public/overpass-ischgl.json", import.meta.url);
    const { lines } = normalizeSkiData(JSON.parse(readFileSync(snapshot, "utf8")).elements);
    for (const parking of PARKINGS) {
      expect(snapToPiste(lines, parking.coordinates, undefined, PARKING_SNAP_RADIUS_M), parking.name).not.toBeNull();
    }
  });
});

describe("loadSkiData", () => {
  it("współbieżne wywołania wczytują snapshot raz", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ elements: overpassElements() }),
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const [first, second] = await Promise.all([loadSkiData(), loadSkiData()]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(first.lines.length).toBe(second.lines.length);
      expect(first.lines.length).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
