import type { Side } from "../lib/training-math";

/** Logged training rows, stored in Dexie first and sent to the server as the same rows. */

export type WorkoutSetType = "warmup" | "working" | "amrap";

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
};

/** One Exercise of a Workout; `kind` leaves room for Supersets and EMOMs. */
export type WorkoutBlock = SyncRow & {
  workout_id: string;
  position: number;
  kind: "exercise";
  exercise_id: string;
  /** New sets are created as left/right pairs. */
  per_side: boolean;
  /** The Prescription this block was started from (#33), for target vs actual. */
  prescription_id: string | null;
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
};

export type WeighIn = SyncRow & {
  /** A local calendar date, YYYY-MM-DD. */
  measured_on: string;
  bodyweight_kg: number;
};
