/**
 * The synced tables, parents first. The outbox sends them in this order, so a Workout reaches
 * the server before its blocks and a block before its sets, and the pull applies them in it.
 *
 * A new synced table (for example #33's Programs) joins with one entry here, a Dexie store of
 * the same name, and the server side's `SYNCED` entry in `backend/src/oritank/api/sync.py`.
 */
export const SYNCED = [
  { store: "workouts", server: "workouts", path: "/workouts" },
  { store: "workoutBlocks", server: "workout_blocks", path: "/workout-blocks" },
  { store: "workoutSets", server: "workout_sets", path: "/workout-sets" },
  { store: "weighIns", server: "weigh_ins", path: "/weigh-ins" },
] as const;

export type SyncedTable = (typeof SYNCED)[number];
export type SyncedStore = SyncedTable["store"];
