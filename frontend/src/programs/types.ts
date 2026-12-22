import type { SyncRow } from "../workouts/types";

/**
 * Planned training (#33), stored in Dexie first and sent to the server as the same rows.
 * Field names are the server's (snake_case), so sync never maps them.
 */

export type Program = SyncRow & {
  name: string;
  /** At most one live Program is active. */
  active: boolean;
  note: string | null;
  /** The optional Competition target. */
  competition_name: string | null;
  /** A local calendar date, YYYY-MM-DD. */
  competition_date: string | null;
};

export type ProgramWeek = SyncRow & {
  program_id: string;
  /** Week number − 1. */
  position: number;
  /** A free label such as build, peak or taper. */
  phase: string | null;
};

export type ProgramSession = SyncRow & {
  week_id: string;
  /** Day number − 1 within the Week. */
  position: number;
  /** 0 = Monday … 6 = Sunday, or null. */
  weekday: number | null;
  name: string | null;
  /** The calendar day it is planned on, YYYY-MM-DD. Only the Athlete sets or moves it. */
  planned_on: string | null;
};

/**
 * One planned Exercise of a Session. The intensity columns are independent and may coexist
 * (decision D2): a % range of the Reference Max, an RPE range, and an explicit load that wins
 * over the %. `load_kg` uses the Exercise's load semantics (added kg, assistance, or the bar).
 */
export type Prescription = SyncRow & {
  session_id: string;
  position: number;
  exercise_id: string;
  sets: number;
  /** Exact reps when `reps_max` is null; both null with `amrap` means "as many as possible". */
  reps_min: number | null;
  reps_max: number | null;
  amrap: boolean;
  per_side: boolean;
  percent_min: number | null;
  percent_max: number | null;
  rpe_min: number | null;
  rpe_max: number | null;
  load_kg: number | null;
  /** Stored now; running EMOMs and Supersets in the Workout screen is #30. */
  emom_minutes: number | null;
  superset_group: string | null;
  note: string | null;
};

/** The max an Exercise's % Prescriptions are worked out from: one per Exercise (D3). */
export type ReferenceMax = SyncRow & {
  exercise_id: string;
  /** In the Exercise's load semantics: added kg for weighted bodyweight. */
  max_kg: number;
};

export type AttemptPlan = SyncRow & {
  program_id: string;
  exercise_id: string;
  position: number;
  opener_kg: number | null;
  second_kg: number | null;
  third_kg: number | null;
  rules: string | null;
};
