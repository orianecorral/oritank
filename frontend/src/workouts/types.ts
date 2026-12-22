import type { Side } from "../lib/training-math";

/** Logged training rows, stored in Dexie first and sent to the server as the same rows. */

export type WorkoutSetType = "warmup" | "working" | "amrap" | "drop" | "attempt";

/** A Competition's federation (#39): an `id` of `shared/rulesets/rulesets.json`. */
export type RulesetId = "final_rep" | "fnsl";

/** An Attempt's judgement; null while not judged yet. */
export type AttemptResult = "good" | "no";

/** A lone Exercise, or one Exercise of a Superset or EMOM group (#30, decision D1). */
export type BlockKind = "exercise" | "superset" | "emom";

/** Columns every synced row carries (the server's SyncMixin). Timestamps are ISO strings. */
export type SyncRow = {
  id: string;
  created_at: string;
  updated_at: string;
  /** Tombstone: rows are never hard-deleted, so a delete can reach every device. */
  deleted_at: string | null;
};

export type Workout = SyncRow & {
  started_at: string;
  finished_at: string | null;
  note: string | null;
  /** The Program Session this Workout follows (#33), or null for an ad hoc Workout. */
  session_id: string | null;
  /**
   * A Competition (#39) is a Workout with a federation, a name, a date and the meet's weigh-in;
   * all four are null on a training Workout.
   */
  ruleset: RulesetId | null;
  competition_name: string | null;
  /** The meet day, YYYY-MM-DD. */
  competition_date: string | null;
  weigh_in_kg: number | null;
  /** The Program whose Attempt Plan this Competition shows (C4). */
  program_id: string | null;
};

/** The Competition columns of a training Workout. */
export const NOT_A_COMPETITION = {
  ruleset: null,
  competition_name: null,
  competition_date: null,
  weigh_in_kg: null,
  program_id: null,
} as const satisfies Partial<Workout>;

/**
 * One Exercise of a Workout. A Superset or an EMOM is a group of blocks sharing `group_id`, in
 * `position` order (A, B, C…). Superset round r is set position r of each block; EMOM minute m
 * of k blocks is block (m − 1) mod k, position ⌊(m − 1) / k⌋.
 */
export type WorkoutBlock = SyncRow & {
  workout_id: string;
  position: number;
  kind: BlockKind;
  exercise_id: string;
  /** New sets are created as left/right pairs. */
  per_side: boolean;
  /** The Prescription this block was started from (#33), for target vs actual. */
  prescription_id: string | null;
  /** The Superset or EMOM this block belongs to; null for a lone Exercise block. */
  group_id: string | null;
  /** An EMOM's length in minutes, the same on each block of its group. */
  emom_minutes: number | null;
  /** The Athlete's own words on this Exercise that day. */
  note: string | null;
  /** Quick tags, from `notes/tags.ts`. */
  tags: string[];
};

/**
 * One logged set. A unilateral set is two rows at the same `position`, `side` "left" and
 * "right"; `side` is null for a bilateral set.
 */
export type WorkoutSet = SyncRow & {
  block_id: string;
  exercise_id: string;
  position: number;
  side: Side | null;
  set_type: WorkoutSetType;
  /** External: bar kg. Weighted bodyweight: added kg. Assisted: assistance kg. */
  load_kg: number | null;
  reps: number | null;
  duration_s: number | null;
  rpe: number | null;
  uncounted: boolean;
  /** When the set was ticked done; null while it is not done. */
  done_at: string | null;
  /** The latest Weigh-in at the tick, for weighted bodyweight and assisted sets only. */
  bodyweight_kg: number | null;
  /** A Drop Set is one row per load step at the same position: 0, 1, 2… Only step 0 feeds PRs. */
  drop_step: number;
  /** An EMOM minute marked missed. Done = `done_at`; blank = neither. */
  missed: boolean;
  /**
   * An Attempt (#39) has `set_type` "attempt" and `position` 0-2 (1st-3rd): Good Lift, No Lift,
   * or null while not judged. Null on every other set.
   */
  attempt_result: AttemptResult | null;
  note: string | null;
};

/**
 * A Cue: a reminder pinned to an Exercise (rack height, grip), shown every time it is done. An
 * Exercise may have several, each its own row, so two devices never overwrite each other.
 */
export type ExerciseNote = SyncRow & {
  exercise_id: string;
  text: string;
};

export type WeighIn = SyncRow & {
  /** A local calendar date, YYYY-MM-DD. */
  measured_on: string;
  bodyweight_kg: number;
};
