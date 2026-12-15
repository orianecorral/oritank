import type { Side } from "../lib/training-math";

/** Logged training rows, stored in Dexie first and sent to the server as the same rows. */

export type WorkoutSetType = "warmup" | "working" | "amrap" | "drop";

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
};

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
};

export type WeighIn = SyncRow & {
  /** A local calendar date, YYYY-MM-DD. */
  measured_on: string;
  bodyweight_kg: number;
};
