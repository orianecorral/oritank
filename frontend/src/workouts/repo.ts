/**
 * The phone side of logging: every write goes to Dexie first, as the same rows the server
 * stores, and queues the row in the outbox in the same transaction (#31 sends it). Deletes are
 * tombstones, and every write bumps `updated_at`, since the latest edit wins per row when
 * devices sync. Nothing here touches the network.
 *
 * Functions take the database (tests pass a fresh one) and `now` (tests pass a clock).
 */
import type { Table } from "dexie";
import type { LoadKind } from "../catalog/types";
import type { LocalDb } from "../db/local";
import { enqueue } from "../sync/outbox";
import type { SyncedStore } from "../sync/registry";
import { type Side, pairSides } from "../lib/training-math";
import { needsBodyweight } from "./logic";
import type { SyncRow, WeighIn, Workout, WorkoutBlock, WorkoutSet } from "./types";

/** Sets a new block starts with. */
export const DEFAULT_SET_COUNT = 3;

const live = <T extends SyncRow>(row: T | undefined): row is T => row !== undefined && row.deleted_at === null;

function stamp(now: Date): SyncRow {
  const at = now.toISOString();
  return { id: crypto.randomUUID(), created_at: at, updated_at: at, deleted_at: null };
}

export async function startWorkout(db: LocalDb, now: Date): Promise<Workout> {
  const row: Workout = { ...stamp(now), started_at: now.toISOString(), finished_at: null, note: null, session_id: null };
  await db.transaction("rw", logTables(db), () => add(db.workouts, [row], now));
  return row;
}

export async function finishWorkout(db: LocalDb, workoutId: string, now: Date): Promise<Workout> {
  const at = now.toISOString();
  return db.transaction("rw", logTables(db), () => patch(db.workouts, workoutId, { finished_at: at }, at));
}

/** Live Workouts, newest first. */
export async function listWorkouts(db: LocalDb): Promise<Workout[]> {
  const rows = await db.workouts.orderBy("started_at").reverse().toArray();
  return rows.filter(live);
}

export type LoadedBlock = { block: WorkoutBlock; sets: WorkoutSet[] };
export type LoadedWorkout = { workout: Workout; blocks: LoadedBlock[] };

/** A live Workout with its live blocks (in order) and their live sets, or null. */
export async function loadWorkout(db: LocalDb, workoutId: string): Promise<LoadedWorkout | null> {
  const workout = await db.workouts.get(workoutId);
  if (!live(workout)) return null;
  const blocks = (await db.workoutBlocks.where("workout_id").equals(workoutId).toArray())
    .filter(live)
    .sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
  const loaded = await Promise.all(blocks.map(async (block) => ({ block, sets: await liveSets(db, block.id) })));
  return { workout, blocks: loaded };
}

/** A block's live sets by position, left before right. */
export async function liveSets(db: LocalDb, blockId: string): Promise<WorkoutSet[]> {
  const rows = (await db.workoutSets.where("block_id").equals(blockId).toArray()).filter(live);
  return rows.sort((a, b) => a.position - b.position || sideRank(a.side) - sideRank(b.side));
}

const sideRank = (side: Side | null) => (side === "right" ? 1 : 0);

type BlockOptions = { perSide?: boolean; sets?: number };

/** Add an Exercise block at the end of the Workout, with empty working sets. */
export async function addBlock(
  db: LocalDb,
  workoutId: string,
  exerciseId: string,
  now: Date,
  { perSide = false, sets = DEFAULT_SET_COUNT }: BlockOptions = {},
): Promise<WorkoutBlock> {
  return db.transaction("rw", logTables(db), async () => {
    const existing = (await db.workoutBlocks.where("workout_id").equals(workoutId).toArray()).filter(live);
    const block: WorkoutBlock = {
      ...stamp(now),
      workout_id: workoutId,
      position: Math.max(-1, ...existing.map((b) => b.position)) + 1,
      kind: "exercise",
      exercise_id: exerciseId,
      per_side: perSide,
      prescription_id: null,
      group_id: null,
      emom_minutes: null,
    };
    await add(db.workoutBlocks, [block], now);
    const rows: WorkoutSet[] = [];
    for (let position = 0; position < sets; position++) rows.push(...newSets(block, position, now, {}));
    await add(db.workoutSets, rows, now);
    return block;
  });
}

/** One bilateral set, or a left/right pair for a per-side block. */
export function newSets(block: WorkoutBlock, position: number, now: Date, copy: Partial<WorkoutSet>): WorkoutSet[] {
  const sides: (Side | null)[] = block.per_side ? ["left", "right"] : [null];
  return sides.map((side) => ({
    ...stamp(now),
    block_id: block.id,
    exercise_id: block.exercise_id,
    position,
    side,
    set_type: copy.set_type ?? "working",
    load_kg: copy.load_kg ?? null,
    reps: null,
    duration_s: null,
    rpe: null,
    uncounted: false,
    done_at: null,
    bodyweight_kg: null,
    drop_step: 0,
    missed: false,
  }));
}

