import { beforeEach, describe, expect, it } from "vitest";
import { exercise } from "../catalog/fixtures";
import { LocalDb } from "../db/local";
import {
  addBlock,
  addSet,
  addWeighIn,
  deleteBlock,
  deleteSet,
  deleteWorkout,
  finishWorkout,
  historyExerciseIds,
  lastTimeHint,
  lastTimeSets,
  latestWeighIn,
  liveSets,
  loadWorkout,
  listWorkouts,
  setPerSide,
  startWorkout,
  tickSet,
  updateSet,
} from "./repo";

let db: LocalDb;
let clock: number;
const now = () => new Date((clock += 60_000));

beforeEach(async () => {
  db = new LocalDb(`repo-${crypto.randomUUID()}`);
  await db.open();
  clock = Date.UTC(2026, 2, 2, 18);
});

describe("workouts", () => {
  it("starts an empty Workout and lists it newest first", async () => {
    const first = await startWorkout(db, now());
    const second = await startWorkout(db, now());
    expect(first.finished_at).toBeNull();
    expect(first.created_at).toBe(first.updated_at);
    expect((await listWorkouts(db)).map((w) => w.id)).toEqual([second.id, first.id]);
  });

  it("adds a block with three empty working sets, then more blocks after it", async () => {
    const w = await startWorkout(db, now());
    const a = await addBlock(db, w.id, "sq", now());
    const b = await addBlock(db, w.id, "wp", now());
    expect([a.position, b.position]).toEqual([0, 1]);
    const sets = await liveSets(db, a.id);
    expect(sets.map((s) => [s.position, s.side, s.set_type, s.exercise_id])).toEqual([
      [0, null, "working", "sq"],
      [1, null, "working", "sq"],
      [2, null, "working", "sq"],
    ]);
    const loaded = await loadWorkout(db, w.id);
    expect(loaded?.blocks.map((x) => x.block.id)).toEqual([a.id, b.id]);
    expect(loaded?.blocks[0]?.sets).toHaveLength(3);
  });

  it("a per-side block creates left/right pairs", async () => {
    const w = await startWorkout(db, now());
    const blk = await addBlock(db, w.id, "lunge", now(), { perSide: true });
    const sets = await liveSets(db, blk.id);
    expect(sets.map((s) => [s.position, s.side])).toEqual([
      [0, "left"],
      [0, "right"],
      [1, "left"],
      [1, "right"],
      [2, "left"],
      [2, "right"],
    ]);
  });

  it("adds a set after the last one, copying its load and type", async () => {
    const w = await startWorkout(db, now());
    const blk = await addBlock(db, w.id, "sq", now());
    const [, , last] = await liveSets(db, blk.id);
    await updateSet(db, last!.id, { load_kg: 100, set_type: "amrap" }, now());
    const added = await addSet(db, blk.id, now());
    expect(added).toHaveLength(1);
    expect([added[0]?.position, added[0]?.load_kg, added[0]?.set_type, added[0]?.reps]).toEqual([3, 100, "amrap", null]);
  });

  it("adds a pair to a per-side block, and a first set to an emptied block", async () => {
    const w = await startWorkout(db, now());
    const blk = await addBlock(db, w.id, "lunge", now(), { perSide: true, sets: 0 });
    const pair = await addSet(db, blk.id, now());
    expect(pair.map((s) => [s.position, s.side, s.load_kg])).toEqual([
      [0, "left", null],
      [0, "right", null],
    ]);
  });

  it("every write bumps updated_at", async () => {
    const w = await startWorkout(db, now());
    const blk = await addBlock(db, w.id, "sq", now());
    const [s] = await liveSets(db, blk.id);
    const before = s!.updated_at;
    const after = await updateSet(db, s!.id, { reps: 5 }, now());
    expect(after.updated_at > before).toBe(true);
    expect(after.reps).toBe(5);
  });

  it("finishes a Workout", async () => {
    const w = await startWorkout(db, now());
    const done = await finishWorkout(db, w.id, now());
    expect(done.finished_at).not.toBeNull();
    expect(done.updated_at).toBe(done.finished_at);
  });

  it("toggling per side turns untouched sets into pairs and back", async () => {
    const w = await startWorkout(db, now());
    const blk = await addBlock(db, w.id, "lunge", now(), { sets: 2 });
    const [first] = await liveSets(db, blk.id);
    await tickSet(db, first!.id, "external", now());
    await setPerSide(db, blk.id, true, now());
    let sets = await liveSets(db, blk.id);
    expect(sets.map((s) => [s.position, s.side])).toEqual([
      [0, null],
      [1, "left"],
      [1, "right"],
    ]);
    expect((await db.workoutBlocks.get(blk.id))?.per_side).toBe(true);
    await setPerSide(db, blk.id, false, now());
    sets = await liveSets(db, blk.id);
    expect(sets.map((s) => [s.position, s.side])).toEqual([
      [0, null],
      [1, null],
    ]);
  });
});

