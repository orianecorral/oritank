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
import { dropVideosOfSets, videoTables } from "../videos/cascade";
import { isBackfilled } from "./elapsed";
import { localDate, needsBodyweight } from "./logic";
import type { MinuteState } from "./groups";
import { ATTEMPTS, attemptPlanFor, plannedLoads } from "../competitions/logic";
import { rulesetById } from "../competitions/rulesets";
import type { AttemptResult, RulesetId, SyncRow, WeighIn, Workout, WorkoutBlock, WorkoutSet, WorkoutSetType } from "./types";
import { NOT_A_COMPETITION } from "./types";

/** Sets a new block (and rounds a new Superset) starts with. */
export const DEFAULT_SET_COUNT = 3;
export const MAX_EMOM_MINUTES = 120;
/** The server's last Drop Set step (0-based): a row past it would be refused and never sync. */
export const MAX_DROP_STEP = 19;

export const live = <T extends SyncRow>(row: T | undefined): row is T => row !== undefined && row.deleted_at === null;

export function stamp(now: Date): SyncRow {
  const at = now.toISOString();
  return { id: crypto.randomUUID(), created_at: at, updated_at: at, deleted_at: null };
}

/** When a Workout done on `day` (YYYY-MM-DD) is dated: now for today, noon for an earlier day, whose time nobody knows. */
export function startOn(day: string | undefined, now: Date): string {
  return day === undefined || day >= localDate(now) ? now.toISOString() : new Date(`${day}T12:00:00`).toISOString();
}

/** Start an empty Workout, now or, for one that was not logged at the time, on an earlier `day`. */
export async function startWorkout(db: LocalDb, now: Date, day?: string): Promise<Workout> {
  const row: Workout = { ...stamp(now), started_at: startOn(day, now), finished_at: null, note: null, session_id: null, ...NOT_A_COMPETITION };
  await db.transaction("rw", logTables(db), () => add(db.workouts, [row], now));
  return row;
}

export async function finishWorkout(db: LocalDb, workoutId: string, now: Date): Promise<Workout> {
  const at = now.toISOString();
  return db.transaction("rw", logTables(db), async () => {
    const workout = await mustGet(db.workouts, workoutId);
    // Written down afterwards: how long it took is not known.
    return patch(db.workouts, workoutId, { finished_at: isBackfilled(workout) ? workout.started_at : at }, at);
  });
}

/** Put a Workout on the day it was really done, today at the latest. Its time of day and its length stay. */
export async function moveWorkout(db: LocalDb, workoutId: string, day: string, now: Date): Promise<Workout> {
  return db.transaction("rw", logTables(db), async () => {
    const workout = await mustGet(db.workouts, workoutId);
    const from = new Date(workout.started_at);
    const [y, m, d] = day.split("-").map(Number) as [number, number, number];
    const to = new Date(from);
    to.setFullYear(y, m - 1, d);
    const started = new Date(Math.min(to.getTime(), now.getTime()));
    const length = workout.finished_at === null ? null : Date.parse(workout.finished_at) - from.getTime();
    return patch(
      db.workouts,
      workoutId,
      { started_at: started.toISOString(), finished_at: length === null ? null : new Date(started.getTime() + length).toISOString() },
      now.toISOString(),
    );
  });
}

/** Live Workouts, newest first. */
export async function listWorkouts(db: LocalDb): Promise<Workout[]> {
  const rows = await db.workouts.orderBy("started_at").reverse().toArray();
  return rows.filter(live);
}

export type WorkoutSummary = { workout: Workout; exerciseIds: string[]; doneSets: number };

/** Every live Workout, newest first, with its Exercises in order. Three reads, however long the history is. */
export async function workoutSummaries(db: LocalDb): Promise<WorkoutSummary[]> {
  const [workouts, allBlocks, sets] = await Promise.all([listWorkouts(db), db.workoutBlocks.toArray(), db.workoutSets.toArray()]);
  const done = new Map<string, number>();
  for (const s of sets) if (live(s) && s.done_at !== null) done.set(s.block_id, (done.get(s.block_id) ?? 0) + 1);
  const blocks = new Map<string, WorkoutBlock[]>();
  for (const b of allBlocks) if (live(b)) blocks.set(b.workout_id, [...(blocks.get(b.workout_id) ?? []), b]);
  return workouts.map((workout) => {
    const mine = (blocks.get(workout.id) ?? []).sort(inOrder);
    return { workout, exerciseIds: mine.map((b) => b.exercise_id), doneSets: mine.reduce((sum, b) => sum + (done.get(b.id) ?? 0), 0) };
  });
}