/** Add a set (or pair) after the block's last one, carrying over its type and load. */
export async function addSet(db: LocalDb, blockId: string, now: Date): Promise<WorkoutSet[]> {
  return db.transaction("rw", logTables(db), async () => {
    const block = await mustGet(db.workoutBlocks, blockId);
    const sets = await liveSets(db, blockId);
    const last = sets.at(-1);
    const rows = newSets(block, last ? last.position + 1 : 0, now, last ?? {});
    await add(db.workoutSets, rows, now);
    return rows;
  });
}

export type SetPatch = Partial<
  Pick<WorkoutSet, "set_type" | "load_kg" | "reps" | "duration_s" | "rpe" | "uncounted">
>;

export async function updateSet(db: LocalDb, setId: string, changes: SetPatch, now: Date): Promise<WorkoutSet> {
  // A transaction per write: an edit and a ✓ on the same row queue instead of racing.
  return db.transaction("rw", logTables(db), () => patch(db.workoutSets, setId, changes, now.toISOString()));
}

/**
 * Tick a set done (its ✓ time), or untick it. Ticking a weighted bodyweight or assisted set
 * snapshots the latest Weigh-in, so later Weigh-ins never change it.
 */
export async function tickSet(db: LocalDb, setId: string, loadKind: LoadKind, now: Date): Promise<WorkoutSet> {
  return db.transaction("rw", logTables(db), async () => {
    const set = await mustGet(db.workoutSets, setId);
    const at = now.toISOString();
    if (set.done_at !== null) return patch(db.workoutSets, setId, { done_at: null, bodyweight_kg: null }, at);
    const bodyweight = needsBodyweight(loadKind) ? ((await latestWeighIn(db))?.bodyweight_kg ?? null) : null;
    return patch(db.workoutSets, setId, { done_at: at, bodyweight_kg: bodyweight }, at);
  });
}

/** Delete a set; a unilateral set goes with its other side. */
export async function deleteSet(db: LocalDb, setId: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const set = await db.workoutSets.get(setId);
    if (!live(set)) return;
    const rows = (await liveSets(db, set.block_id)).filter((s) => s.position === set.position);
    await tombstone(db.workoutSets, rows, now);
  });
}

export async function deleteBlock(db: LocalDb, blockId: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const block = await db.workoutBlocks.get(blockId);
    if (!live(block)) return;
    await tombstone(db.workoutSets, await liveSets(db, blockId), now);
    await tombstone(db.workoutBlocks, [block], now);
  });
}

export async function deleteWorkout(db: LocalDb, workoutId: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const loaded = await loadWorkout(db, workoutId);
    if (!loaded) return;
    for (const { block, sets } of loaded.blocks) {
      await tombstone(db.workoutSets, sets, now);
      await tombstone(db.workoutBlocks, [block], now);
    }
    await tombstone(db.workouts, [loaded.workout], now);
  });
}

/**
 * Switch a block between bilateral and per side. Sets not yet ticked are converted (a set
 * gains a right side, or a pair keeps its left side); ticked sets are left as logged.
 */
export async function setPerSide(db: LocalDb, blockId: string, perSide: boolean, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const block = await patch(db.workoutBlocks, blockId, { per_side: perSide }, now.toISOString());
    const byPosition = new Map<number, WorkoutSet[]>();
    for (const s of await liveSets(db, blockId)) byPosition.set(s.position, [...(byPosition.get(s.position) ?? []), s]);
    for (const rows of byPosition.values()) {
      if (rows.some((s) => s.done_at !== null)) continue;
      const [first, second] = rows;
      if (!first) continue;
      if (perSide && first.side === null) {
        await patch(db.workoutSets, first.id, { side: "left" }, now.toISOString());
        await add(db.workoutSets, [{ ...first, ...stamp(now), side: "right", block_id: block.id }], now);
      } else if (!perSide && first.side !== null) {
        await patch(db.workoutSets, first.id, { side: null }, now.toISOString());
        if (second) await tombstone(db.workoutSets, [second], now);
      }
    }
  });
}

export async function addWeighIn(db: LocalDb, bodyweightKg: number, measuredOn: string, now: Date): Promise<WeighIn> {
  const row: WeighIn = { ...stamp(now), measured_on: measuredOn, bodyweight_kg: bodyweightKg };
  await db.transaction("rw", logTables(db), () => add(db.weighIns, [row], now));
  return row;
}

