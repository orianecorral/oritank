import { describe, expect, it } from "vitest";
import i18n from "../i18n";
import { describePrescription, formatTarget, loadUnitKey, sessionTitle, weekdayName } from "./format";
import type { Prescription } from "./types";

// Invented values.
const rx = (extra: Partial<Prescription> = {}): Prescription => ({
  id: "rx",
  created_at: "",
  updated_at: "",
  deleted_at: null,
  session_id: "s",
  position: 0,
  exercise_id: "sq",
  sets: 4,
  reps_min: 5,
  reps_max: null,
  amrap: false,
  per_side: false,
  percent_min: null,
  percent_max: null,
  rpe_min: null,
  rpe_max: null,
  load_kg: null,
  emom_minutes: null,
  superset_group: null,
  note: null,
  ...extra,
});
const t = i18n.getFixedT("fr");

describe("Prescription text", () => {
  it("writes everything that is set", () => {
    const full = rx({
      reps_max: 6,
      percent_min: 70,
      percent_max: 72.5,
      rpe_min: 7,
      rpe_max: 8,
      per_side: true,
      emom_minutes: 10,
      superset_group: "A",
    });
    expect(describePrescription(full, "external", { min: 105, max: 107.5 }, t, "fr")).toBe(
      "4 × 5–6 @ 105–107,5 kg · 70–72,5 % · RPE 7–8 · par côté · EMOM 10 min · Superset A",
    );
  });

  it("writes AMRAP with or without a minimum, and added kg", () => {
    expect(describePrescription(rx({ amrap: true, rpe_min: 9 }), "weighted_bodyweight", { min: 20, max: null }, t, "fr")).toBe(
      "4 × 5+ @ +20 kg · RPE 9 · AMRAP",
    );
    expect(describePrescription(rx({ reps_min: null, amrap: true, sets: 1 }), "external", null, t, "fr")).toBe("1 × AMRAP");
  });

  it("formats a target range in the load semantics", () => {
    expect(formatTarget("assisted", { min: 20, max: 15 }, t, "fr")).toBe("−20–15");
  });

  it("names the load column by load kind", () => {
    expect(["external", "weighted_bodyweight", "assisted", "timed"].map((k) => t(loadUnitKey(k as never)))).toEqual([
      "kg",
      "+kg",
      "−kg",
      "kg",
    ]);
  });

  it("titles a Session, with or without a name, and names weekdays", () => {
    expect(sessionTitle(t, 1, 0, null)).toBe("Semaine 2 · Jour 1");
    expect(sessionTitle(t, 0, 2, "Léger")).toBe("Semaine 1 · Jour 3 · Léger");
    expect(weekdayName(0, "fr")).toBe("lundi");
    expect(weekdayName(6, "en")).toBe("Sunday");
  });
});