describe("ticking", () => {
  it("records the ✓ time and toggles back", async () => {
    const w = await startWorkout(db, now());
    const blk = await addBlock(db, w.id, "sq", now());
    const [s] = await liveSets(db, blk.id);
    const ticked = await tickSet(db, s!.id, "external", now());
    expect(ticked.done_at).toBe(ticked.updated_at);
    expect(ticked.bodyweight_kg).toBeNull();
    const unticked = await tickSet(db, s!.id, "external", now());
    expect(unticked.done_at).toBeNull();
  });

  it("snapshots the latest Weigh-in on weighted and assisted sets", async () => {
    await addWeighIn(db, 71, "2026-02-20", now());
    await addWeighIn(db, 72.5, "2026-03-01", now());
    const w = await startWorkout(db, now());
    const blk = await addBlock(db, w.id, "wp", now());
    const [a, b, c] = await liveSets(db, blk.id);
    expect((await tickSet(db, a!.id, "weighted_bodyweight", now())).bodyweight_kg).toBe(72.5);
    expect((await tickSet(db, b!.id, "assisted", now())).bodyweight_kg).toBe(72.5);
    expect((await tickSet(db, c!.id, "bodyweight", now())).bodyweight_kg).toBeNull();
    // A later Weigh-in never changes a past set.
    await addWeighIn(db, 80, "2026-03-03", now());
    expect((await db.workoutSets.get(a!.id))?.bodyweight_kg).toBe(72.5);
    // Unticking drops the snapshot.
    expect((await tickSet(db, a!.id, "weighted_bodyweight", now())).bodyweight_kg).toBeNull();
  });

  it("refuses to touch a missing or deleted set", async () => {
    await expect(tickSet(db, "nope", "external", now())).rejects.toThrow();
    await expect(updateSet(db, "nope", { reps: 1 }, now())).rejects.toThrow();
  });
});

describe("deleting", () => {
  it("deleting a set tombstones both sides of a pair", async () => {
    const w = await startWorkout(db, now());
    const blk = await addBlock(db, w.id, "lunge", now(), { perSide: true });
    const [left] = await liveSets(db, blk.id);
    await deleteSet(db, left!.id, now());
    expect((await liveSets(db, blk.id)).map((s) => s.position)).toEqual([1, 1, 2, 2]);
    const tombstoned = (await db.workoutSets.toArray()).filter((s) => s.deleted_at);
    expect(tombstoned).toHaveLength(2);
    expect(tombstoned.every((s) => s.updated_at === s.deleted_at)).toBe(true);
    await deleteSet(db, "nope", now());
  });

  it("deleting a block tombstones its sets", async () => {
    const w = await startWorkout(db, now());
    const blk = await addBlock(db, w.id, "sq", now());
    await deleteBlock(db, blk.id, now());
    expect((await loadWorkout(db, w.id))?.blocks).toEqual([]);
    expect(await liveSets(db, blk.id)).toEqual([]);
    expect(await db.workoutSets.count()).toBe(3);
  });

  it("deleting a Workout tombstones its blocks and sets", async () => {
    const w = await startWorkout(db, now());
    await addBlock(db, w.id, "sq", now());
    await deleteWorkout(db, w.id, now());
    expect(await listWorkouts(db)).toEqual([]);
    expect(await loadWorkout(db, w.id)).toBeNull();
    expect((await db.workoutBlocks.toArray()).every((b) => b.deleted_at)).toBe(true);
    expect((await db.workoutSets.toArray()).every((s) => s.deleted_at)).toBe(true);
  });
});

