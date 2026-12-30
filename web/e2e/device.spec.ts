import { expect, test, type Page } from "@playwright/test";
import { serializeDeviceCsvV2, type Sample } from "../src/lib/csv.ts";
import { buildDeviceConfig, deviceInitScript, type E2eDeviceConfig } from "./device.ts";

// Sterowanie urządzeniem z aplikacji (`src/lib/device.tsx`): awarie łącza,
// wysyłka trasy i ustawienia, także gdy urządzenie odpowiada z opóźnieniem.

const FILE = "20261003_120000.csv";

function csv(): string {
  const now = Date.now();
  const samples: Sample[] = Array.from({ length: 24 }, (_, index) => ({
    t: new Date(now - (24 - index) * 1000).toISOString(),
    lat: 51.05 + index * 0.0002,
    lon: 17.03,
    speed: 20 + index,
    altGps: 1000 - index * 3,
    hdg: 180,
    altBaro: 1000 - index * 3,
    gnssFixValid: true,
    gnssFixAgeMs: 100,
    gnssSatellites: 9,
    gnssSatellitesAgeMs: 100,
    gnssHdop: 0.8,
    gnssHdopAgeMs: 100,
  }));
  return serializeDeviceCsvV2(samples);
}

function withFile(overrides: Partial<E2eDeviceConfig> = {}): E2eDeviceConfig {
  return { ...buildDeviceConfig(FILE, csv()), ...overrides };
}

function withoutFiles(overrides: Partial<E2eDeviceConfig> = {}): E2eDeviceConfig {
  return { ...buildDeviceConfig(FILE, csv()), list: [], transfers: {}, ...overrides };
}

const events = (page: Page) =>
  page.evaluate(() => (window as unknown as { __szEvents: string[] }).__szEvents);
const routeEvents = async (page: Page) =>
  (await events(page)).filter((event) => event.startsWith("route "));

function openTab(page: Page, name: string) {
  return page.getByRole("navigation", { name: "Główna nawigacja" }).getByRole("link", { name }).click();
}

async function connectInSettings(page: Page) {
  await page.getByRole("button", { name: /^Połącz$/ }).click();
  await expect(page.getByText("Połączenie aktywne")).toBeVisible();
  // Suwaki pojawiają się dopiero po sprawdzeniu listy plików.
  await expect(page.locator(".sound-slider").first()).toBeVisible();
}

async function planRoute(page: Page) {
  await openTab(page, "Mapa");
  await expect(page.locator('[aria-label="Mapa tras narciarskich Ischgl"]')).toBeVisible({ timeout: 30_000 });
  await page.getByRole("img", { name: "Parking Florian-Garage" }).click();
  await page.locator(".map-feature-card").getByRole("button", { name: "Nawiguj do parkingu" }).click();
  await expect(page.locator(".map-route-result")).toBeVisible({ timeout: 30_000 });
}

test("łącze zerwane w trakcie pobierania: powrót do rozłączonego, bez połowy zjazdu", async ({ page }) => {
  await page.addInitScript(deviceInitScript, withFile({ dropLinkAfterFrames: 1 }));
  await page.goto("./");
  await expect(page.locator(".run-card").first()).toBeVisible();
  const runsBefore = await page.locator(".run-card").count();
  const connect = page.getByRole("button", { name: /Połącz urządzenie/ });
  await connect.click();
  await page.getByRole("button", { name: /Pobierz dane/ }).click();
  await expect(connect).toBeVisible();
  await expect(page.locator(".run-card")).toHaveCount(runsBefore);
});

test("plik ze złą sumą kontrolną jest pomijany i nie wraca po ponownym połączeniu", async ({ page }) => {
  const config = withFile();
  config.transfers[FILE].crc = "00000000";
  await page.addInitScript(deviceInitScript, config);
  await page.goto("./");
  await expect(page.locator(".run-card").first()).toBeVisible();
  const runsBefore = await page.locator(".run-card").count();

  await page.getByRole("button", { name: /Połącz urządzenie/ }).click();
  await page.getByRole("button", { name: /Pobierz dane/ }).click();
  await expect(page.getByText(/Pominięto plik z urządzenia/)).toBeVisible();
  await expect(page.locator(".run-card")).toHaveCount(runsBefore);

  await openTab(page, "Urządzenie");
  await page.getByRole("button", { name: "Rozłącz" }).click();
  await connectInSettings(page);
  await expect(page.locator(".mini-sync-link")).toHaveCount(0);
});

test("trasa zaplanowana offline dociera po połączeniu dokładnie raz", async ({ page }) => {
  test.slow(); // mapa renderuje się programowo, a test otwiera ją kilka razy
  await page.addInitScript(deviceInitScript, withoutFiles({ answerDelayMs: 80 }));
  await page.goto("./");
  await planRoute(page);
  expect(await routeEvents(page)).toEqual([]);

  await openTab(page, "Urządzenie");
  await connectInSettings(page);
  await expect.poll(() => routeEvents(page)).toHaveLength(1);
  expect((await routeEvents(page))[0]).toMatch(/^route points=([2-9]|\d{2,})$/);

  // Rozłączenie nie kasuje trasy z urządzenia, więc nie ma czego dosyłać.
  await page.getByRole("button", { name: "Rozłącz" }).click();
  await connectInSettings(page);
  await openTab(page, "Mapa");
  await page.waitForTimeout(500);
  expect(await routeEvents(page)).toHaveLength(1);

  // Trasa zostaje w panelu mapy; wyczyszczenie usuwa ją też z urządzenia.
  if (await page.locator(".map-clear-route").count() === 0) await planRoute(page);
  await page.locator(".map-clear-route").click();
  await expect.poll(async () => (await routeEvents(page)).at(-1)).toBe("route points=0");
});

