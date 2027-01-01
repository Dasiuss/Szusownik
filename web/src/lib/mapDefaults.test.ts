import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAP_VIEW = readFileSync(path.join(WEB_ROOT, "src/routes/MapView.tsx"), "utf8");

describe("domyślny widok mapy Ischgl", () => {
  it("startuje z zoomem 1 poziom bliżej niż wcześniej (desktop 14 / telefon 13)", () => {
    expect(MAP_VIEW).toMatch(/matchMedia\("\(max-width: 768px\)"\)\.matches \? 13 : 14/);
  });

  it("po dopasowaniu tras przybliża widok o 1 poziom", () => {
    expect(MAP_VIEW).toMatch(
      /map\.cameraForBounds\(bounds, \{ padding: 48, maxZoom: 14, bearing: DEFAULT_MAP_BEARING \}\);[\s\S]*?map\.easeTo\(\{ center: camera\.center, zoom: camera\.zoom \+ 1, bearing: DEFAULT_MAP_BEARING, pitch: 40, duration \}\);/,

    );
  });
});

describe("teren 3D", () => {
  beforeAll(() => {
    vi.stubGlobal("window", {
      location: { origin: "http://localhost" },
      URL: { createObjectURL: () => "blob:test" },
    });
    vi.stubGlobal(
      "Worker",
      class {
        postMessage(): void {}
        terminate(): void {}
        addEventListener(): void {}
        removeEventListener(): void {}
      },
    );
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("ma exaggeration 0.72 (+20% względem 0.6)", async () => {
    const { buildMapStyle } = await import("./basemapStyle.ts");
    expect(buildMapStyle().terrain).toEqual({ source: "dem", exaggeration: 0.72 });
  });
});
