import type { CatalogExercise } from "../catalog/types";
import type { WorkoutSetType } from "../workouts/types";

/** The rest under way on this phone. Worked out from `startedAt`, so it survives a reload. */
export type Rest = {
  workoutId: string;
  /** The sets of the round just done, which the rest screen asks about. */
  setIds: string[];
  /** The last one of them: what "undo" takes back. */
  lastId: string;
  startedAt: number;
  /** Null after the last set of the Workout: nothing to wait for. */
  seconds: number | null;
};

/** The rest the Athlete chose, in seconds, by `restKey`. */
export type RestLengths = Record<string, number>;

export const REST_KEY = "gym:rest";
export const REST_LENGTHS_KEY = "gym:rest-lengths";
export const PLATES_KEY = "gym:plates";

export const REST_STEP = 15;
const MAX_REST = 15 * 60;
/** A rest older than this was left behind, not taken. */
const STALE_MS = 30 * 60_000;

/** Warm-ups rest on their own, much shorter, length. */
export const restKey = (exerciseId: string, type: WorkoutSetType) => (type === "warmup" ? `${exerciseId}:warmup` : exerciseId);

export function restSeconds(lengths: RestLengths, exercise: CatalogExercise | undefined, exerciseId: string, type: WorkoutSetType): number {
  return lengths[restKey(exerciseId, type)] ?? (type === "warmup" ? 90 : exercise?.is_competition_lift ? 180 : 120);
}

export const changeRest = (seconds: number, by: number) => Math.min(MAX_REST, Math.max(REST_STEP, seconds + by));

export function isCurrentRest(rest: Rest | null, workoutId: string, now: number): rest is Rest {
  return rest !== null && rest.workoutId === workoutId && now - rest.startedAt < STALE_MS;
}
