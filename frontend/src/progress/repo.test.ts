import { describe, expect, it } from "vitest";
import { localDb } from "../db/local";
import { RULESETS } from "../competitions/rulesets";
import type { Workout } from "../workouts/types";
import { block, prescription, referenceMax, set, weighIn, workout } from "./fixtures";
import { competitionAttempts, federationLifts } from "./competitions";
import { exerciseHistory } from "./logic";
import { loadProgress } from "./repo";
import { SQUAT } from "../catalog/fixtures";

const GONE = "2026-12-01T00:00:00.000Z";

describe("Progress repo", () => {
  it("reads every live row Progress needs from the phone", async () => {
    const w = workout("w", "2026-11-01T12:00:00Z");
    const b = block("b", "w", "sq");
    const kept = set(b, { load_kg: 100 });
    await localDb.workouts.bulkPut([w, workout("dead", "2026-11-02T12:00:00Z", { deleted_at: GONE })]);
    await localDb.workoutBlocks.bulkPut([b, block("dead-b", "w", "sq", { deleted_at: GONE })]);
    await localDb.workoutSets.bulkPut([kept, set(b, { deleted_at: GONE })]);
    await localDb.weighIns.bulkPut([weighIn("wi", "2026-11-01", 70), { ...weighIn("old", "2026-10-01", 60), deleted_at: GONE }]);
    await localDb.referenceMaxes.bulkPut([referenceMax("sq", 120), { ...referenceMax("wp", 30), deleted_at: GONE }]);
    await localDb.prescriptions.bulkPut([prescription("rx", "sq"), prescription("dead-rx", "sq", { deleted_at: GONE })]);

    const data = await loadProgress(localDb);
    expect(data.workouts.map((r) => r.id)).toEqual(["w"]);
    expect(data.blocks.map((r) => r.id)).toEqual(["b"]);
    expect(data.sets.map((r) => r.id)).toEqual([kept.id]);
    expect(data.weighIns.map((r) => r.id)).toEqual(["wi"]);
    expect([...data.maxes.keys()]).toEqual(["sq"]);
    expect([...data.prescriptions.keys()]).toEqual(["rx"]);
    expect(data.competitions).toEqual([]);
  });

  it("has no Competition rows or federation lifts without a Competition", async () => {
    expect(await competitionAttempts(localDb)).toEqual([]);
    expect(await federationLifts(localDb)).toBeNull();
  });

  it("reads live Attempts and lift slots from each Competition's Ruleset", async () => {
    const meet = workout("meet", "2026-11-15T10:00:00Z", {
      ruleset: "final_rep",
      competition_name: "Open",
      competition_date: "2026-11-15",
      weigh_in_kg: 70,
    });
    const training = workout("training", "2026-11-16T10:00:00Z");
    const pull = block("meet-pull", meet.id, "pull-up");
    const attempt = set(pull, { set_type: "attempt", load_kg: 42.5, attempt_result: "good" });
    const noLift = set(pull, { set_type: "attempt", load_kg: 45, attempt_result: "no" });
    const unfinished = set(pull, { set_type: "attempt", done_at: null, attempt_result: null });
    await localDb.workouts.bulkPut([meet, training, workout("deleted-meet", "2026-11-20T10:00:00Z", { ruleset: "fnsl", deleted_at: GONE })]);
    await localDb.workoutBlocks.bulkPut([pull]);
    await localDb.workoutSets.bulkPut([attempt, noLift, unfinished]);

    const competitions = await competitionAttempts(localDb);
    expect(competitions).toHaveLength(1);
    expect(competitions[0]).toMatchObject({
      id: "meet",
      started_at: "2026-11-15T12:00:00.000Z",
      federation: "final_rep",
      liftGroups: RULESETS[0]!.lifts.map((lift) => lift.exerciseIds),
      attempts: [
        { id: attempt.id, exercise_id: pull.exercise_id, set_type: "attempt", load_kg: 42.5, attempt_result: "good" },
        { id: noLift.id, exercise_id: pull.exercise_id, set_type: "attempt", load_kg: 45, attempt_result: "no" },
      ],
    });
    expect(await federationLifts(localDb)).toEqual(RULESETS[0]!.lifts.map((lift) => lift.exerciseIds));
  });

  it("lists each Attempt once in an Exercise's history, dated by the Competition", async () => {
    const meet = workout("meet", "2026-11-14T08:00:00Z", {
      ruleset: "fnsl",
      competition_name: "Open",
      competition_date: "2026-11-15",
      weigh_in_kg: 70,
    });
    const sq = block("meet-sq", meet.id, SQUAT.id);
    const attempt = set(sq, { set_type: "attempt", reps: 1, load_kg: 100, bodyweight_kg: 70, attempt_result: "good" });
    await localDb.workouts.bulkPut([meet]);
    await localDb.workoutBlocks.bulkPut([sq]);
    await localDb.workoutSets.bulkPut([attempt]);

    const history = exerciseHistory(SQUAT, await loadProgress(localDb));
    expect(history.map((s) => [s.id, s.date])).toEqual([[attempt.id, "2026-11-15"]]);
  });

  it("takes the latest Competition's federation and skips one this build does not know", async () => {
    const meet = (id: string, ruleset: string, date: string | null, startedAt: string) =>
      workout(id, startedAt, { ruleset: ruleset as Workout["ruleset"], competition_name: "Open", competition_date: date, weigh_in_kg: 70 });
    await localDb.workouts.bulkPut([
      meet("older", "final_rep", "2026-03-01", "2026-03-01T08:00:00Z"),
      meet("newer", "fnsl", null, "2026-06-01T08:00:00Z"), // no date yet: its start counts
      meet("unknown", "made_up", "2026-01-01", "2026-01-01T08:00:00Z"),
    ]);
    await localDb.workoutBlocks.bulkPut([block("gone", "older", "sq", { deleted_at: GONE })]);

    const competitions = await competitionAttempts(localDb);
    expect(competitions.map((c) => [c.id, c.started_at, c.attempts.length]).sort()).toEqual([
      ["newer", "2026-06-01T08:00:00Z", 0],
      ["older", "2026-03-01T12:00:00.000Z", 0],
    ]);
    const fnsl = RULESETS.find((r) => r.id === "fnsl")!;
    expect(await federationLifts(localDb)).toEqual(fnsl.lifts.map((lift) => lift.exerciseIds));
  });
});
