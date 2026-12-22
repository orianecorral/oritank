import { describe, expect, it } from "vitest";
import type { AttemptPlan } from "../programs/types";
import { NOT_A_COMPETITION, type Workout, type WorkoutSet } from "../workouts/types";
import { attemptPlanFor, attemptsOf, isCompetition, newCompetitionPrs, plannedLoads, totalOf } from "./logic";
import { rulesetById } from "./rulesets";

// Every number below is invented.
const AT = "2026-05-09T09:00:00.000Z";
const MU = "0d46227f-eff4-5abe-8b67-e5f532e50f7f";
const PULL_UP = "94b87104-6de2-50db-a7a2-e5c66e8692ef";
const CHIN_UP = "82588ed5-3c7e-56bd-bd3c-672116ec3db0";
const DIP = "4dd83c27-aea0-5062-acf4-c430c90c4afe";
const SQUAT = "96510eda-7ec4-50ff-b9b0-7bfb81eba989";
const FNSL = rulesetById("fnsl")!;

function attempt(exerciseId: string, position: number, load: number, result: "good" | "no" | null, extra: Partial<WorkoutSet> = {}): WorkoutSet {
  return {
    id: `${exerciseId}-${position}`,
    created_at: AT,
    updated_at: AT,
    deleted_at: null,
    block_id: `b-${exerciseId}`,
    exercise_id: exerciseId,
    position,
    side: null,
    set_type: "attempt",
    load_kg: load,
    reps: 1,
    duration_s: null,
    rpe: null,
    uncounted: false,
    done_at: result === null ? null : AT,
    bodyweight_kg: 80,
    drop_step: 0,
    missed: false,
    attempt_result: result,
    note: null,
    ...extra,
  };
}

function plan(exerciseId: string, position: number, loads: [number | null, number | null, number | null], extra: Partial<AttemptPlan> = {}): AttemptPlan {
  return {
    id: `plan-${exerciseId}`,
    created_at: AT,
    updated_at: AT,
    deleted_at: null,
    program_id: "p1",
    exercise_id: exerciseId,
    position,
    opener_kg: loads[0],
    second_kg: loads[1],
    third_kg: loads[2],
    rules: null,
    ...extra,
  };
}

describe("isCompetition", () => {
  const base: Workout = { id: "w", created_at: AT, updated_at: AT, deleted_at: null, started_at: AT, finished_at: null, note: null, session_id: null, ...NOT_A_COMPETITION };
  it("is a Workout with a federation", () => {
    expect(isCompetition(base)).toBe(false);
    expect(isCompetition({ ...base, ruleset: "fnsl" })).toBe(true);
  });
});

describe("attemptsOf", () => {
  it("keeps the live Attempts in order, 1st to 3rd", () => {
    const warmup = { ...attempt(SQUAT, 0, 60, null), id: "w", set_type: "warmup" as const };
    const gone = { ...attempt(SQUAT, 1, 70, null), id: "gone", deleted_at: AT };
    const sets = [attempt(SQUAT, 2, 160, null), warmup, gone, attempt(SQUAT, 0, 150, "good"), attempt(SQUAT, 1, 155, "no")];
    expect(attemptsOf(sets).map((s) => s.position)).toEqual([0, 1, 2]);
  });
});

describe("totalOf", () => {
  it("adds the best Good Lift of every lift", () => {
    const sets = [
      attempt(MU, 0, 10, "good"),
      attempt(CHIN_UP, 0, 40, "good"),
      attempt(CHIN_UP, 1, 45, "no"),
      attempt(DIP, 0, 50, "good"),
      attempt(SQUAT, 0, 150, "good"),
      attempt(SQUAT, 1, 160, "good"),
    ];
    const total = totalOf(FNSL, sets);
    expect(total.total_kg).toBe(260);
    expect(total.lifts.map((l) => l?.load_kg)).toEqual([10, 40, 50, 160]);
  });

  it("has no Total until every lift has a Good Lift, and ignores unjudged Attempts", () => {
    const sets = [attempt(MU, 0, 10, "good"), attempt(PULL_UP, 0, 40, "good"), attempt(DIP, 0, 50, "no"), attempt(SQUAT, 0, 150, null)];
    const total = totalOf(FNSL, sets);
    expect(total.total_kg).toBeNull();
    expect(total.lifts.map((l) => l?.load_kg ?? null)).toEqual([10, 40, null, null]);
  });
});

describe("attemptPlanFor", () => {
  it("finds the plan of the lift, whichever Exercise fills it", () => {
    const plans = [plan(SQUAT, 1, [150, 155, 160]), plan(CHIN_UP, 0, [35, 40, 42.5])];
    expect(attemptPlanFor(plans, [PULL_UP, CHIN_UP])?.exercise_id).toBe(CHIN_UP);
    expect(attemptPlanFor(plans, [DIP])).toBeUndefined();
    expect(attemptPlanFor([plan(SQUAT, 0, [1, 2, 3], { deleted_at: AT })], [SQUAT])).toBeUndefined();
    // Two rows for one lift: the first in the plan's order.
    const two = [plan(CHIN_UP, 3, [1, 2, 3], { id: "late" }), plan(PULL_UP, 2, [1, 2, 3], { id: "early" })];
    expect(attemptPlanFor(two, [PULL_UP, CHIN_UP])?.id).toBe("early");
  });
});

describe("plannedLoads", () => {
  it("is the opener, 2nd and 3rd, or nothing without a plan", () => {
    expect(plannedLoads(plan(SQUAT, 0, [150, null, 160]))).toEqual([150, null, 160]);
    expect(plannedLoads(undefined)).toEqual([null, null, null]);
  });
});

describe("newCompetitionPrs", () => {
  it("marks the heaviest Good Lift per Exercise that beats every earlier one", () => {
    const sets = [attempt(SQUAT, 0, 150, "good"), attempt(SQUAT, 1, 160, "good"), attempt(DIP, 0, 50, "good"), attempt(MU, 0, 12.5, "no")];
    const before = new Map([
      [SQUAT, 155],
      [DIP, 50],
    ]);
    expect([...newCompetitionPrs(sets, before)]).toEqual([`${SQUAT}-1`]);
  });

  it("makes a first Good Lift a Competition PR; an Uncounted one never", () => {
    const sets = [attempt(MU, 0, 5, "good"), attempt(DIP, 0, 40, "good", { uncounted: true })];
    expect([...newCompetitionPrs(sets, new Map())]).toEqual([`${MU}-0`]);
  });

  it("reads a Good Lift without a load as 0 kg", () => {
    const sets = [attempt(MU, 0, 0, "good", { load_kg: null }), attempt(MU, 1, 2.5, "good"), attempt(MU, 2, 0, "good", { load_kg: null })];
    expect([...newCompetitionPrs(sets, new Map([[MU, 0]]))]).toEqual([`${MU}-1`]);
    expect([...newCompetitionPrs([sets[0]!], new Map([[MU, 0]]))]).toEqual([]);
  });
});