/** The latest Weigh-in: the highest date, then the latest created. */
export async function latestWeighIn(db: LocalDb): Promise<WeighIn | null> {
  const rows = (await db.weighIns.toArray()).filter(live);
  rows.sort((a, b) => b.measured_on.localeCompare(a.measured_on) || b.created_at.localeCompare(a.created_at));
  return rows[0] ?? null;
}

/**
 * The Exercise ids whose history counts for `exerciseId`: itself plus every Exercise the
 * Athlete merged into it (#27), read from the cached catalog. Every history lookup goes
 * through here, so sets logged or queued under a merged-away id still count.
 */
export async function historyExerciseIds(db: LocalDb, exerciseId: string): Promise<string[]> {
  const kept = await db.catalogExercises.get(exerciseId);
  return [exerciseId, ...(kept?.merged_ids ?? [])];
}

/**
 * The sets of the last Workout, started before `beforeWorkoutId`, where `exerciseId` has a
 * ticked set: in logbook order, each left/right pair folded into its weaker side.
 */
export async function lastTimeSets(db: LocalDb, exerciseId: string, beforeWorkoutId: string): Promise<WorkoutSet[]> {
  const current = await db.workouts.get(beforeWorkoutId);
  const before = current?.started_at ?? "￿";
  const sets = (await db.workoutSets.where("exercise_id").anyOf(await historyExerciseIds(db, exerciseId)).toArray()).filter(live);
  const blocks = new Map(
    (await db.workoutBlocks.bulkGet([...new Set(sets.map((s) => s.block_id))])).filter(live).map((b) => [b.id, b]),
  );
  const workouts = new Map(
    (await db.workouts.bulkGet([...new Set([...blocks.values()].map((b) => b.workout_id))]))
      .filter(live)
      .filter((w) => w.id !== beforeWorkoutId && w.started_at < before)
      .map((w) => [w.id, w]),
  );
  const workoutOf = (s: WorkoutSet) => workouts.get(blocks.get(s.block_id)?.workout_id ?? "");
  let last: Workout | undefined;
  for (const s of sets) {
    const w = workoutOf(s);
    if (w && s.done_at !== null && (!last || w.started_at > last.started_at)) last = w;
  }
  if (!last) return [];
  const mine = sets
    .filter((s) => workoutOf(s) === last)
    .sort(
      (a, b) =>
        (blocks.get(a.block_id)?.position ?? 0) - (blocks.get(b.block_id)?.position ?? 0) ||
        a.position - b.position ||
        sideRank(a.side) - sideRank(b.side),
    )
    .map((s) => ({ ...s, pair_key: `${s.block_id}:${s.position}` }));
  return pairSides(mine).map((s) => {
    const { pair_key, ...row } = s;
    void pair_key;
    return row;
  });
}

/** The "last time" hint: set number `setIndex` (0-based) of the last time, or null. */
export async function lastTimeHint(
  db: LocalDb,
  exerciseId: string,
  setIndex: number,
  beforeWorkoutId: string,
): Promise<WorkoutSet | null> {
  return (await lastTimeSets(db, exerciseId, beforeWorkoutId))[setIndex] ?? null;
}

// --- helpers ---------------------------------------------------------------------------------

type SyncTable<T extends SyncRow> = Table<T, string>;

/** Every write transaction takes the logging tables and the outbox. */
export const logTables = (db: LocalDb) => [db.workouts, db.workoutBlocks, db.workoutSets, db.weighIns, db.outbox];

/** Queue rows of `table` for the server; `table.name` is its outbox store name. */
function queue<T extends SyncRow>(table: SyncTable<T>, rows: T[], now: Date): Promise<void> {
  return enqueue(table.db as LocalDb, table.name as SyncedStore, rows, now);
}

async function add<T extends SyncRow>(table: SyncTable<T>, rows: T[], now: Date): Promise<void> {
  await table.bulkAdd(rows);
  await queue(table, rows, now);
}

async function mustGet<T extends SyncRow>(table: SyncTable<T>, id: string): Promise<T> {
  const row = await table.get(id);
  if (!live(row)) throw new Error(`No live row ${id}`);
  return row;
}

async function patch<T extends SyncRow>(table: SyncTable<T>, id: string, changes: Partial<NoInfer<T>>, at: string): Promise<T> {
  const row = { ...(await mustGet(table, id)), ...changes, updated_at: at };
  await table.put(row);
  await queue(table, [row], new Date(at));
  return row;
}

async function tombstone<T extends SyncRow>(table: SyncTable<T>, rows: T[], now: Date): Promise<void> {
  const at = now.toISOString();
  const dead = rows.map((row) => ({ ...row, deleted_at: at, updated_at: at }));
  await table.bulkPut(dead);
  await queue(table, dead, now);
}
