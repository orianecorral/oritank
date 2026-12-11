// A unilateral set is two rows (left, right); PRs, e1RM and the "last time" hint count its weaker side.
// The Python twin is backend/tests/test_pair_sides.py.
import { describe, expect, it } from "vitest";
import { type LoggedSet, pairSides, personalRecords } from "./training-math";

function side(id: string, s: "left" | "right", reps: number | null, extra: Partial<LoggedSet> = {}): LoggedSet {
  return { id, exercise_id: "lunge", set_type: "working", load_kg: 20, reps, side: s, pair_key: "b1:0", ...extra };
}

/** The single set pairSides returns; fails the test when there is not exactly one. */
function one(sets: LoggedSet[]): LoggedSet {
  const out = pairSides(sets);
  expect(out).toHaveLength(1);
  return out[0] as LoggedSet;
}

describe("pairSides", () => {
  it("passes bilateral sets through untouched", () => {
    const plain: LoggedSet = { id: "a", exercise_id: "squat", set_type: "working", load_kg: 100, reps: 5 };
    expect(pairSides([plain])).toEqual([plain]);
  });

  it("counts a pair as the side with fewer reps", () => {
    const pair = one([side("l", "left", 8), side("r", "right", 6)]);
    expect([pair.id, pair.reps, pair.side]).toEqual(["r", 6, null]);
  });

  it("on equal reps counts the harder side, then left", () => {
    expect(one([side("l", "left", 6, { rpe: 9 }), side("r", "right", 6, { rpe: 8 })]).id).toBe("l");
    expect(one([side("l", "left", 6), side("r", "right", 6, { rpe: 7 })]).id).toBe("r");
    expect(one([side("l", "left", 6), side("r", "right", 6)]).id).toBe("l");
  });

  it("counts missing reps as zero", () => {
    expect(one([side("l", "left", null), side("r", "right", 5)]).id).toBe("l");
  });

  it("marks the pair Uncounted when either side is", () => {
    const pair = one([side("l", "left", 5), side("r", "right", 8, { uncounted: true })]);
    expect([pair.id, pair.uncounted]).toEqual(["l", true]);
  });

  it("drops an incomplete pair and keeps the order", () => {
    const first: LoggedSet = { id: "a", exercise_id: "lunge", set_type: "working", reps: 3 };
    const rows = [side("l1", "left", 5), first, side("r1", "right", 7), side("l2", "left", 4, { pair_key: "b1:1" })];
    expect(pairSides(rows).map((s) => s.id)).toEqual(["l1", "a"]);
  });

  it("uses the row id when there is no pair key", () => {
    expect(pairSides([side("l", "left", 5, { pair_key: null })])).toEqual([]);
  });

  it("feeds PRs", () => {
    const records = personalRecords("lunge", "external", pairSides([side("l", "left", 8), side("r", "right", 6)]));
    expect(records.rep_maxes.map((m) => [m.reps, m.set_id])).toEqual([[6, "r"]]);
  });
});
