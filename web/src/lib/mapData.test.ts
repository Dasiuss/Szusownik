import { describe, expect, it, vi } from "vitest";
import { overpassElements } from "../../test/skiArea.ts";
import { DEFAULT_NAVIGATION_START, ISCHGL_BOUNDS, PARKINGS, loadSkiData, normalizeSkiData } from "./mapData.ts";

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

  it("deduplikuje cechy po uid", () => {
    const duplicated = normalizeSkiData(
      [...overpassElements(), ...overpassElements()],
    );
    const ids = duplicated.pistes.features.map((feature) => feature.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("parkingi przy dolnych stacjach", () => {
  it("ma sześć parkingów w obszarze mapy i domyślny start z P1", () => {
    expect(PARKINGS).toHaveLength(6);
    expect(new Set(PARKINGS.map((parking) => parking.id)).size).toBe(6);
    expect(PARKINGS[0].name).toBe("Silvrettaparkplatz West P1");
    expect(DEFAULT_NAVIGATION_START).toEqual(PARKINGS[0].coordinates);
    for (const parking of PARKINGS) {
      const [lon, lat] = parking.coordinates;
      expect(lon).toBeGreaterThanOrEqual(ISCHGL_BOUNDS[0]);
      expect(lon).toBeLessThanOrEqual(ISCHGL_BOUNDS[2]);
      expect(lat).toBeGreaterThanOrEqual(ISCHGL_BOUNDS[1]);
      expect(lat).toBeLessThanOrEqual(ISCHGL_BOUNDS[3]);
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
