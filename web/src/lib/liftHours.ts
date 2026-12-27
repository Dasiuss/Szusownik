// Ręczne, statyczne godziny otwarcia wyciągów (bundlowane offline z PWA).
// Źródła sprawdzone 27.12.2026:
// - https://www.ischgl.com/de/winter/betriebszeiten-preise (Silvrettaseilbahn AG)
// - https://www.samnaun.ch/de/ski-arena/betriebszeiten-saisonzeiten-skigebiet (Bergbahnen Samnaun AG)
// Aktualizujemy raz na sezon, ręcznie w tym pliku.
export const LIFT_HOURS_SEASON = {
  label: "zima 2026/27",
  validFrom: "2026-11-26",
  validTo: "2027-03-27",
  sourceUrls: [
    "https://www.ischgl.com/de/winter/betriebszeiten-preise",
    "https://www.samnaun.ch/de/ski-arena/betriebszeiten-saisonzeiten-skigebiet",
  ],
} as const;

const HOURS_MAIN = "08:30–17:00";
const HOURS_STANDARD = "09:00–16:00";
const HOURS_SAMNAUN_TRAM = "08:15–17:00";
const HOURS_MUSELLA = "09:30–12:00, 13:00–16:00";

// Klucz to tag `ref` wyciągu w OSM (A1/A3 występują na dwóch odcinkach).
const HOURS_BY_REF = new Map<string, string>([
  ["A1", HOURS_MAIN],
  ["A2", HOURS_MAIN],
  ["A3", HOURS_MAIN],
  ["B1", HOURS_STANDARD],
  ["B2", HOURS_STANDARD],
  ["B3", HOURS_STANDARD],
  ["B4", HOURS_STANDARD],
  ["B5", HOURS_STANDARD],
  ["B6", HOURS_STANDARD],
  ["B7", HOURS_STANDARD],
  ["B8", HOURS_STANDARD],
  ["B10", HOURS_STANDARD],
  ["C1", "09:00–16:30"],
  ["C2", HOURS_STANDARD],
  ["C3", HOURS_STANDARD],
  ["C4", HOURS_STANDARD],
  ["C5", HOURS_STANDARD],
  ["D1", HOURS_STANDARD],
  ["D2", HOURS_STANDARD],
  ["E1", HOURS_STANDARD],
  ["E2", HOURS_STANDARD],
  ["E3", "09:00–16:15"],
  ["E4", "09:30–16:00"],
  ["E5", "09:00–15:30"],
  ["F1", HOURS_STANDARD],
  ["F2", HOURS_STANDARD],
  ["G1", "10:00–16:00"],
  ["G2", "09:00–16:30"],
  ["L1", HOURS_SAMNAUN_TRAM],
  ["L2", HOURS_SAMNAUN_TRAM],
  ["M1", HOURS_STANDARD],
  ["M2", HOURS_STANDARD],
  ["N1", HOURS_STANDARD],
  ["N2", HOURS_STANDARD],
  ["N3", HOURS_STANDARD],
  ["N4", HOURS_STANDARD],
  ["N5", HOURS_STANDARD],
  ["N6", "08:30–16:00"],
  ["O1", HOURS_STANDARD],
  ["O2", HOURS_STANDARD],
  ["O4", HOURS_STANDARD],
  ["P1", HOURS_MUSELLA],
  ["P2", HOURS_MUSELLA],
]);

// Wyciągi bez `ref` w OSM.
const HOURS_BY_NAME = new Map<string, string>([
  ["P3", HOURS_MUSELLA],
  ["Förderband Übungsareal", HOURS_STANDARD],
]);

/** Godziny oficjalne dla wyciągu (po `ref`, potem po nazwie) albo pusty string. */
export function liftOpeningHours(tags: Record<string, string>): string {
  if (tags.aerialway === "zip_line") return "";
  const ref = tags.ref?.trim() ?? "";
  const byRef = ref ? HOURS_BY_REF.get(ref) : undefined;
  if (byRef !== undefined) return byRef;
  const name = tags.name?.trim() ?? "";
  const byName = name ? HOURS_BY_NAME.get(name) : undefined;
  return byName ?? "";
}
