import { beforeEach, describe, expect, it } from "vitest";
import { LocalDb } from "../db/local";
import { emomMinutes, timelineItems } from "./groups";
import {
  addDropStep,
  addGroup,
  addRound,
  addSet,
  addWeighIn,
  deleteGroup,
  MAX_DROP_STEP,
  deleteSet,
  liveSets,
  loadWorkout,
  setMinuteState,
  setPerSide,
  setSetType,
  startWorkout,
  tickSet,
  updateSet,
} from "./repo";

let db: LocalDb;
let clock: number;
const now = () => new Date((clock += 60_000));

beforeEach(async () => {
  db = new LocalDb(`groups-${crypto.randomUUID()}`);
  await db.open();
  clock = Date.UTC(2026, 2, 2, 18);
});

const items = async (workoutId: string) => timelineItems((await loadWorkout(db, workoutId))?.blocks ?? []);
const queued = async () => (await db.outbox.toArray()).map((e) => e.key);

describe("Supersets", () => {
  it("adds a Superset mid-Workout: one block per Exercise, sharing a group, three rounds", async () => {
    const w = await startWorkout(db, now());
    const group = await addGroup(db, w.id, "superset", ["wp", "dip"], now());
    const [item] = await items(w.id);
    expect(item).toMatchObject({ kind: "superset", id: group, minutes: null });
    expect(item?.blocks.map((b) => [b.block.exercise_id, b.block.position, b.block.group_id])).toEqual([
      ["wp", 0, group],
      ["dip", 1, group],
    ]);
    expect(item?.blocks.map((b) => b.sets.map((s) => s.position))).toEqual([
      [0, 1, 2],
      [0, 1, 2],
    ]);
    expect((await queued()).filter((k) => k.startsWith("workoutBlocks/"))).toHaveLength(2);
  });

  it("needs two Exercises", async () => {
    const w = await startWorkout(db, now());
    await expect(addGroup(db, w.id, "superset", ["wp"], now())).rejects.toThrow();
  });

  it("adds a round: one more set on every Exercise, carrying its load", async () => {
    const w = await startWorkout(db, now());
    const group = await addGroup(db, w.id, "superset", ["wp", "dip"], now(), { rounds: 1 });
    const [item] = await items(w.id);
    await updateSet(db, item!.blocks[1]!.sets[0]!.id, { load_kg: 20 }, now());
    await addRound(db, group, now());
    const [after] = await items(w.id);
    expect(after?.blocks.map((b) => b.sets.map((s) => [s.position, s.load_kg]))).toEqual([
      [
        [0, null],
        [1, null],
      ],
      [
        [0, 20],
        [1, 20],
      ],
    ]);
  });

  it("deletes a whole group", async () => {
    const w = await startWorkout(db, now());
    const group = await addGroup(db, w.id, "superset", ["wp", "dip"], now());
    await deleteGroup(db, group, now());
    expect(await items(w.id)).toEqual([]);
  });

  it("places a group after the blocks already there", async () => {
    const w = await startWorkout(db, now());
    await addGroup(db, w.id, "superset", ["a", "b"], now());
    await addGroup(db, w.id, "superset", ["c", "d"], now());
    const blocks = (await loadWorkout(db, w.id))!.blocks.map((b) => b.block.position);
    expect(blocks).toEqual([0, 1, 2, 3]);
  });
});

