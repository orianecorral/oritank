import { beforeEach, describe, expect, it } from "vitest";
import { LocalDb } from "../db/local";
import { addAttemptPlan, createProgram, updateAttemptPlan } from "../programs/repo";
import {
  addBlock,
  latestWeighIn,
  loadWorkout,
  previousCompetitionBests,
  setAttemptResult,
  startCompetition,
  startWorkout,
  switchLiftExercise,
  updateSet,
} from "../workouts/repo";

// Every number below is invented.
const MU = "0d46227f-eff4-5abe-8b67-e5f532e50f7f";
const PULL_UP = "94b87104-6de2-50db-a7a2-e5c66e8692ef";
const CHIN_UP = "82588ed5-3c7e-56bd-bd3c-672116ec3db0";
const DIP = "4dd83c27-aea0-5062-acf4-c430c90c4afe";
const SQUAT = "96510eda-7ec4-50ff-b9b0-7bfb81eba989";

let db: LocalDb;
let clock: number;
const now = () => new Date((clock += 60_000));
const meet = { name: "Open de test", date: "2026-05-09", ruleset: "fnsl" as const, weighInKg: 81.5, programId: null };

beforeEach(async () => {
  db = new LocalDb(`competition-${crypto.randomUUID()}`);
  await db.open();
  clock = Date.UTC(2026, 4, 9, 8);
});

describe("startCompetition", () => {
  it("creates the Competition with one block of three Attempts per lift, in meet order", async () => {
    const w = await startCompetition(db, meet, now());
    expect(w).toMatchObject({ ruleset: "fnsl", competition_name: "Open de test", competition_date: "2026-05-09", weigh_in_kg: 81.5, program_id: null });
    const loaded = (await loadWorkout(db, w.id))!;
    expect(loaded.blocks.map((b) => b.block.exercise_id)).toEqual([MU, PULL_UP, DIP, SQUAT]);
    for (const { block, sets } of loaded.blocks) {
      expect(block.kind).toBe("exercise");
      expect(sets.map((s) => [s.set_type, s.position, s.reps, s.load_kg, s.attempt_result, s.done_at])).toEqual([
        ["attempt", 0, 1, null, null, null],
        ["attempt", 1, 1, null, null, null],
        ["attempt", 2, 1, null, null, null],
      ]);
    }
  });

  it("records the meet weigh-in as a Weigh-in", async () => {
    await startCompetition(db, meet, now());
    expect(await latestWeighIn(db)).toMatchObject({ measured_on: "2026-05-09", bodyweight_kg: 81.5 });
  });

  it("pre-fills each Attempt with the Program's Attempt Plan, and its pull Exercise", async () => {
    const program = await createProgram(db, "Prépa", now());
    const pull = await addAttemptPlan(db, program.id, CHIN_UP, now());
    await updateAttemptPlan(db, pull.id, { opener_kg: 35, second_kg: 40, third_kg: null, rules: "Si facile, +2,5" }, now());
    const squat = await addAttemptPlan(db, program.id, SQUAT, now());
    await updateAttemptPlan(db, squat.id, { opener_kg: 150, second_kg: 157.5, third_kg: 162.5 }, now());
    const w = await startCompetition(db, { ...meet, programId: program.id }, now());
    expect(w.program_id).toBe(program.id);
    const loaded = (await loadWorkout(db, w.id))!;
    expect(loaded.blocks.map((b) => b.block.exercise_id)).toEqual([MU, CHIN_UP, DIP, SQUAT]);
    expect(loaded.blocks.map((b) => b.sets.map((s) => s.load_kg))).toEqual([
      [null, null, null],
      [35, 40, null],
      [null, null, null],
      [150, 157.5, 162.5],
    ]);
  });

  it("refuses a federation it does not know", async () => {
    await expect(startCompetition(db, { ...meet, ruleset: "ipf" as never }, now())).rejects.toThrow();
    expect(await db.workouts.count()).toBe(0);
  });

  it("queues every row for the server", async () => {
    const w = await startCompetition(db, meet, now());
    const stores = (await db.outbox.toArray()).map((e) => e.store);
    expect(stores.filter((s) => s === "workouts")).toHaveLength(1);
    expect(stores.filter((s) => s === "weighIns")).toHaveLength(1);
    expect(stores.filter((s) => s === "workoutBlocks")).toHaveLength(4);
    expect(stores.filter((s) => s === "workoutSets")).toHaveLength(12);
    expect(await db.outbox.get(`workouts/${w.id}`)).toBeDefined();
  });
});

