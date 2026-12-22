/** Test rows for the Progress functions. Every number is invented. */
import type { CatalogExercise } from "../catalog/types";
import type { Prescription, ReferenceMax } from "../programs/types";
import type { WeighIn, Workout, WorkoutBlock, WorkoutSet } from "../workouts/types";
import type { ProgressData } from "./logic";

const ROW = { created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z", deleted_at: null };

export function workout(id: string, startedAt: string, extra: Partial<Workout> = {}): Workout {
  return {
    ...ROW,
    id,
    started_at: startedAt,
    finished_at: startedAt,
    note: null,
    session_id: null,
    ruleset: null,
    competition_name: null,
    competition_date: null,
    weigh_in_kg: null,
    program_id: null,
    ...extra,
  };
}

export function block(id: string, workoutId: string, exerciseId: string, extra: Partial<WorkoutBlock> = {}): WorkoutBlock {
  return {
    ...ROW,
    id,
    workout_id: workoutId,
    position: 0,
    kind: "exercise",
    exercise_id: exerciseId,
    per_side: false,
    prescription_id: null,
    group_id: null,
    emom_minutes: null,
    note: null,
    tags: [],
    ...extra,
  };
}

let counter = 0;

/** A ticked working set; `done_at` defaults to a time that keeps creation order. */
export function set(blockRow: WorkoutBlock, extra: Partial<WorkoutSet> = {}): WorkoutSet {
  counter += 1;
  return {
    ...ROW,
    id: `set-${counter}`,
    block_id: blockRow.id,
    exercise_id: blockRow.exercise_id,
    position: counter,
    side: null,
    set_type: "working",
    load_kg: 0,
    reps: 5,
    duration_s: null,
    rpe: null,
    uncounted: false,
    done_at: new Date(Date.UTC(2026, 0, 1, 0, 0, counter)).toISOString(),
    bodyweight_kg: null,
    drop_step: 0,
    missed: false,
    attempt_result: null,
    note: null,
    ...extra,
  };
}

export function weighIn(id: string, measuredOn: string, kg: number): WeighIn {
  return { ...ROW, id, measured_on: measuredOn, bodyweight_kg: kg };
}

export function referenceMax(exerciseId: string, kg: number): ReferenceMax {
  return { ...ROW, id: `rm-${exerciseId}`, exercise_id: exerciseId, max_kg: kg };
}

export function prescription(id: string, exerciseId: string, extra: Partial<Prescription> = {}): Prescription {
  return {
    ...ROW,
    id,
    session_id: "session",
    position: 0,
    exercise_id: exerciseId,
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

export function progressData(extra: Partial<ProgressData> = {}): ProgressData {
  return {
    workouts: [],
    blocks: [],
    sets: [],
    weighIns: [],
    maxes: new Map(),
    prescriptions: new Map(),
    competitions: [],
    ...extra,
  };
}

/** Exercises by id, merged-away ids included, as `useExerciseLookup` builds them. */
export function lookup(exercises: readonly CatalogExercise[]): Map<string, CatalogExercise> {
  const byId = new Map<string, CatalogExercise>();
  for (const e of exercises) for (const from of e.merged_ids ?? []) byId.set(from, e);
  for (const e of exercises) byId.set(e.id, e);
  return byId;
}