describe("EMOMs", () => {
  it("creates every minute blank up front, alternating Exercises", async () => {
    const w = await startWorkout(db, now());
    await addGroup(db, w.id, "emom", ["wp", "dip"], now(), { minutes: 5 });
    const [item] = await items(w.id);
    expect(item).toMatchObject({ kind: "emom", minutes: 5 });
    expect(item?.blocks.map((b) => [b.block.emom_minutes, b.sets.length])).toEqual([
      [5, 3],
      [5, 2],
    ]);
    expect(emomMinutes(item!).map((m) => [m.minute, m.block.exercise_id, m.state])).toEqual([
      [1, "wp", "blank"],
      [2, "dip", "blank"],
      [3, "wp", "blank"],
      [4, "dip", "blank"],
      [5, "wp", "blank"],
    ]);
  });

  it("needs a length from 1 to 120 minutes and one Exercise or more", async () => {
    const w = await startWorkout(db, now());
    await expect(addGroup(db, w.id, "emom", ["wp"], now(), { minutes: 0 })).rejects.toThrow();
    await expect(addGroup(db, w.id, "emom", ["wp"], now(), { minutes: 121 })).rejects.toThrow();
    await expect(addGroup(db, w.id, "emom", [], now(), { minutes: 5 })).rejects.toThrow();
    await expect(addGroup(db, w.id, "emom", ["wp"], now())).rejects.toThrow();
  });

  it("marks a minute done (with the Weigh-in), missed, then blank again", async () => {
    await addWeighIn(db, 77.5, "2026-03-01", now());
    const w = await startWorkout(db, now());
    await addGroup(db, w.id, "emom", ["wp"], now(), { minutes: 3 });
    const minute = async (m: number) => emomMinutes((await items(w.id))[0]!)[m - 1]!;
    const ids = (await minute(2)).sets.map((s) => s.id);

    await setMinuteState(db, ids, "done", "weighted_bodyweight", now());
    expect((await minute(2)).state).toBe("done");
    expect((await minute(2)).sets[0]).toMatchObject({ bodyweight_kg: 77.5, missed: false });

    await setMinuteState(db, ids, "missed", "weighted_bodyweight", now());
    expect((await minute(2)).sets[0]).toMatchObject({ done_at: null, bodyweight_kg: null, missed: true });

    await setMinuteState(db, ids, "blank", "weighted_bodyweight", now());
    expect((await minute(2)).sets[0]).toMatchObject({ done_at: null, missed: false });
    expect((await minute(1)).state).toBe("blank");
  });

  it("a done minute with no Weigh-in yet snapshots no bodyweight", async () => {
    const w = await startWorkout(db, now());
    await addGroup(db, w.id, "emom", ["wp"], now(), { minutes: 2 });
    const [first] = emomMinutes((await items(w.id))[0]!);
    await setMinuteState(db, first!.sets.map((s) => s.id), "done", "weighted_bodyweight", now());
    const [done] = emomMinutes((await items(w.id))[0]!);
    expect(done!.state).toBe("done");
    expect(done!.sets[0]!.bodyweight_kg).toBeNull();
  });

  it("re-marking a done minute done keeps its ✓ time", async () => {
    const w = await startWorkout(db, now());
    await addGroup(db, w.id, "emom", ["sq"], now(), { minutes: 1 });
    const ids = emomMinutes((await items(w.id))[0]!)[0]!.sets.map((s) => s.id);
    await setMinuteState(db, ids, "done", "external", now());
    const first = (await db.workoutSets.get(ids[0]!))!.done_at;
    await setMinuteState(db, ids, "done", "external", now());
    expect((await db.workoutSets.get(ids[0]!))!.done_at).toBe(first);
  });

  it("a per-side EMOM minute is a pair", async () => {
    const w = await startWorkout(db, now());
    await addGroup(db, w.id, "emom", ["lunge"], now(), { minutes: 2, perSide: true });
    const minute = emomMinutes((await items(w.id))[0]!)[0]!;
    expect(minute.sets.map((s) => s.side)).toEqual(["left", "right"]);
  });

  it("ticking a missed minute's set clears missed", async () => {
    const w = await startWorkout(db, now());
    await addGroup(db, w.id, "emom", ["sq"], now(), { minutes: 1 });
    const [s] = emomMinutes((await items(w.id))[0]!)[0]!.sets;
    await setMinuteState(db, [s!.id], "missed", "external", now());
    const ticked = await tickSet(db, s!.id, "external", now());
    expect(ticked).toMatchObject({ missed: false });
    expect(ticked.done_at).not.toBeNull();
  });
});

