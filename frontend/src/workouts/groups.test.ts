import { describe, expect, it } from "vitest";
import { personalRecords } from "../lib/training-math";
import {
  type TimelineItem,
  emomMinutes,
  isItemDone,
  minuteOf,
  nextMinuteState,
  nextOpenItem,
  supersetLetter,
  timelineItems,
  toLoggedSets,
} from "./groups";
import type { LoadedBlock } from "./repo";
import type { WorkoutBlock, WorkoutSet } from "./types";

const AT = "2026-03-02T18:00:00.000Z";

function set(extra: Partial<WorkoutSet> = {}): WorkoutSet {
  return {
    id: crypto.randomUUID(),
    created_at: AT,
    updated_at: AT,
    deleted_at: null,
    block_id: "b1",
    exercise_id: "sq",
    position: 0,
    side: null,
    set_type: "working",
    load_kg: 105,
    reps: 5,
    duration_s: null,
    rpe: null,
    uncounted: false,
    done_at: AT,
    bodyweight_kg: null,
    drop_step: 0,
    missed: false,
    attempt_result: null,
    note: null,
    ...extra,
  };
}

function block(id: string, extra: Partial<WorkoutBlock> = {}): WorkoutBlock {
  return {
    id,
    created_at: AT,
    updated_at: AT,
    deleted_at: null,
    workout_id: "w",
    position: 0,
    kind: "exercise",
    exercise_id: "sq",
    per_side: false,
    prescription_id: null,
    group_id: null,
    emom_minutes: null,
    note: null,
    tags: [],
    ...extra,
  };
}

const loaded = (b: WorkoutBlock, sets: WorkoutSet[] = []): LoadedBlock => ({ block: b, sets });

describe("toLoggedSets", () => {
  it("keeps ticked sets only, with their drop step, and folds pairs per step", () => {
    const rows = [
      set({ id: "a", load_kg: 105, reps: 5 }),
      set({ id: "u", done_at: null }),
      set({ id: "m", done_at: null, missed: true }),
      set({ id: "d0l", position: 1, side: "left", set_type: "drop", reps: 6, load_kg: 80 }),
      set({ id: "d0r", position: 1, side: "right", set_type: "drop", reps: 4, load_kg: 80 }),
      set({ id: "d1l", position: 1, side: "left", set_type: "drop", drop_step: 1, reps: 8, load_kg: 60 }),
      set({ id: "d1r", position: 1, side: "right", set_type: "drop", drop_step: 1, reps: 9, load_kg: 60 }),
    ];
    const logged = toLoggedSets(rows);
    expect(logged.map((s) => [s.id, s.drop_step])).toEqual([
      ["a", 0],
      ["d0r", 0],
      ["d1l", 1],
    ]);
    expect(logged[0]).toMatchObject({ exercise_id: "sq", load_kg: 105, set_type: "working" });
  });

  it("counts a merged-away id for the kept Exercise when asked", () => {
    expect(toLoggedSets([set({ exercise_id: "old" })], "sq")[0]?.exercise_id).toBe("sq");
  });

  it("feeds PRs per the engine: a Drop Set's later steps never count", () => {
    const rows = [
      set({ id: "d0", set_type: "drop", load_kg: 105, reps: 3 }),
      set({ id: "d1", set_type: "drop", drop_step: 1, load_kg: 95, reps: 8 }), // the higher e1RM,
    ];
    const prs = personalRecords("sq", "external", toLoggedSets(rows));
    expect(prs.rep_maxes.map((r) => r.set_id)).toEqual(["d0"]);
    expect(prs.best_e1rm?.set_id).toBe("d0");
  });
});

describe("timelineItems", () => {
  it("groups Superset and EMOM blocks at their first block's place", () => {
    const items = timelineItems([
      loaded(block("x")),
      loaded(block("a", { kind: "superset", group_id: "g", position: 1 })),
      loaded(block("e", { kind: "emom", group_id: "h", emom_minutes: 4, position: 2 })),
      loaded(block("b", { kind: "superset", group_id: "g", position: 3 })),
    ]);
    expect(items.map((i) => [i.kind, i.id, i.blocks.map((b) => b.block.id)])).toEqual([
      ["exercise", "x", ["x"]],
      ["superset", "g", ["a", "b"]],
      ["emom", "h", ["e"]],
    ]);
    expect(items[2]?.minutes).toBe(4);
  });

  it("letters a group's Exercises A, B, C…", () => {
    expect([0, 1, 2, 25].map(supersetLetter)).toEqual(["A", "B", "C", "Z"]);
    expect(supersetLetter(26)).toBe("27");
  });
});

describe("EMOM minutes", () => {
  const a = block("a", { kind: "emom", group_id: "g", emom_minutes: 5 });
  const b = block("b", { kind: "emom", group_id: "g", emom_minutes: 5, position: 1, exercise_id: "dip" });

  it("maps minute m of k Exercises to block (m − 1) mod k, position ⌊(m − 1) / k⌋", () => {
    expect([1, 2, 3, 4, 5].map((m) => minuteOf(m, 2))).toEqual([
      { blockIndex: 0, position: 0 },
      { blockIndex: 1, position: 0 },
      { blockIndex: 0, position: 1 },
      { blockIndex: 1, position: 1 },
      { blockIndex: 0, position: 2 },
    ]);
  });

  it("lists every minute with its rows and state: done, missed or blank", () => {
    const item: TimelineItem = {
      kind: "emom",
      id: "g",
      minutes: 5,
      blocks: [
        loaded(a, [
          set({ block_id: "a", position: 0 }),
          set({ block_id: "a", position: 1, done_at: null, missed: true }),
          set({ block_id: "a", position: 2, done_at: null }),
        ]),
        loaded(b, [set({ block_id: "b", position: 0, done_at: null }), set({ block_id: "b", position: 1 })]),
      ],
    };
    const minutes = emomMinutes(item);
    expect(minutes.map((m) => [m.minute, m.block.id, m.state])).toEqual([
      [1, "a", "done"],
      [2, "b", "blank"],
      [3, "a", "missed"],
      [4, "b", "done"],
      [5, "a", "blank"],
    ]);
    expect(isItemDone(item)).toBe(false);
  });

  it("a minute without rows is blank", () => {
    const item: TimelineItem = { kind: "emom", id: "g", minutes: 1, blocks: [loaded(a)] };
    expect(emomMinutes(item)[0]).toMatchObject({ state: "blank", sets: [] });
  });

  it("tapping a minute cycles done → missed → blank → done", () => {
    expect(nextMinuteState("done")).toBe("missed");
    expect(nextMinuteState("missed")).toBe("blank");
    expect(nextMinuteState("blank")).toBe("done");
  });

  it("an EMOM is done once every minute is done or missed", () => {
    const item: TimelineItem = {
      kind: "emom",
      id: "g",
      minutes: 2,
      blocks: [loaded(a, [set({ position: 0 }), set({ position: 1, done_at: null, missed: true })])],
    };
    expect(isItemDone(item)).toBe(true);
  });
});

describe("the open item", () => {
  it("is the first item not done; a Superset is done when every set of every block is", () => {
    const x = loaded(block("x"), [set()]);
    const ss: TimelineItem = {
      kind: "superset",
      id: "g",
      minutes: null,
      blocks: [loaded(block("a"), [set()]), loaded(block("b"), [set({ done_at: null })])],
    };
    const items: TimelineItem[] = [{ kind: "exercise", id: "x", minutes: null, blocks: [x] }, ss];
    expect(nextOpenItem(items)).toBe("g");
    expect(isItemDone({ ...ss, blocks: [] })).toBe(false);
  });
});