const inOrder = (a: WorkoutBlock, b: WorkoutBlock) => a.position - b.position || a.created_at.localeCompare(b.created_at);

export type LoadedBlock = { block: WorkoutBlock; sets: WorkoutSet[] };
export type LoadedWorkout = { workout: Workout; blocks: LoadedBlock[] };

/** A live Workout with its live blocks (in order) and their live sets, or null. */
export async function loadWorkout(db: LocalDb, workoutId: string): Promise<LoadedWorkout | null> {
  const workout = await db.workouts.get(workoutId);
  if (!live(workout)) return null;
  const blocks = (await db.workoutBlocks.where("workout_id").equals(workoutId).toArray())
    .filter(live)
    .sort(inOrder);
  const loaded = await Promise.all(blocks.map(async (block) => ({ block, sets: await liveSets(db, block.id) })));
  return { workout, blocks: loaded };
}

/** A block's live sets by position, left before right, Drop Set steps in order. */
export async function liveSets(db: LocalDb, blockId: string): Promise<WorkoutSet[]> {
  const rows = (await db.workoutSets.where("block_id").equals(blockId).toArray()).filter(live);
  return rows.sort((a, b) => a.position - b.position || sideRank(a.side) - sideRank(b.side) || a.drop_step - b.drop_step);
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
      note: null,
      tags: [],
    };
    await add(db.workoutBlocks, [block], now);
    const rows: WorkoutSet[] = [];
    for (let position = 0; position < sets; position++) rows.push(...newSets(block, position, now, {}));
    await add(db.workoutSets, rows, now);
    return block;
  });
}

type GroupOptions = { rounds?: number; minutes?: number; perSide?: boolean };

/**
 * Add a Superset or an EMOM at the end of the Workout (#30): one block per Exercise, in order
 * (A, B, C…), sharing a new group id. A Superset starts with `rounds` sets per Exercise and
 * needs two Exercises or more. An EMOM has its length in `minutes` (1–120) and every minute's
 * rows from the start, blank: minute m of k Exercises is block (m − 1) mod k, position
 * ⌊(m − 1) / k⌋. Returns the group id.
 */
export async function addGroup(
  db: LocalDb,
  workoutId: string,
  kind: "superset" | "emom",
  exerciseIds: readonly string[],
  now: Date,
  { rounds = DEFAULT_SET_COUNT, minutes, perSide = false }: GroupOptions = {},
): Promise<string> {
  if (kind === "superset" && exerciseIds.length < 2) throw new Error("A Superset needs two Exercises or more");
  if (kind === "emom" && (exerciseIds.length < 1 || !validMinutes(minutes))) throw new Error("An EMOM needs an Exercise and 1–120 minutes");
  const groupId = crypto.randomUUID();
  await db.transaction("rw", logTables(db), async () => {
    const start = await nextBlockPosition(db, workoutId);
    const k = exerciseIds.length;
    for (const [i, exerciseId] of exerciseIds.entries()) {
      const block: WorkoutBlock = {
        ...stamp(now),
        workout_id: workoutId,
        position: start + i,
        kind,
        exercise_id: exerciseId,
        per_side: perSide,
        prescription_id: null,
        group_id: groupId,
        emom_minutes: kind === "emom" ? (minutes as number) : null,
        note: null,
        tags: [],
      };
      await add(db.workoutBlocks, [block], now);
      const count = kind === "emom" ? emomSetCount(minutes as number, k, i) : rounds;
      const rows: WorkoutSet[] = [];
      for (let position = 0; position < count; position++) rows.push(...newSets(block, position, now, {}));
      await add(db.workoutSets, rows, now);
    }
  });
  return groupId;
}

const validMinutes = (m: number | undefined): m is number => m !== undefined && Number.isInteger(m) && m >= 1 && m <= MAX_EMOM_MINUTES;

/** How many minutes of an EMOM of `minutes` fall on Exercise `index` of `k`. */
export function emomSetCount(minutes: number, k: number, index: number): number {
  return Math.floor(minutes / k) + (index < minutes % k ? 1 : 0);
}