describe("Drop Sets", () => {
  async function oneSet() {
    const w = await startWorkout(db, now());
    const { addBlock } = await import("./repo");
    const b = await addBlock(db, w.id, "sq", now(), { sets: 1 });
    const [s] = await liveSets(db, b.id);
    await updateSet(db, s!.id, { load_kg: 105, reps: 5 }, now());
    return { block: b, set: s! };
  }

  it("turning a set into a Drop Set adds a second step; adding steps continues from the last", async () => {
    const { block, set } = await oneSet();
    await setSetType(db, set.id, "drop", now());
    let sets = await liveSets(db, block.id);
    expect(sets.map((s) => [s.drop_step, s.set_type, s.load_kg, s.reps])).toEqual([
      [0, "drop", 105, 5],
      [1, "drop", 105, null],
    ]);
    await updateSet(db, sets[1]!.id, { load_kg: 80 }, now());
    await addDropStep(db, set.id, now());
    sets = await liveSets(db, block.id);
    expect(sets.map((s) => [s.drop_step, s.load_kg])).toEqual([
      [0, 105],
      [1, 80],
      [2, 80],
    ]);
  });

  it("stops at the server's last step, so every step can sync", async () => {
    const { block, set } = await oneSet();
    await setSetType(db, set.id, "drop", now());
    for (let i = 0; i < MAX_DROP_STEP + 3; i++) await addDropStep(db, set.id, now());
    const steps = (await liveSets(db, block.id)).map((s) => s.drop_step);
    expect(Math.max(...steps)).toBe(MAX_DROP_STEP);
    expect(steps).toHaveLength(MAX_DROP_STEP + 1);
  });

  it("ticks and unticks every step together", async () => {
    const { block, set } = await oneSet();
    await setSetType(db, set.id, "drop", now());
    await tickSet(db, set.id, "external", now());
    expect((await liveSets(db, block.id)).every((s) => s.done_at !== null)).toBe(true);
    const step = (await liveSets(db, block.id))[1]!;
    await tickSet(db, step.id, "external", now());
    expect((await liveSets(db, block.id)).every((s) => s.done_at === null)).toBe(true);
  });

  it("a new step of a ticked Drop Set is ticked too", async () => {
    const { block, set } = await oneSet();
    await setSetType(db, set.id, "drop", now());
    await tickSet(db, set.id, "external", now());
    await addDropStep(db, set.id, now());
    expect((await liveSets(db, block.id)).map((s) => s.done_at !== null)).toEqual([true, true, true]);
  });

  it("turning it back into another type drops the later steps", async () => {
    const { block, set } = await oneSet();
    await setSetType(db, set.id, "drop", now());
    await setSetType(db, set.id, "working", now());
    expect((await liveSets(db, block.id)).map((s) => [s.drop_step, s.set_type])).toEqual([[0, "working"]]);
    await setSetType(db, set.id, "warmup", now());
    expect((await liveSets(db, block.id)).map((s) => s.set_type)).toEqual(["warmup"]);
  });

  it("choosing Drop again on a Drop Set keeps its steps", async () => {
    const { block, set } = await oneSet();
    await setSetType(db, set.id, "drop", now());
    await addDropStep(db, set.id, now());
    await setSetType(db, set.id, "drop", now());
    expect((await liveSets(db, block.id)).map((s) => [s.drop_step, s.set_type])).toEqual([
      [0, "drop"],
      [1, "drop"],
      [2, "drop"],
    ]);
  });

  it("deleting a later step removes only it; deleting step 0 removes the whole set", async () => {
    const { block, set } = await oneSet();
    await setSetType(db, set.id, "drop", now());
    await addDropStep(db, set.id, now());
    const steps = await liveSets(db, block.id);
    await deleteSet(db, steps[1]!.id, now());
    expect((await liveSets(db, block.id)).map((s) => s.drop_step)).toEqual([0, 2]);
    await deleteSet(db, set.id, now());
    expect(await liveSets(db, block.id)).toEqual([]);
  });

  it("adding a set after a Drop Set copies its steps' loads", async () => {
    const { block, set } = await oneSet();
    await setSetType(db, set.id, "drop", now());
    const steps = await liveSets(db, block.id);
    await updateSet(db, steps[1]!.id, { load_kg: 70 }, now());
    await addSet(db, block.id, now());
    const rows = (await liveSets(db, block.id)).filter((s) => s.position === 1);
    expect(rows.map((s) => [s.drop_step, s.set_type, s.load_kg, s.done_at])).toEqual([
      [0, "drop", 105, null],
      [1, "drop", 70, null],
    ]);
  });

  it("a per-side Drop Set steps each side; switching sides leaves it as logged", async () => {
    const w = await startWorkout(db, now());
    const { addBlock } = await import("./repo");
    const b = await addBlock(db, w.id, "lunge", now(), { sets: 1, perSide: true });
    const [left] = await liveSets(db, b.id);
    await setSetType(db, left!.id, "drop", now());
    expect((await liveSets(db, b.id)).map((s) => [s.side, s.drop_step, s.set_type])).toEqual([
      ["left", 0, "drop"],
      ["left", 1, "drop"],
      ["right", 0, "drop"],
      ["right", 1, "drop"],
    ]);
    await setPerSide(db, b.id, false, now());
    expect(await liveSets(db, b.id)).toHaveLength(4);
  });
});
