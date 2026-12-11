import Dexie, { type Table } from "dexie";
import type { CatalogExercise } from "../catalog/types";
import type { WeighIn, Workout, WorkoutBlock, WorkoutSet } from "../workouts/types";

/**
 * The phone's local database. Everything the athlete logs is written here first.
 *
 * Migration rule: never edit an existing `version(n)` block once it has shipped. Add
 * `version(n + 1)` with the new stores (and an `.upgrade()` if rows must change), then bump
 * SCHEMA_VERSION. Rows use the same UUIDs as the server, so sync never remaps ids.
 */
export const SCHEMA_VERSION = 3;

export type MetaRow = { key: string; value: unknown };

export class LocalDb extends Dexie {
  meta!: Table<MetaRow, string>;
  /** The Exercise Catalog, replaced whole whenever the server's version changes. */
  catalogExercises!: Table<CatalogExercise, string>;
  /** Logged training (#29). Tombstoned rows stay until sync (#31) has sent them. */
  workouts!: Table<Workout, string>;
  workoutBlocks!: Table<WorkoutBlock, string>;
  workoutSets!: Table<WorkoutSet, string>;
  weighIns!: Table<WeighIn, string>;

  constructor(name = "oritank") {
    super(name);
    this.version(1).stores({ meta: "key" });
    this.version(2).stores({ catalogExercises: "id, name, *tags" });
    this.version(3).stores({
      workouts: "id, started_at",
      workoutBlocks: "id, workout_id",
      workoutSets: "id, block_id, exercise_id",
      weighIns: "id, measured_on",
    });
  }
}

export const localDb = new LocalDb();
