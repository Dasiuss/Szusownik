import { expect, test, type Page } from "@playwright/test";

// Duża mapa: żyje między zakładkami (bez ponownego ładowania) i ma przycisk
// powrotu do widoku początkowego. Kamerę czytamy z pozycji znaczników parkingów
// na ekranie — nie wymaga to wystawiania instancji MapLibre do testów.

const CANVAS = ".map-canvas canvas.maplibregl-canvas";
const RESET = "Przywróć widok początkowy";

// Headless renderuje WebGL programowo: mały ekran telefonu skraca klatki,
// a potrójny limit czasu chroni przed fałszywą porażką na obciążonym komputerze.
test.use({ viewport: { width: 390, height: 700 } });
test.slow();

async function openTab(
page: Page, name: string): Promise<void> {
  await page.getByRole("navigation", { name: "Główna nawigacja" }).getByRole("link", { name }).click();
}

async function openMap(page: Page): Promise<void> {
  await page.goto("./#/mapa");
  await expect(page.locator(".map-loading")).toHaveCount(0, { timeout: 60_000 });
  await expect(page.locator(".parking-marker")).toHaveCount(6);
}

async function markerPositions(page: Page): Promise<number[]> {
  return page.locator(".parking-marker").evaluateAll((markers) =>
    markers.flatMap((marker) => {
      const box = marker.getBoundingClientRect();
      return [box.x, box.y];
    }));
}

/** Czeka, aż kamera (animacja, bezwładność, teren) stanie, i zwraca pozycje. */
async function settledPositions(page: Page): Promise<number[]> {
  let previous = await markerPositions(page);
  await expect.poll(async () => {
    const current = await markerPositions(page);
    const still = distance(previous, current) < 0.5;
    previous = current;
    return still;
  }, { intervals: [700] }).toBe(true);
  return previous;
}

function distance(first: number[], second: number[]): number {
  return Math.max(...first.map((value, index) => Math.abs(value - second[index])));
}

async function moveCamera(page: Page): Promise<void> {
  const box = await page.locator(CANVAS).boundingBox();
  if (!box) throw new Error("brak mapy");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -400);
  await page.mouse.down();
  await page.mouse.move(x + 120, y + 90, { steps: 8 });
  await page.mouse.up();
  // Prawy przycisk obraca i pochyla — reset ma cofnąć także to.
  await page.mouse.down({ button: "right" });
  await page.mouse.move(x + 200, y + 40, { steps: 8 });
  await page.mouse.up({ button: "right" });
}

test("mapa: przycisk w prawym dolnym rogu przywraca widok początkowy", async ({ page }) => {
  await openMap(page);
  await expect(page.getByRole("button", { name: RESET })).toBeEnabled();
  const initial = await settledPositions(page);

  const button = await page.getByRole("button", { name: RESET }).boundingBox();
  const canvas = await page.locator(CANVAS).boundingBox();
  if (!button || !canvas) throw new Error("brak przycisku albo mapy");
  expect(button.x).toBeGreaterThan(canvas.x + canvas.width * 0.8);
  expect(button.y).toBeGreaterThan(canvas.y + canvas.height * 0.7);

  await moveCamera(page);
  expect(distance(initial, await settledPositions(page))).toBeGreaterThan(200);

  // Środek, zoom i obrót są te same; MapLibre inaczej liczy tylko wysokość
  // terenu pod środkiem (na starcie DEM jeszcze się wczytuje), stąd tolerancja.
  await page.getByRole("button", { name: RESET }).click();
  expect(distance(initial, await settledPositions(page))).toBeLessThan(80);

});

test("mapa: przejście na inną zakładkę i powrót nie ładuje jej od nowa", async ({ page }) => {
  await openMap(page);
  await settledPositions(page);
  await moveCamera(page);
  const moved = await settledPositions(page);
  await page.locator(CANVAS).evaluate((canvas) => { canvas.dataset.instance = "pierwsza"; });

  await openTab(page, "Historia");
  await expect(page.getByRole("heading", { name: "Historia", exact: true })).toBeVisible();
  await expect(page.locator(CANVAS)).toBeHidden();
  await expect(page.getByRole("button", { name: RESET })).toHaveCount(0);

  await openTab(page, "Mapa");
  await expect(page.locator(CANVAS)).toBeVisible();
  await expect(page.locator(CANVAS)).toHaveAttribute("data-instance", "pierwsza");
  await expect(page.locator(".map-loading")).toHaveCount(0);
  expect(distance(moved, await settledPositions(page))).toBeLessThan(2);
});

test("mapa: ukryta nie nasłuchuje GPS, po powrocie wznawia", async ({ page }) => {
  await page.addInitScript(() => {
    const active = new Set<number>();
    let next = 1;
    Object.defineProperty(navigator, "geolocation", {
      value: {
        watchPosition: () => { active.add(next); return next++; },
        clearWatch: (id: number) => { active.delete(id); },
        getCurrentPosition: () => undefined,
      },
    });
    (window as unknown as { gpsWatches: Set<number> }).gpsWatches = active;
  });
  const watches = () => page.evaluate(() => (window as unknown as { gpsWatches: Set<number> }).gpsWatches.size);

  await openMap(page);
  await expect.poll(watches).toBe(1);
  await openTab(page, "Historia");
  await expect.poll(watches).toBe(0);
  await openTab(page, "Mapa");
  await expect.poll(watches).toBe(1);
});

test("mapa: nieudane wczytanie podkładu jest ponawiane po powrocie", async ({ page, context }) => {
  // Service worker obsłużyłby plik z precache i ominął podmianę odpowiedzi.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "serviceWorker", { value: undefined });
  });
  let fail = true;
  await page.route("**/ischgl.pmtiles", (route) => fail ? route.fulfill({ status: 503 }) : route.continue());
  await page.goto("./#/mapa");
  const alert = page.getByText("Podkład mapy jest niedostępny");
  await expect(alert).toBeVisible({ timeout: 30_000 });

  fail = false;
  await openTab(page, "Historia");
  await expect(page.locator(CANVAS)).toHaveCount(0);
  await openTab(page, "Mapa");
  await expect(page.locator(".map-loading")).toHaveCount(0, { timeout: 60_000 });
  await expect(page.locator(".parking-marker")).toHaveCount(6);
  await expect(alert).toHaveCount(0);
});