describe("setAttemptResult", () => {
  async function firstAttempt(exerciseIndex = 1) {
    const w = await startCompetition(db, meet, now());
    const loaded = (await loadWorkout(db, w.id))!;
    return loaded.blocks[exerciseIndex]!.sets[0]!;
  }

  it("judges an Attempt Good Lift, done, at the meet's bodyweight", async () => {
    const attempt = await firstAttempt();
    await updateSet(db, attempt.id, { load_kg: 40 }, now());
    const judged = await setAttemptResult(db, attempt.id, "good", "weighted_bodyweight", now());
    expect(judged).toMatchObject({ attempt_result: "good", bodyweight_kg: 81.5, load_kg: 40 });
    expect(judged.done_at).not.toBeNull();
    expect((await db.outbox.get(`workoutSets/${attempt.id}`))).toBeDefined();
  });

  it("judges only Attempts", async () => {
    const w = await startWorkout(db, now());
    const blk = await addBlock(db, w.id, SQUAT, now(), { sets: 1 });
    const [set] = (await loadWorkout(db, w.id))!.blocks.find((b) => b.block.id === blk.id)!.sets;
    await expect(setAttemptResult(db, set!.id, "good", "external", now())).rejects.toThrow();
  });

  it("takes no bodyweight for a barbell lift, and can be changed or cleared", async () => {
    const attempt = await firstAttempt(3);
    expect(await setAttemptResult(db, attempt.id, "no", "external", now())).toMatchObject({ attempt_result: "no", bodyweight_kg: null });
    const cleared = await setAttemptResult(db, attempt.id, null, "external", now());
    expect(cleared).toMatchObject({ attempt_result: null, done_at: null, bodyweight_kg: null });
  });
});

describe("switchLiftExercise", () => {
  it("moves the pull from pull-up to chin-up while nothing is judged", async () => {
    const w = await startCompetition(db, meet, now());
    const pull = (await loadWorkout(db, w.id))!.blocks[1]!;
    await switchLiftExercise(db, pull.block.id, CHIN_UP, now());
    const after = (await loadWorkout(db, w.id))!.blocks[1]!;
    expect(after.block.exercise_id).toBe(CHIN_UP);
    expect(after.sets.map((s) => s.exercise_id)).toEqual([CHIN_UP, CHIN_UP, CHIN_UP]);
    await setAttemptResult(db, after.sets[0]!.id, "good", "weighted_bodyweight", now());
    await expect(switchLiftExercise(db, pull.block.id, PULL_UP, now())).rejects.toThrow();
  });
});

describe("previousCompetitionBests", () => {
  it("is the best Good Lift per Exercise of every earlier Competition", async () => {
    const first = await startCompetition(db, { ...meet, date: "2026-02-01" }, now());
    const squat = (await loadWorkout(db, first.id))!.blocks[3]!.sets;
    await updateSet(db, squat[0]!.id, { load_kg: 140 }, now());
    await setAttemptResult(db, squat[0]!.id, "good", "external", now());
    await updateSet(db, squat[1]!.id, { load_kg: 150 }, now());
    await setAttemptResult(db, squat[1]!.id, "no", "external", now());
    await updateSet(db, squat[2]!.id, { load_kg: 135 }, now());
    await setAttemptResult(db, squat[2]!.id, "good", "external", now());
    const dip = (await loadWorkout(db, first.id))!.blocks[2]!.sets;
    await setAttemptResult(db, dip[0]!.id, "good", "weighted_bodyweight", now()); // no load typed: 0 kg
    await updateSet(db, dip[1]!.id, { load_kg: 60, uncounted: true }, now());
    await setAttemptResult(db, dip[1]!.id, "good", "weighted_bodyweight", now());
    await startWorkout(db, now()); // a training Workout has no Attempts
    const second = await startCompetition(db, meet, now());
    const bests = await previousCompetitionBests(db, second.id);
    expect(bests.get(SQUAT)).toBe(140);
    expect(bests.get(DIP)).toBe(0); // the Uncounted 60 kg never counts
    // The Competition itself never counts against its own Attempts.
    expect((await previousCompetitionBests(db, first.id)).size).toBe(0);
    // An unknown Workout compares with every Competition.
    expect((await previousCompetitionBests(db, "gone")).get(SQUAT)).toBe(140);
  });
});