async function nextBlockPosition(db: LocalDb, workoutId: string): Promise<number> {
  const existing = (await db.workoutBlocks.where("workout_id").equals(workoutId).toArray()).filter(live);
  return Math.max(-1, ...existing.map((b) => b.position)) + 1;
}

/** A group's live blocks, in order. */
export async function groupBlocks(db: LocalDb, groupId: string): Promise<WorkoutBlock[]> {
  return (await db.workoutBlocks.where("group_id").equals(groupId).toArray())
    .filter(live)
    .sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
}

/** One more Superset round: a set on every Exercise of the group, copied from its last. */
export async function addRound(db: LocalDb, groupId: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    for (const block of await groupBlocks(db, groupId)) await addSet(db, block.id, now);
  });
}

export async function deleteGroup(db: LocalDb, groupId: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    for (const block of await groupBlocks(db, groupId)) await deleteBlock(db, block.id, now);
  });
}

/**
 * Set an EMOM minute's rows (one set or a pair) done, missed or blank. Done stamps the ✓ time
 * (kept if already done) and the Weigh-in snapshot; missed and blank clear both. The clock
 * never calls this: a minute is only ever marked by the Athlete.
 */
export async function setMinuteState(
  db: LocalDb,
  setIds: readonly string[],
  state: MinuteState,
  loadKind: LoadKind,
  now: Date,
): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const at = now.toISOString();
    for (const id of setIds) {
      const set = await mustGet(db.workoutSets, id);
      const bodyweight = needsBodyweight(loadKind) ? await bodyweightAt(db, set) : null;
      if (state === "done") {
        if (set.done_at !== null) continue;
        await patch(db.workoutSets, id, { done_at: at, bodyweight_kg: bodyweight, missed: false }, at);
      } else {
        await patch(db.workoutSets, id, { done_at: null, bodyweight_kg: null, missed: state === "missed" }, at);
      }
    }
  });
}

/** A Drop Set's rows on the same side: the set itself is step 0. */
async function dropRows(db: LocalDb, set: WorkoutSet): Promise<WorkoutSet[]> {
  return (await liveSets(db, set.block_id)).filter((s) => s.position === set.position && s.side === set.side);
}

/**
 * Change a set's type (both sides of a pair). Turning it into a Drop Set adds a second load
 * step at the same load; turning a Drop Set into another type drops its later steps.
 */
export async function setSetType(db: LocalDb, setId: string, type: WorkoutSetType, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const set = await mustGet(db.workoutSets, setId);
    const at = now.toISOString();
    const position = (await liveSets(db, set.block_id)).filter((s) => s.position === set.position);
    for (const row of position) {
      if (row.drop_step > 0) {
        if (type !== "drop") await tombstone(db.workoutSets, [row], now);
        continue;
      }
      await patch(db.workoutSets, row.id, { set_type: type }, at);
      if (type === "drop" && !position.some((s) => s.side === row.side && s.drop_step > 0)) {
        await add(db.workoutSets, [{ ...row, ...stamp(now), set_type: "drop", drop_step: 1, reps: null, rpe: null }], now);
      }
    }
  });
}

/**
 * Add a load step to a Drop Set, on each side, at the last step's load; done if the set is.
 * Nothing past `MAX_DROP_STEP`.
 */
export async function addDropStep(db: LocalDb, setId: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const set = await mustGet(db.workoutSets, setId);
    const sides = [...new Set((await liveSets(db, set.block_id)).filter((s) => s.position === set.position).map((s) => s.side))];
    for (const side of sides) {
      const steps = await dropRows(db, { ...set, side });
      const last = steps.at(-1) as WorkoutSet;
      if (last.drop_step >= MAX_DROP_STEP) continue;
      const row: WorkoutSet = { ...last, ...stamp(now), drop_step: last.drop_step + 1, reps: null, rpe: null, uncounted: false, note: null };
      await add(db.workoutSets, [row], now);
    }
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
    attempt_result: null,
    note: null,
  }));
}

/** A new set copying `last`'s position rows: type and load, and every Drop Set step's load. */
function copySets(block: WorkoutBlock, position: number, previous: WorkoutSet[], now: Date): WorkoutSet[] {
  const last = previous.at(-1);
  if (!last) return newSets(block, position, now, {});
  const steps = previous.filter((s) => s.position === last.position && s.side === last.side);
  if (last.set_type !== "drop") return newSets(block, position, now, last);
  return steps.flatMap((step) =>
    newSets(block, position, now, step).map((row) => ({ ...row, drop_step: step.drop_step })),
  );
}

