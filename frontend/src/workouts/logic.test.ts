import { describe, expect, it } from "vitest";
import {
  RPE_OPTIONS,
  isBlockDone,
  localDate,
  nextOpenBlock,
  parseDecimal,
  parseReps,
  setRows,
  totalMass,
  weighInIsStale,
} from "./logic";
import type { WorkoutSet } from "./types";

function row(position: number, extra: Partial<WorkoutSet> = {}): WorkoutSet {
  return {
    id: `s${position}${extra.side ?? ""}`,
    created_at: "",
    updated_at: "",
    deleted_at: null,
    block_id: "b",
    exercise_id: "sq",
    position,
    side: null,
    set_type: "working",
    load_kg: null,
    reps: null,
    duration_s: null,
    rpe: null,
    uncounted: false,
    done_at: null,
    bodyweight_kg: null,
    drop_step: 0,
    missed: false,
    attempt_result: null,
    note: null,
    ...extra,
  };
}

describe("RPE options", () => {
  it("are 6 to 10 in half steps", () => {
    expect(RPE_OPTIONS).toEqual([6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10]);
  });
});

describe("parseDecimal", () => {
  it("reads dots and French commas", () => {
    expect(parseDecimal("12,5")).toBe(12.5);
    expect(parseDecimal(" 100.25 ")).toBe(100.25);
    expect(parseDecimal("0")).toBe(0);
  });
  it("treats an empty field as no value", () => {
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("  ")).toBeNull();
  });
  it("rejects anything else", () => {
    for (const bad of ["abc", "1,2,3", "-5", "1e3", "Infinity", "2000"]) {
      expect(parseDecimal(bad)).toBeUndefined();
    }
  });
});

describe("parseReps", () => {
  it("reads whole reps from 0 to 999", () => {
    expect(parseReps("5")).toBe(5);
    expect(parseReps("")).toBeNull();
    expect(parseReps("0")).toBe(0);
  });
  it("rejects fractions, negatives and huge numbers", () => {
    for (const bad of ["2.5", "2,5", "-1", "1000", "x"]) expect(parseReps(bad)).toBeUndefined();
  });
});

describe("totalMass", () => {
  it("adds bodyweight for weighted sets and subtracts assistance", () => {
    expect(totalMass("weighted_bodyweight", 20, 72.5)).toBe(92.5);
    expect(totalMass("weighted_bodyweight", null, 72.5)).toBe(72.5);
    expect(totalMass("assisted", 20, 72.5)).toBe(52.5);
    expect(totalMass("bodyweight", null, 72.5)).toBe(72.5);
  });
  it("is the bar for external loads and unknown without a bodyweight", () => {
    expect(totalMass("external", 100, 72.5)).toBe(100);
    expect(totalMass("external", null, null)).toBeNull();
    expect(totalMass("weighted_bodyweight", 20, null)).toBeNull();
    expect(totalMass("timed", 10, 70)).toBe(10);
  });
});

describe("blocks", () => {
  it("a block is done once every set is ticked", () => {
    expect(isBlockDone([])).toBe(false);
    expect(isBlockDone([row(0, { done_at: "t" }), row(1)])).toBe(false);
    expect(isBlockDone([row(0, { done_at: "t" }), row(1, { done_at: "t" })])).toBe(true);
  });
  it("the next open block is the first one not done", () => {
    const sets = new Map([
      ["a", [row(0, { done_at: "t" })]],
      ["b", [row(0)]],
    ]);
    expect(nextOpenBlock(["a", "b"], sets)).toBe("b");
    expect(nextOpenBlock(["a"], sets)).toBeNull();
    expect(nextOpenBlock(["c"], sets)).toBe("c");
  });
});

describe("setRows", () => {
  it("numbers sets by position and keeps left before right", () => {
    const rows = setRows([row(3, { side: "right" }), row(0), row(3, { side: "left" })]);
    expect(rows.map((r) => [r.number, r.set.side])).toEqual([
      [1, null],
      [2, "left"],
      [2, "right"],
    ]);
  });
});

describe("weighInIsStale", () => {
  const now = new Date("2026-03-10T12:00:00");
  it("nudges with no Weigh-in or one older than 7 days", () => {
    expect(weighInIsStale(null, now)).toBe(true);
    expect(weighInIsStale("2026-03-02", now)).toBe(true);
  });
  it("is quiet within 7 days", () => {
    expect(weighInIsStale("2026-03-03", now)).toBe(false);
    expect(weighInIsStale("2026-03-10", now)).toBe(false);
  });
});

describe("localDate", () => {
  it("is the local calendar day", () => {
    expect(localDate(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
  });
});