describe("Weigh-ins", () => {
  it("the latest has the highest date, then the latest created", async () => {
    expect(await latestWeighIn(db)).toBeNull();
    await addWeighIn(db, 70, "2026-03-01", now());
    const later = await addWeighIn(db, 71, "2026-03-02", now());
    expect((await latestWeighIn(db))?.id).toBe(later.id);
    const sameDay = await addWeighIn(db, 71.5, "2026-03-02", now());
    expect((await latestWeighIn(db))?.id).toBe(sameDay.id);
    await addWeighIn(db, 60, "2026-02-01", now());
    expect((await latestWeighIn(db))?.bodyweight_kg).toBe(71.5);
  });
});

describe("the last time hint", () => {
  async function logged(exercise: string, rows: { load: number; reps: number; side?: "left" | "right"; done?: boolean }[]) {
    const w = await startWorkout(db, now());
    const blk = await addBlock(db, w.id, exercise, now(), { sets: 0 });
    let position = -1;
    for (const r of rows) {
      if (r.side !== "right") position += 1;
      const id = crypto.randomUUID();
      const stamp = now().toISOString();
      await db.workoutSets.add({
        id,
        created_at: stamp,
        updated_at: stamp,
        deleted_at: null,
        block_id: blk.id,
        exercise_id: exercise,
        position,
        side: r.side ?? null,
        set_type: "working",
        load_kg: r.load,
        reps: r.reps,
        duration_s: null,
        rpe: null,
        uncounted: false,
        done_at: r.done === false ? null : stamp,
        bodyweight_kg: null,
        drop_step: 0,
        missed: false,
        attempt_result: null,
        note: null,
      });
    }
    return w;
  }

  it("shows the same set number from the last Workout with that Exercise", async () => {
    await logged("sq", [{ load: 90, reps: 5 }]);
    await logged("sq", [
      { load: 100, reps: 5 },
      { load: 102.5, reps: 4 },
    ]);
    await logged("bench", [{ load: 60, reps: 8 }]);
    const today = await startWorkout(db, now());
    expect(await lastTimeHint(db, "sq", 1, today.id)).toMatchObject({ load_kg: 102.5, reps: 4 });
    expect(await lastTimeHint(db, "sq", 0, today.id)).toMatchObject({ load_kg: 100, reps: 5 });
    expect(await lastTimeHint(db, "sq", 2, today.id)).toBeNull();
    expect(await lastTimeHint(db, "deadlift", 0, today.id)).toBeNull();
  });

  it("ignores later Workouts, the current one, deleted ones and Workouts with nothing done", async () => {
    const old = await logged("sq", [{ load: 80, reps: 5 }]);
    const current = await logged("sq", [{ load: 95, reps: 5 }]);
    const gone = await logged("sq", [{ load: 999, reps: 1 }]);
    await deleteWorkout(db, gone.id, now());
    await logged("sq", [{ load: 1, reps: 1, done: false }]);
    expect(await lastTimeHint(db, "sq", 0, current.id)).toMatchObject({ load_kg: 80 });
    expect(await lastTimeHint(db, "sq", 0, old.id)).toBeNull();
  });

  it("a pair shows its weaker side", async () => {
    await logged("lunge", [
      { load: 20, reps: 8, side: "left" },
      { load: 20, reps: 6, side: "right" },
    ]);
    const today = await startWorkout(db, now());
    const [hint] = await lastTimeSets(db, "lunge", today.id);
    expect([hint?.reps, hint?.side]).toEqual([6, null]);
  });

  it("follows Exercise merges: sets logged under a merged-away Exercise count for the kept one", async () => {
    await db.catalogExercises.bulkPut([
      exercise("sq", "Squat", { merged_ids: ["dup"] }),
      exercise("bench", "Bench press"),
    ]);
    expect(await historyExerciseIds(db, "sq")).toEqual(["sq", "dup"]);
    expect(await historyExerciseIds(db, "bench")).toEqual(["bench"]);
    expect(await historyExerciseIds(db, "not-cached")).toEqual(["not-cached"]);

    await logged("dup", [{ load: 110, reps: 3 }]);
    const today = await startWorkout(db, now());
    expect(await lastTimeHint(db, "sq", 0, today.id)).toMatchObject({ load_kg: 110, reps: 3 });
  });
});