/** Add a set (or pair) after the block's last one, carrying over its type and load. */
export async function addSet(db: LocalDb, blockId: string, now: Date): Promise<WorkoutSet[]> {
  return db.transaction("rw", logTables(db), async () => {
    const block = await mustGet(db.workoutBlocks, blockId);
    const sets = await liveSets(db, blockId);
    const last = sets.at(-1);
    const rows = copySets(block, last ? last.position + 1 : 0, sets.filter((s) => s.side !== "right"), now);
    await add(db.workoutSets, rows, now);
    return rows;
  });
}

/**
 * Put warm-up sets before a block's working sets, after the warm-ups it already has. Those behind
 * move down. Returns the new rows.
 */
export async function addWarmups(
  db: LocalDb,
  blockId: string,
  warmups: readonly Pick<WorkoutSet, "load_kg" | "reps">[],
  now: Date,
): Promise<WorkoutSet[]> {
  return db.transaction("rw", logTables(db), async () => {
    const block = await mustGet(db.workoutBlocks, blockId);
    if (block.kind === "emom") throw new Error("An EMOM's sets are its minutes");
    const sets = await liveSets(db, blockId);
    const start = sets.find((s) => s.set_type !== "warmup")?.position ?? (sets.at(-1)?.position ?? -1) + 1;
    for (const s of sets) {
      if (s.position >= start) await patch(db.workoutSets, s.id, { position: s.position + warmups.length }, now.toISOString());
    }
    const rows = warmups.flatMap(({ load_kg, reps }, i) =>
      newSets(block, start + i, now, { set_type: "warmup", load_kg }).map((row) => ({ ...row, reps })),
    );
    await add(db.workoutSets, rows, now);
    return rows;
  });
}

export type SetPatch = Partial<
  Pick<WorkoutSet, "set_type" | "load_kg" | "reps" | "duration_s" | "rpe" | "uncounted">
>;

type SetPatchAll = Partial<Pick<WorkoutSet, "done_at" | "bodyweight_kg" | "missed">>;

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
    // A Drop Set's steps tick together (#30); the row asked for is returned.
    const rows = set.set_type === "drop" ? await dropRows(db, set) : [set];
    const changes: SetPatchAll =
      set.done_at !== null
        ? { done_at: null, bodyweight_kg: null }
        : {
            done_at: at,
            bodyweight_kg: needsBodyweight(loadKind) ? await bodyweightAt(db, set) : null,
            missed: false,
          };
    let out = set;
    for (const row of rows) {
      const patched = await patch(db.workoutSets, row.id, changes, at);
      if (row.id === setId) out = patched;
    }
    return out;
  });
}

/**
 * Delete a set and its Lift Videos (#40); a unilateral set goes with its other side, a Drop
 * Set with its steps. Deleting a later Drop Set step removes only that step (on both sides).
 */
export async function deleteSet(db: LocalDb, setId: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const set = await db.workoutSets.get(setId);
    if (!live(set)) return;
    const rows = (await liveSets(db, set.block_id)).filter(
      (s) => s.position === set.position && (set.drop_step === 0 || s.drop_step === set.drop_step),
    );
    await dropVideosOfSets(db, rows.map((s) => s.id), now);
    await tombstone(db.workoutSets, rows, now);
  });
}

export async function deleteBlock(db: LocalDb, blockId: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const block = await db.workoutBlocks.get(blockId);
    if (!live(block)) return;
    const sets = await liveSets(db, blockId);
    await dropVideosOfSets(db, sets.map((s) => s.id), now);
    await tombstone(db.workoutSets, sets, now);
    await tombstone(db.workoutBlocks, [block], now);
  });
}

