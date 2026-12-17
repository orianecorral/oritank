/** Read the local Competition rows that feed Progress, including offline data. */
import type { LocalDb } from "../db/local";
import { toLoggedSets } from "../workouts/groups";
import type { SyncRow } from "../workouts/types";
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

  const workoutIds = workouts.map((w) => w.id);
  const blocks = (await db.workoutBlocks.where("workout_id").anyOf(workoutIds).toArray()).filter(live);
  const blockIds = blocks.map((b) => b.id);
  if (blockIds.length === 0) return [];
  const sets = (await db.workoutSets.where("block_id").anyOf(blockIds).toArray()).filter(live);
  const blocksByWorkout = new Map<string, Set<string>>();
  for (const block of blocks) {
    const ids = blocksByWorkout.get(block.workout_id) ?? new Set<string>();
    ids.add(block.id);
    blocksByWorkout.set(block.workout_id, ids);
  }

  return workouts.flatMap((workout) => {
    const ruleset = rulesetById(workout.ruleset);
    if (!ruleset) return [];
    const ids = blocksByWorkout.get(workout.id) ?? new Set<string>();
    const attempts = toLoggedSets(sets.filter((set) => ids.has(set.block_id) && set.set_type === "attempt"));
    return [{
      id: workout.id,
      started_at: workout.competition_date ? `${workout.competition_date}T12:00:00.000Z` : workout.started_at,
      federation: workout.ruleset,
      liftGroups: ruleset.lifts.map((lift) => lift.exerciseIds),
      attempts,
    }];
  });
}

/**
 * The latest Competition's lift slots are used for the estimated Total. A slot can contain
 * alternative Exercises. Null means the Athlete has no Competition yet, so every Competition
 * Lift card counts.
 */
export async function federationLifts(db: LocalDb): Promise<LiftGroups | null> {
  const latest = (await db.workouts.toArray())
    .filter((w) => live(w) && w.ruleset !== null)
    .sort((a, b) => (b.competition_date ?? b.started_at).localeCompare(a.competition_date ?? a.started_at))[0];
  const ruleset = rulesetById(latest?.ruleset);
  return ruleset?.lifts.map((lift) => lift.exerciseIds) ?? null;
}