test("trasa wybrana podczas pobierania czeka na koniec pliku", async ({ page }) => {
  test.slow();
  await page.addInitScript(deviceInitScript, withFile({ holdTransfer: true }));
  await page.goto("./");
  await planRoute(page);
  await page.locator(".map-clear-route").click(); // przygotowana mapa, bez trasy
  await openTab(page, "Dzisiaj");
  await page.getByRole("button", { name: /Połącz urządzenie/ }).click();
  await page.getByRole("button", { name: /Pobierz dane/ }).click();
  await planRoute(page);
  expect(await events(page)).not.toContain(`sent ${FILE}`);
  await page.evaluate(() => (window as unknown as { __szReleaseTransfer: () => void }).__szReleaseTransfer());

  await expect.poll(() => events(page)).toContain(`sent ${FILE}`);
  await expect.poll(async () => (await events(page)).at(-1)).toMatch(/^route points=([2-9]|\d{2,})$/);
  const all = await events(page);
  const start = all.indexOf(`START_FILE:${FILE}`);
  const sent = all.indexOf(`sent ${FILE}`);
  expect(all.slice(start, sent).filter((event) => event.startsWith("route "))).toEqual([]);
});

test("suwak głośności wysyła tylko ostatnią wartość i pokazuje odpowiedź urządzenia", async ({ page }) => {
  await page.addInitScript(deviceInitScript, withoutFiles({ answerDelayMs: 80 }));
  await page.goto("./#/urzadzenie");
  await connectInSettings(page);
  const slider = page.locator(".sound-slider").filter({ hasText: "Wolno" });
  for (const value of ["10", "15", "20"]) await slider.locator("input").fill(value);
  await expect.poll(async () => (await events(page)).filter((event) => event.startsWith("SETVOL"))).toEqual([
    "SETVOL:LOW:20",
  ]);
  await page.waitForTimeout(400);
  await expect(slider.locator("strong")).toHaveText("20%");
});

test("parowanie HUD: wynik i sparowany adres są widoczne", async ({ page }) => {
  await page.addInitScript(deviceInitScript, withoutFiles({ pairStatus: "paired AA:BB:CC:DD:EE:FF" }));
  await page.goto("./#/urzadzenie");
  await connectInSettings(page);
  await page.getByRole("button", { name: "Paruj" }).click();
  await expect(page.getByText("Przypisano HUD AA:BB:CC:DD:EE:FF.")).toBeVisible();
  await expect(page.locator(".settings-meta").filter({ hasText: "Sparowany HUD" })).toContainText("AA:BB:CC:DD:EE:FF");
});

test("parowanie HUD: brak wyświetlacza w zasięgu daje czytelny komunikat", async ({ page }) => {
  await page.addInitScript(deviceInitScript, withoutFiles());
  await page.goto("./#/urzadzenie");
  await connectInSettings(page);
  await page.getByRole("button", { name: "Paruj" }).click();
  await expect(page.getByText(/Nie znaleziono HUD-a w zasięgu/)).toBeVisible();
});

// --- Znane, nienaprawione problemy z audytu ---
// Testy opisują poprawne zachowanie. `test.fail` zaczerwieni zestaw po naprawie;
// wtedy zamień je na zwykłe `test`.

test.fail("trasa odrzucona przez urządzenie pokazuje błąd", async ({ page }) => {
  await page.addInitScript(deviceInitScript, withoutFiles({ rejectRoute: true }));
  await page.goto("./#/urzadzenie");
  await connectInSettings(page);
  await planRoute(page);
  await expect.poll(() => routeEvents(page)).toHaveLength(1);
  await expect(page.locator(".map-route-sync")).toContainText("Urządzenie odrzuciło trasę", { timeout: 3000 });
});

test.fail("kolejna zmiana suwaka nie cofa się do poprzedniej wartości", async ({ page }) => {
  await page.addInitScript(deviceInitScript, withoutFiles({ answerDelayMs: 80 }));
  await page.goto("./#/urzadzenie");
  await connectInSettings(page);
  const slider = page.locator(".sound-slider").filter({ hasText: "Wolno" });
  for (const value of ["20", "35"]) {
    await slider.locator("input").fill(value);
    await expect.poll(() => events(page)).toContain(`SETVOL:LOW:${value}`);
    await page.waitForTimeout(400);
  }
  await expect(slider.locator("strong")).toHaveText("35%", { timeout: 1000 });
});

// Pobieranie nie zauważa zerwania łącza i czeka na limit 120 s; do tego czasu
// „Pobierz dane" po ponownym połączeniu nic nie robi.
test.fail("po zerwaniu łącza i ponownym połączeniu plik da się od razu pobrać", async ({ page }) => {
  await page.addInitScript(deviceInitScript, withFile({ dropLinkAfterFrames: 1 }));
  await page.goto("./");
  await expect(page.locator(".run-card").first()).toBeVisible();
  const runsBefore = await page.locator(".run-card").count();
  const connect = page.getByRole("button", { name: /Połącz urządzenie/ });
  await connect.click();
  await page.getByRole("button", { name: /Pobierz dane/ }).click();
  await expect(connect).toBeVisible();
  await connect.click();
  await page.getByRole("button", { name: /Pobierz dane/ }).click();
  await expect(page.locator(".run-card")).toHaveCount(runsBefore + 1, { timeout: 5000 });
});