export async function deleteWorkout(db: LocalDb, workoutId: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const loaded = await loadWorkout(db, workoutId);
    if (!loaded) return;
    for (const { block, sets } of loaded.blocks) {
      await dropVideosOfSets(db, sets.map((s) => s.id), now);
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
      // Ticked sets and Drop Sets are left as logged.
      if (rows.some((s) => s.done_at !== null || s.set_type === "drop")) continue;
      const [first, second] = rows;
      if (!first) continue;
      if (perSide && first.side === null) {
        await patch(db.workoutSets, first.id, { side: "left" }, now.toISOString());
        await add(db.workoutSets, [{ ...first, ...stamp(now), side: "right", block_id: block.id, note: null }], now);
      } else if (!perSide && first.side !== null) {
        await patch(db.workoutSets, first.id, { side: null }, now.toISOString());
        if (second) {
          await dropVideosOfSets(db, [second.id], now);
          await tombstone(db.workoutSets, [second], now);
        }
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

/** The Weigh-in that says the bodyweight on `day`: the last one by then, else the first one after. */
export async function weighInFor(db: LocalDb, day: string): Promise<WeighIn | null> {
  const rows = (await db.weighIns.toArray()).filter(live);
  rows.sort((a, b) => b.measured_on.localeCompare(a.measured_on) || b.created_at.localeCompare(a.created_at));
  return rows.find((w) => w.measured_on <= day) ?? rows.at(-1) ?? null;
}

/** The bodyweight a set being ticked snapshots: the latest, or that day's in a Workout written down afterwards. */
async function bodyweightAt(db: LocalDb, set: WorkoutSet): Promise<number | null> {
  const workout = await db.workouts.get((await db.workoutBlocks.get(set.block_id))?.workout_id ?? "");
  const weighIn = workout && isBackfilled(workout) ? await weighInFor(db, localDate(new Date(workout.started_at))) : await latestWeighIn(db);
  return weighIn?.bodyweight_kg ?? null;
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
  // A Drop Set shows as its first step; EMOM minutes are sets like any other.
  const sets = (await db.workoutSets.where("exercise_id").anyOf(await historyExerciseIds(db, exerciseId)).toArray())
    .filter(live)
    .filter((s) => s.drop_step === 0);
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

// --- Competitions (#39) ----------------------------------------------------------------------

export type CompetitionInput = {
  name: string;
  /** The meet day, YYYY-MM-DD. */
  date: string;
  ruleset: RulesetId;
  weighInKg: number;
  /** The Program whose Attempt Plan the Competition shows, or null. */
  programId: string | null;
};

/**
 * Start a Competition: the Workout with its federation, name, date and weigh-in (also recorded
 * as a Weigh-in on the meet day), then one lone block per Competition Lift of the Ruleset, in
 * meet order, each with its three Attempts. With a Program, each lift takes the Exercise its
 * Attempt Plan names (a chin-up for Pull) and its Attempts start at the planned loads, which
 * the Athlete edits before judging. Nothing judges an Attempt or applies the plan's rules.
 */
export async function startCompetition(db: LocalDb, input: CompetitionInput, now: Date): Promise<Workout> {
  const ruleset = rulesetById(input.ruleset);
  if (!ruleset) throw new Error(`Unknown federation ${input.ruleset}`);
  return db.transaction("rw", [...logTables(db), db.attemptPlans], async () => {
    const workout: Workout = {
      ...stamp(now),
      started_at: now.toISOString(),
      finished_at: null,
      note: null,
      session_id: null,
      ruleset: input.ruleset,
      competition_name: input.name,
      competition_date: input.date,
      weigh_in_kg: input.weighInKg,
      program_id: input.programId,
    };
    await add(db.workouts, [workout], now);
    await add(db.weighIns, [{ ...stamp(now), measured_on: input.date, bodyweight_kg: input.weighInKg }], now);
    const plans = input.programId ? await db.attemptPlans.where("program_id").equals(input.programId).toArray() : [];
    for (const [position, lift] of ruleset.lifts.entries()) {
      const plan = attemptPlanFor(plans, lift.exerciseIds);
      const exerciseId = plan?.exercise_id ?? lift.exerciseIds[0]!;
      const block: WorkoutBlock = {
        ...stamp(now),
        workout_id: workout.id,
        position,
        kind: "exercise",
        exercise_id: exerciseId,
        per_side: false,
        prescription_id: null,
        group_id: null,
        emom_minutes: null,
        note: null,
        tags: [],
      };
      await add(db.workoutBlocks, [block], now);
      const loads = plannedLoads(plan);
      const attempts = Array.from({ length: ATTEMPTS }, (_, n) =>
        newSets(block, n, now, { set_type: "attempt", load_kg: loads[n] ?? null }).map((s) => ({ ...s, reps: 1 })),
      ).flat();
      await add(db.workoutSets, attempts, now);
    }
    return workout;
  });
}

/**
 * Judge an Attempt Good Lift or No Lift (null clears it). A judged Attempt is done; a weighted
 * bodyweight lift takes the Competition's weigh-in as its bodyweight.
 */
export async function setAttemptResult(
  db: LocalDb,
  setId: string,
  result: AttemptResult | null,
  loadKind: LoadKind,
  now: Date,
): Promise<WorkoutSet> {
  return db.transaction("rw", logTables(db), async () => {
    const set = await mustGet(db.workoutSets, setId);
    if (set.set_type !== "attempt") throw new Error(`Set ${setId} is not an Attempt`);
    const block = await mustGet(db.workoutBlocks, set.block_id);
    const workout = await mustGet(db.workouts, block.workout_id);
    const at = now.toISOString();
    const judged = result !== null;
    return patch(
      db.workoutSets,
      setId,
      {
        attempt_result: result,
        done_at: judged ? (set.done_at ?? at) : null,
        bodyweight_kg: judged && needsBodyweight(loadKind) ? workout.weigh_in_kg : null,
      },
      at,
    );
  });
}

/** Fill a lift with another of its Exercises (Pull: pull-up or chin-up) before any judgement. */
export async function switchLiftExercise(db: LocalDb, blockId: string, exerciseId: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const block = await mustGet(db.workoutBlocks, blockId);
    const sets = await liveSets(db, blockId);
    if (sets.some((s) => s.attempt_result !== null)) throw new Error("A judged lift keeps its Exercise");
    const at = now.toISOString();
    await patch(db.workoutBlocks, block.id, { exercise_id: exerciseId }, at);
    for (const s of sets) await patch(db.workoutSets, s.id, { exercise_id: exerciseId }, at);
  });
}

/** The best Good Lift per Exercise in every other Competition held before this one. */
export async function previousCompetitionBests(db: LocalDb, workoutId: string): Promise<Map<string, number>> {
  const current = await db.workouts.get(workoutId);
  const before = current?.started_at ?? "\uffff";
  const earlier = (await db.workouts.toArray()).filter(
    (w) => live(w) && w.ruleset !== null && w.id !== workoutId && w.started_at < before,
  );
  const blocks = (await db.workoutBlocks.where("workout_id").anyOf(earlier.map((w) => w.id)).toArray()).filter(live);
  const sets = (await db.workoutSets.where("block_id").anyOf(blocks.map((b) => b.id)).toArray()).filter(live);
  const bests = new Map<string, number>();
  for (const s of sets) {
    if (s.set_type !== "attempt" || s.attempt_result !== "good" || s.uncounted) continue;
    const load = s.load_kg ?? 0;
    if (load > (bests.get(s.exercise_id) ?? -Infinity)) bests.set(s.exercise_id, load);
  }
  return bests;
}

// --- helpers ---------------------------------------------------------------------------------

type SyncTable<T extends SyncRow> = Table<T, string>;

/** Every write transaction takes the logging tables, the Lift Videos and the outbox. */
export const logTables = (db: LocalDb) => [
  db.workouts,
  db.workoutBlocks,
  db.workoutSets,
  db.weighIns,
  ...videoTables(db),
  db.outbox,
];

/** Queue rows of `table` for the server; `table.name` is its outbox store name. */
function queue<T extends SyncRow>(table: SyncTable<T>, rows: T[], now: Date): Promise<void> {
  return enqueue(table.db as LocalDb, table.name as SyncedStore, rows, now);
}

export async function add<T extends SyncRow>(table: SyncTable<T>, rows: T[], now: Date): Promise<void> {
  await table.bulkAdd(rows);
  await queue(table, rows, now);
}

async function mustGet<T extends SyncRow>(table: SyncTable<T>, id: string): Promise<T> {
  const row = await table.get(id);
  if (!live(row)) throw new Error(`No live row ${id}`);
  return row;
}

export async function patch<T extends SyncRow>(table: SyncTable<T>, id: string, changes: Partial<NoInfer<T>>, at: string): Promise<T> {
  const row = { ...(await mustGet(table, id)), ...changes, updated_at: at };
  await table.put(row);
  await queue(table, [row], new Date(at));
  return row;
}

export async function tombstone<T extends SyncRow>(table: SyncTable<T>, rows: T[], now: Date): Promise<void> {
  const at = now.toISOString();
  const dead = rows.map((row) => ({ ...row, deleted_at: at, updated_at: at }));
  await table.bulkPut(dead);
  await queue(table, dead, now);
}
