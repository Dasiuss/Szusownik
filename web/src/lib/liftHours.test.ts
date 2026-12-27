import { describe, expect, it } from "vitest";
import { LIFT_HOURS_SEASON, liftOpeningHours } from "./liftHours.ts";

describe("liftOpeningHours", () => {
  it("mapuje wszystkie 43 refy z oficjalnej tabeli", () => {
    const expected: Record<string, string[]> = {
      "08:30–17:00": ["A1", "A2", "A3"],
      "09:00–16:00": [
        "B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B10",
        "C2", "C3", "C4", "C5",
        "D1", "D2",
        "E1", "E2",
        "F1", "F2",
        "M1", "M2",
        "N1", "N2", "N3", "N4", "N5",
        "O1", "O2", "O4",
      ],
      "09:00–16:30": ["C1", "G2"],
      "09:00–16:15": ["E3"],
      "09:30–16:00": ["E4"],
      "09:00–15:30": ["E5"],
      "10:00–16:00": ["G1"],
      "08:15–17:00": ["L1", "L2"],
      "08:30–16:00": ["N6"],
      "09:30–12:00, 13:00–16:00": ["P1", "P2"],
    };
    let checked = 0;
    for (const [hours, refs] of Object.entries(expected)) {
      for (const ref of refs) {
        expect(liftOpeningHours({ ref })).toBe(hours);
        checked += 1;
      }
    }
    expect(checked).toBe(43);
  });

  it("mapuje wyciągi bez ref po nazwie i trimuje tagi", () => {
    expect(liftOpeningHours({ name: "P3" })).toBe("09:30–12:00, 13:00–16:00");
    expect(liftOpeningHours({ name: "Förderband Übungsareal" })).toBe("09:00–16:00");
    expect(liftOpeningHours({ ref: " A1 " })).toBe("08:30–17:00");
  });

  it("zwraca pusty string dla nieznanego wyciągu i zip_line", () => {
    expect(liftOpeningHours({ name: "Nieznany wyciąg", ref: "ZZ" })).toBe("");
    expect(liftOpeningHours({ aerialway: "zip_line" })).toBe("");
    expect(liftOpeningHours({ aerialway: "zip_line", name: "SKYFLY", ref: "A1", opening_hours: "Mo-Su 08:00-18:00" })).toBe("");
  });

  it("nie trafia w klucze prototypu obiektu", () => {
    for (const tag of ["constructor", "toString", "__proto__"]) {
      expect(liftOpeningHours({ ref: tag })).toBe("");
      expect(liftOpeningHours({ name: tag })).toBe("");
    }
  });

  it("opisuje sezon zimowy obejmujący styczeń 2027", () => {
    const january = "2027-01-15";
    expect(LIFT_HOURS_SEASON.label).toBe("zima 2026/27");
    expect(LIFT_HOURS_SEASON.validFrom <= january && january <= LIFT_HOURS_SEASON.validTo).toBe(true);
    expect(LIFT_HOURS_SEASON.sourceUrls).toHaveLength(2);
  });
});
