import { describe, expect, it } from "vitest";
import { syntheticSample } from "../../test/fixtures.ts";
import { DEVICE_CSV_V2_HEADER, parseDeviceCsv, readDeviceCsv, serializeDeviceCsvV2 } from "./csv.ts";

describe("csv v2", () => {
  it("round-trip zachowuje wartości i nulle pól opcjonalnych", () => {
    const samples = [
      syntheticSample(0, {
        gnssFixValid: null,
        gnssFixAgeMs: null,
        gnssSatellites: null,
        gnssSatellitesAgeMs: null,
        gnssHdop: null,
        gnssHdopAgeMs: null,
      }),
      syntheticSample(1, { speed: 0, gnssHdop: 0 }),
    ];
    expect(parseDeviceCsv(serializeDeviceCsvV2(samples))).toEqual(samples);
  });

  const GOOD = "2026-01-01T00:00:00Z,51,17,10,100,180,100,1,0,8,0,0.9,0";
  const LATER = "2026-01-01T00:00:09Z,51,17,20,100,180,100,1,0,8,0,0.9,0";

  // Uszkodzony wiersz ma zniknąć sam, bez utraty sąsiednich próbek.
  it.each([
    ["brak wymaganego pola", "2026-01-01T00:00:01Z,51,17,,100,180,100,1,0,8,0,0.9,0"],
    ["ujemny wiek fixa", "2026-01-01T00:00:01Z,51,17,10,100,180,100,1,-1,8,0,0.9,0"],
    ["ułamkowa liczba satelitów", "2026-01-01T00:00:01Z,51,17,10,100,180,100,1,0,8.5,0,0.9,0"],
    ["wiersz ucięty", "2026-01-01T00:00:01Z,51.0"],
    ["dwa wiersze sklejone", "2026-01-01T00:00:01Z,51,17,102026-01-01T00:00:02Z,51,17,10,100,180,100,1,0,8,0,0.9,0"],
    ["pusty timestamp", ",51,17,10,100,180,100,1,0,8,0,0.9,0"],
    ["nieczytelny timestamp", "2026-01-01T99:00:00Z,51,17,10,100,180,100,1,0,8,0,0.9,0"],
    ["pozycja poza zakresem", "2026-01-01T00:00:01Z,510,17,10,100,180,100,1,0,8,0,0.9,0"],
    ["cudzysłów w śmieciach", '"2026-01-01T00:00:01Z,51'],
    ["blok zer", "\u0000\u0000\u0000\u0000"],
  ])("pomija tylko uszkodzony wiersz: %s", (_name, bad) => {
    const result = readDeviceCsv([DEVICE_CSV_V2_HEADER, GOOD, bad, LATER, ""].join("\r\n"));
    expect(result.samples.map((sample) => sample.speed)).toEqual([10, 20]);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].line).toBe(3);
  });

  it("nieuszkodzony plik nie ma pominiętych wierszy", () => {
    expect(readDeviceCsv([DEVICE_CSV_V2_HEADER, GOOD, LATER].join("\n")).skipped).toEqual([]);
  });

  it("odrzuca niezgodny nagłówek i pomija puste linie", () => {
    expect(() => parseDeviceCsv("timestamp,lat\n2026-01-01T00:00:00Z,51")).toThrow();
    const text = [
      DEVICE_CSV_V2_HEADER,
      "2026-01-01T00:00:00Z,51,17,10,100,180,100,1,0,8,0,0.9,0",
      "",
    ].join("\n");
    expect(parseDeviceCsv(text)).toHaveLength(1);
  });
});
