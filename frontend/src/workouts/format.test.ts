import { describe, expect, it } from "vitest";
import i18n from "../i18n";
import { describeSet, formatLoad, formatNumber } from "./format";
import type { WorkoutSet } from "./types";

const t = i18n.t.bind(i18n);
const set = (extra: Partial<WorkoutSet>) => ({ load_kg: null, reps: null, duration_s: null, rpe: null, ...extra }) as WorkoutSet;

describe("formatting", () => {
  it("writes numbers in the interface language", () => {
    expect(formatNumber(82.5, "fr")).toBe("82,5");
    expect(formatNumber(82.5, "en")).toBe("82.5");
  });

  it("shows each load kind the way the logbook reads it", () => {
    expect(formatLoad("external", 100, t, "fr")).toBe("100");
    expect(formatLoad("external", null, t, "fr")).toBe("—");
    expect(formatLoad("weighted_bodyweight", 20, t, "fr")).toBe("+20");
    expect(formatLoad("weighted_bodyweight", null, t, "fr")).toBe("PDC");
    expect(formatLoad("assisted", 15, t, "fr")).toBe("−15");
    expect(formatLoad("bodyweight", null, t, "fr")).toBe("PDC");
  });

  it("describes timed sets with their optional load", () => {
    expect(describeSet("timed", set({ duration_s: 30 }), t, "fr")).toBe("30 s");
    expect(describeSet("timed", set({ load_kg: 10, duration_s: 30, rpe: 8 }), t, "fr")).toBe("10 × 30 s @8");
    expect(describeSet("timed", set({}), t, "fr")).toBe("—");
    expect(describeSet("external", set({ load_kg: 100, reps: 5 }), t, "fr")).toBe("100 × 5");
  });
});