describe("outbox (#31)", () => {
  const queued = async () => (await db.outbox.toArray()).map((e) => e.key).sort();

  it("queues every row a write creates, in the same transaction", async () => {
    const w = await startWorkout(db, now());
    const b = await addBlock(db, w.id, "sq", now(), { sets: 2 });
    const sets = await liveSets(db, b.id);
    const weigh = await addWeighIn(db, 80, "2026-03-02", now());
    expect(await queued()).toEqual(
      [`workouts/${w.id}`, `workoutBlocks/${b.id}`, ...sets.map((s) => `workoutSets/${s.id}`), `weighIns/${weigh.id}`].sort(),
    );
  });

  it("keeps one entry per row and the first queued time across edits", async () => {
    const w = await startWorkout(db, now());
    const b = await addBlock(db, w.id, "sq", now(), { sets: 1 });
    const [set] = await liveSets(db, b.id);
    const firstQueued = (await db.outbox.get(`workoutSets/${set!.id}`))?.queued_at;
    await updateSet(db, set!.id, { reps: 5 }, now());
    await tickSet(db, set!.id, "external", now());
    const entries = await db.outbox.where("store").equals("workoutSets").toArray();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id: set!.id, store: "workoutSets", queued_at: firstQueued });
  });

  it("queues tombstones and the rows a cascade touches", async () => {
    const w = await startWorkout(db, now());
    const b = await addBlock(db, w.id, "sq", now(), { sets: 1 });
    const [set] = await liveSets(db, b.id);
    await db.outbox.clear(); // as if everything had been sent
    await deleteWorkout(db, w.id, now());
    expect(await queued()).toEqual([`workoutBlocks/${b.id}`, `workoutSets/${set!.id}`, `workouts/${w.id}`].sort());
  });

  it("queues what finishing, adding a set and switching sides change", async () => {
    const w = await startWorkout(db, now());
    const b = await addBlock(db, w.id, "sq", now(), { sets: 1 });
    await db.outbox.clear();
    await finishWorkout(db, w.id, now());
    const added = await addSet(db, b.id, now());
    await setPerSide(db, b.id, true, now());
    const all = await liveSets(db, b.id);
    expect(await queued()).toEqual(
      [`workouts/${w.id}`, `workoutBlocks/${b.id}`, ...all.map((s) => `workoutSets/${s.id}`)].sort(),
    );
    expect(all.map((s) => s.id)).toEqual(expect.arrayContaining(added.map((s) => s.id)));
  });

  it("queues a deleted set and a deleted block", async () => {
    const w = await startWorkout(db, now());
    const b = await addBlock(db, w.id, "sq", now(), { sets: 2 });
    const [first, second] = await liveSets(db, b.id);
    await db.outbox.clear();
    await deleteSet(db, first!.id, now());
    expect(await queued()).toEqual([`workoutSets/${first!.id}`]);
    await deleteBlock(db, b.id, now());
    expect(await queued()).toEqual([`workoutBlocks/${b.id}`, `workoutSets/${first!.id}`, `workoutSets/${second!.id}`].sort());
  });
});
