import { describe, expect, it } from "vitest";
import type { WorkoutBlock, WorkoutSet } from "../workouts/types";
import { NOT_A_COMPETITION } from "../workouts/types";
import {
  type SessionLog,
  compare,
  doneSets,
  isModified,
  prefillReps,
  repsText,
  roundToStep,
  sessionStatuses,
  suggestReferenceMax,
  targetLoad,
  todaysSession,
} from "./logic";
import type { Prescription, ProgramSession } from "./types";

// Every value below is invented.
const AT = "2026-03-02T18:00:00.000Z";
const sync = (id: string) => ({ id, created_at: AT, updated_at: AT, deleted_at: null });

function rx(extra: Partial<Prescription> = {}): Prescription {
  return {
    ...sync(extra.id ?? "rx"),
    session_id: "s1",
    position: 0,
    exercise_id: "sq",
    sets: 3,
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
  };
}

function set(extra: Partial<WorkoutSet> = {}): WorkoutSet {
  return {
    ...sync(extra.id ?? crypto.randomUUID()),
    block_id: "b1",
    exercise_id: "sq",
    position: 0,
    side: null,
    set_type: "working",
    load_kg: 100,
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

const TODAY = "2026-03-04";
const session = (id: string, position = 0): ProgramSession => ({ ...sync(id), week_id: "w1", position, weekday: null, name: null, planned_on: null });

function block(extra: Partial<WorkoutBlock> = {}): WorkoutBlock {
  return {
    ...sync(extra.id ?? "b1"),
    workout_id: "wk",
    position: 0,
    kind: "exercise",
    exercise_id: "sq",
    per_side: false,
    prescription_id: "rx",
    group_id: null,
    emom_minutes: null,
    note: null,
    tags: [],
    ...extra,
  };
}

function log(sets: WorkoutSet[], extra: { finished?: boolean; block?: Partial<WorkoutBlock> } = {}): SessionLog {
  return {
    workout: { ...sync("wk"), started_at: AT, finished_at: extra.finished === false ? null : AT, note: null, session_id: "s1", ...NOT_A_COMPETITION },
    blocks: [{ block: block(extra.block), sets }],
  };
}

describe("roundToStep", () => {
  it("rounds to the load step without float noise", () => {
    expect(roundToStep(101.2, 2.5)).toBe(100);
    expect(roundToStep(101.3, 2.5)).toBe(102.5);
    expect(roundToStep(0.30000000000000004, 0.1)).toBe(0.3);
    expect(roundToStep(7.3, 0)).toBe(7.3);
  });
});

describe("targetLoad", () => {
  it("lets an explicit kg win over the %", () => {
    expect(targetLoad(rx({ load_kg: 90, percent_min: 70 }), "external", 150, null, 2.5)).toEqual({ min: 90, max: null });
  });

  it("works out % of the Reference Max on a barbell, rounded to the step", () => {
    expect(targetLoad(rx({ percent_min: 70 }), "external", 150, null, 2.5)).toEqual({ min: 105, max: null });
    expect(targetLoad(rx({ percent_min: 70, percent_max: 75 }), "external", 150, null, 2.5)).toEqual({ min: 105, max: 112.5 });
    expect(targetLoad(rx({ percent_min: 70, percent_max: 70 }), "external", 150, null, 2.5)).toEqual({ min: 105, max: null });
  });

  it("applies % to total mass on weighted bodyweight and shows added kg", () => {
    // (70 + 40) × 80% = 88 total → 18 added kg.
    expect(targetLoad(rx({ percent_min: 80 }), "weighted_bodyweight", 40, 70, 1)).toEqual({ min: 18, max: null });
    // A light percentage can need assistance: shown as a negative added load.
    expect(targetLoad(rx({ percent_min: 50 }), "weighted_bodyweight", 40, 70, 1)).toEqual({ min: -15, max: null });
  });

  it("applies % to total mass on assisted Exercises and shows assistance", () => {
    // Reference: 30 kg assistance on 70 kg → 40 kg total. 75% → 30 kg total → 40 kg assistance.
    expect(targetLoad(rx({ percent_min: 75 }), "assisted", 30, 70, 2.5)).toEqual({ min: 40, max: null });
  });

  it("is null when an input is missing or the % has no meaning", () => {
    expect(targetLoad(rx(), "external", 150, null, 2.5)).toBeNull();
    expect(targetLoad(rx({ percent_min: 70 }), "external", null, null, 2.5)).toBeNull();
    expect(targetLoad(rx({ percent_min: 70 }), "weighted_bodyweight", 40, null, 1)).toBeNull();
    expect(targetLoad(rx({ percent_min: 70 }), "assisted", 30, null, 1)).toBeNull();
    expect(targetLoad(rx({ percent_min: 70 }), "bodyweight", 0, 70, 1)).toBeNull();
    expect(targetLoad(rx({ percent_min: 70 }), "timed", 60, 70, 1)).toBeNull();
  });
});

describe("suggestReferenceMax", () => {
  it("offers the best e1RM rounded to the load step", () => {
    const sets = [set({ load_kg: 100, reps: 5 }), set({ load_kg: 120, reps: 1 }), set({ load_kg: 140, reps: 1, done_at: null })];
    // Epley: 100 × (1 + 5/30) = 116.7; the single of 120 is higher. The unticked set never counts.
    expect(suggestReferenceMax("sq", "external", 2.5, sets)).toBe(120);
  });

  it("shows weighted bodyweight back as added kg, merged ids counting", () => {
    const sets = [set({ exercise_id: "old", load_kg: 30, reps: 1, bodyweight_kg: 70 })];
    expect(suggestReferenceMax("wp", "weighted_bodyweight", 1, sets)).toBe(30);
  });

  it("has nothing to offer without history or for bodyweight and timed Exercises", () => {
    expect(suggestReferenceMax("sq", "external", 2.5, [])).toBeNull();
    // No load logged: an empty bar's e1RM is no suggestion worth a button, but it is a number.
    expect(suggestReferenceMax("sq", "external", 2.5, [set({ load_kg: null, reps: 1 })])).toBe(0);
    expect(suggestReferenceMax("bd", "bodyweight", 1, [set()])).toBeNull();
    expect(suggestReferenceMax("pl", "timed", 1, [set()])).toBeNull();
  });
});

describe("compare", () => {
  const target = { min: 100, max: null };

  it("folds pairs to their weaker side and leaves warm-ups out", () => {
    const sets = [
      set({ set_type: "warmup", load_kg: 60 }),
      set({ position: 1, side: "left", reps: 6 }),
      set({ position: 1, side: "right", reps: 4 }),
      set({ position: 2, done_at: null }),
      set({ position: 3, side: "left", reps: null }),
      set({ position: 3, side: "right", reps: 3 }),
      set({ position: 4, side: "left", reps: 2 }),
      set({ position: 4, side: "right", reps: null }),
    ];
    expect(doneSets(sets)).toEqual([
      { load_kg: 100, reps: 4 },
      { load_kg: 100, reps: null },
      { load_kg: 100, reps: null },
    ]);
  });

  it("is as written when every set matches", () => {
    const sets = [0, 1, 2].map((position) => set({ position }));
    expect(compare(rx(), target, sets).asWritten).toBe(true);
  });

  it("is not as written with fewer sets, other reps or another load", () => {
    expect(compare(rx(), target, [set(), set({ position: 1 })]).asWritten).toBe(false);
    expect(compare(rx(), target, [0, 1, 2].map((p) => set({ position: p, reps: p === 2 ? 4 : 5 }))).asWritten).toBe(false);
    expect(compare(rx(), target, [0, 1, 2].map((p) => set({ position: p, load_kg: 102.5 }))).asWritten).toBe(false);
    expect(compare(rx(), target, [0, 1, 2].map((p) => set({ position: p, reps: null }))).asWritten).toBe(false);
  });

  it("accepts reps within a range, AMRAP at or above its minimum, any load without a target", () => {
    const sets = (reps: number) => [0, 1, 2].map((p) => set({ position: p, reps, load_kg: 77 }));
    expect(compare(rx({ reps_max: 6 }), null, sets(6)).asWritten).toBe(true);
    expect(compare(rx({ reps_max: 6 }), null, sets(7)).asWritten).toBe(false);
    expect(compare(rx({ amrap: true }), null, sets(9)).asWritten).toBe(true);
    expect(compare(rx({ amrap: true }), null, sets(4)).asWritten).toBe(false);
    expect(compare(rx({ reps_min: null, amrap: true }), null, sets(1)).asWritten).toBe(true);
  });

  it("counts an empty load as zero against the target", () => {
    expect(compare(rx({ sets: 1 }), { min: 0, max: null }, [set({ load_kg: null })]).asWritten).toBe(true);
  });

  it("accepts any load within a % range", () => {
    const sets = [0, 1, 2].map((p) => set({ position: p, load_kg: 105 }));
    expect(compare(rx(), { min: 100, max: 110 }, sets).asWritten).toBe(true);
    expect(compare(rx(), { min: 100, max: 102.5 }, sets).asWritten).toBe(false);
  });
});

describe("statuses and today's Session", () => {
  const sessions = [session("s1", 0), session("s2", 1), session("s3", 2)];
  const logged = (id: string, finished = true): SessionLog => ({ ...log([], { finished }), workout: { ...log([], { finished }).workout, session_id: id } });

  it("starts with the first Session and ends after the last", () => {
    expect(todaysSession(sessions, new Map(), TODAY)?.id).toBe("s1");
    expect(todaysSession(sessions, new Map([["s3", logged("s3")]]), TODAY)).toBeNull();
  });

  it("is the first Session after the last logged one; skipped ones are missed", () => {
    const logs = new Map([["s2", logged("s2")]]);
    expect(todaysSession(sessions, logs, TODAY)?.id).toBe("s3");
    const statuses = sessionStatuses(sessions, logs, () => false, TODAY);
    expect(Object.fromEntries(statuses)).toEqual({ s1: "missed", s2: "done", s3: "upcoming" });
  });

  it("resumes a Session whose Workout is still open", () => {
    const logs = new Map([
      ["s1", logged("s1", false)],
      ["s2", logged("s2")],
    ]);
    expect(todaysSession(sessions, logs, TODAY)?.id).toBe("s1");
    expect(sessionStatuses(sessions, logs, () => true, TODAY).get("s1")).toBe("inProgress");
    expect(sessionStatuses(sessions, logs, () => true, TODAY).get("s2")).toBe("modified");
  });

  it("calls a Session modified when a Prescription or an extra Exercise differs", () => {
    const rxs = [rx({ sets: 1 })];
    const target = () => ({ min: 100, max: null });
    expect(isModified(rxs, log([set()]), target)).toBe(false);
    expect(isModified(rxs, log([set({ reps: 3 })]), target)).toBe(true);
    const extra: SessionLog = { ...log([set()]), blocks: [...log([set()]).blocks, { block: block({ id: "b2", prescription_id: null }), sets: [set()] }] };
    expect(isModified(rxs, extra, target)).toBe(true);
    // An extra block with nothing done is ignored.
    const empty: SessionLog = { ...log([set()]), blocks: [...log([set()]).blocks, { block: block({ id: "b2", prescription_id: null }), sets: [] }] };
    expect(isModified(rxs, empty, target)).toBe(false);
    // A Prescription with no block at all was not done as written.
    expect(isModified([...rxs, rx({ id: "rx2" })], log([set()]), target)).toBe(true);
  });
});

describe("text", () => {
  it("writes reps as prescribed", () => {
    expect(repsText(rx())).toBe("5");
    expect(repsText(rx({ reps_max: 5 }))).toBe("5");
    expect(repsText(rx({ reps_max: 8 }))).toBe("5–8");
    expect(repsText(rx({ amrap: true }))).toBe("5+");
    expect(repsText(rx({ reps_min: null, amrap: true }))).toBeNull();
  });

  it("pre-fills the bottom of the range, nothing for AMRAP", () => {
    expect(prefillReps(rx({ reps_max: 8 }))).toBe(5);
    expect(prefillReps(rx({ amrap: true }))).toBeNull();
  });
});
