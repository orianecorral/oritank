/** Read the local Competition rows that feed Progress, including offline data. */
import type { LocalDb } from "../db/local";
import { toLoggedSets } from "../workouts/groups";
import type { SyncRow, Workout } from "../workouts/types";
import { rulesetById } from "../competitions/rulesets";
import type { CompetitionResult, LiftGroups } from "./logic";

const live = <T extends SyncRow>(row: T): boolean => row.deleted_at === null;

/**
 * Each Competition's Attempts as engine sets with `set_type: "attempt"` and its Ruleset lift
 * slots. These feed Competition PRs, e1RM, the rep-max table and the real Total.
 */
export async function competitionAttempts(db: LocalDb): Promise<CompetitionResult[]> {
  const workouts = (await db.workouts.toArray()).filter((w) => live(w) && w.ruleset !== null);
  if (workouts.length === 0) return [];

  const blocks = await db.workoutBlocks.where("workout_id").anyOf(workouts.map((w) => w.id)).toArray();
  const workoutOf = new Map(blocks.filter(live).map((b) => [b.id, b.workout_id]));
  const sets = await db.workoutSets.where("block_id").anyOf([...workoutOf.keys()]).toArray();
  const attempts = sets.filter((s) => live(s) && s.set_type === "attempt");

  return workouts.flatMap((workout) => {
    const ruleset = rulesetById(workout.ruleset);
    if (!ruleset) return []; // a federation this build does not know yet
    return [{
      id: workout.id,
      started_at: workout.competition_date ? `${workout.competition_date}T12:00:00.000Z` : workout.started_at,
      federation: workout.ruleset,
      liftGroups: ruleset.lifts.map((lift) => lift.exerciseIds),
      attempts: toLoggedSets(attempts.filter((s) => workoutOf.get(s.block_id) === workout.id)),
    }];
  });
}

/**
 * The latest Competition's lift slots are used for the estimated Total. A slot can contain
 * alternative Exercises. Null means the Athlete has no Competition yet, so every Competition
 * Lift card counts.
 */
export async function federationLifts(db: LocalDb): Promise<LiftGroups | null> {
  const day = (w: Workout): string => w.competition_date ?? w.started_at;
  const latest = (await db.workouts.toArray())
    .filter((w) => live(w) && w.ruleset !== null)
    .sort((a, b) => day(b).localeCompare(day(a)))[0];
  const ruleset = rulesetById(latest?.ruleset);
  return ruleset?.lifts.map((lift) => lift.exerciseIds) ?? null;
}
