import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAP_VIEW = readFileSync(path.join(WEB_ROOT, "src/routes/MapView.tsx"), "utf8");

describe("domyślny widok mapy Ischgl", () => {
  it("startuje z zoomem 2 poziomy bliżej niż wcześniej (desktop 15 / telefon 14)", () => {
    expect(MAP_VIEW).toMatch(/matchMedia\("\(max-width: 768px\)"\)\.matches \? 14 : 15/);
  });

  it("po dopasowaniu tras przybliża widok o 2 poziomy", () => {
    expect(MAP_VIEW).toMatch(
      /map\.fitBounds\(bounds, \{ padding: 48, maxZoom: 14, bearing: 180, pitch: 40, duration: 0 \}\);\s*map\.setZoom\(map\.getZoom\(\) \+ 2, \{ duration: 0 \}\);/,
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
