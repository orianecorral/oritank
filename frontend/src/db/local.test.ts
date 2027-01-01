import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import { LocalDb, SCHEMA_VERSION } from "./local";

describe("local database", () => {
  it("opens a fresh database at the current schema version", async () => {
    const db = new LocalDb(`fresh-${crypto.randomUUID()}`);
    await db.open();
    expect(db.verno).toBe(SCHEMA_VERSION);
    await db.meta.put({ key: "device", value: "phone" });
    expect(await db.meta.get("device")).toEqual({ key: "device", value: "phone" });
    db.close();
  });

  it("keeps version 1 rows when upgrading to the catalog store", async () => {
    const name = `v1-${crypto.randomUUID()}`;
    const v1 = new Dexie(name);
    v1.version(1).stores({ meta: "key" });
    await v1.table("meta").put({ key: "device", value: "phone" });
    v1.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.meta.get("device")).toEqual({ key: "device", value: "phone" });
    expect(await db.catalogExercises.count()).toBe(0);
    db.close();
  });

  it("keeps the cached catalog when upgrading to the logging stores", async () => {
    const name = `v2-${crypto.randomUUID()}`;
    const v2 = new Dexie(name);
    v2.version(1).stores({ meta: "key" });
    v2.version(2).stores({ catalogExercises: "id, name, *tags" });
    await v2.table("catalogExercises").put({ id: "sq", name: "Squat", tags: [] });
    v2.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.catalogExercises.get("sq")).toMatchObject({ name: "Squat" });
    expect(await db.workouts.count()).toBe(0);
    expect(await db.workoutSets.where("exercise_id").equals("sq").count()).toBe(0);
    db.close();
  });

  it("queues every row logged before sync existed when upgrading to the outbox", async () => {
    const name = `v3-${crypto.randomUUID()}`;
    const v3 = new Dexie(name);
    v3.version(1).stores({ meta: "key" });
    v3.version(2).stores({ catalogExercises: "id, name, *tags" });
    v3.version(3).stores({
      workouts: "id, started_at",
      workoutBlocks: "id, workout_id",
      workoutSets: "id, block_id, exercise_id",
      weighIns: "id, measured_on",
    });
    await v3.table("workouts").put({ id: "w1", started_at: "2026-03-02T18:00:00.000Z" });
    await v3.table("workoutSets").bulkPut([{ id: "s1" }, { id: "s2" }]);
    await v3.table("weighIns").put({ id: "b1" });
    v3.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.workouts.get("w1")).toMatchObject({ started_at: "2026-03-02T18:00:00.000Z" });
    const keys = (await db.outbox.toArray()).map((e) => [e.store, e.id, e.key]);
    expect(keys.sort()).toEqual([
      ["weighIns", "b1", "weighIns/b1"],
      ["workoutSets", "s1", "workoutSets/s1"],
      ["workoutSets", "s2", "workoutSets/s2"],
      ["workouts", "w1", "workouts/w1"],
    ]);
    db.close();
  });

  it("upgrades a database created by an older app version", async () => {
    const name = `old-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(0.1).stores({ legacy: "id" });
    await old.open();
    old.close();
    const db = new LocalDb(name);
    await db.open();
    expect(db.verno).toBe(SCHEMA_VERSION);
    db.close();
  });
});

describe("version 5", () => {
  it("keeps logged Workouts, which now follow no Session", async () => {
    const name = `v3-${crypto.randomUUID()}`;
    const v3 = new Dexie(name);
    v3.version(1).stores({ meta: "key" });
    v3.version(2).stores({ catalogExercises: "id, name, *tags" });
    v3.version(3).stores({
      workouts: "id, started_at",
      workoutBlocks: "id, workout_id",
      workoutSets: "id, block_id, exercise_id",
      weighIns: "id, measured_on",
    });
    await v3.table("workouts").put({ id: "w1", started_at: "2026-03-02T18:00:00.000Z" });
    await v3.table("workoutBlocks").put({ id: "b1", workout_id: "w1" });
    v3.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.workouts.get("w1")).toMatchObject({ session_id: null });
    expect(await db.workoutBlocks.get("b1")).toMatchObject({ prescription_id: null });
    expect(await db.workouts.where("session_id").equals("s1").count()).toBe(0);
    expect(await db.programs.count()).toBe(0);
    db.close();
  });
});

describe("version 6", () => {
  it("keeps logged blocks and sets: lone blocks, plain sets, nothing missed", async () => {
    const name = `v5-${crypto.randomUUID()}`;
    const v3 = new Dexie(name);
    v3.version(1).stores({ meta: "key" });
    v3.version(2).stores({ catalogExercises: "id, name, *tags" });
    v3.version(3).stores({
      workouts: "id, started_at",
      workoutBlocks: "id, workout_id",
      workoutSets: "id, block_id, exercise_id",
      weighIns: "id, measured_on",
    });
    await v3.table("workoutBlocks").put({ id: "b1", workout_id: "w1" });
    await v3.table("workoutSets").put({ id: "s1", block_id: "b1", exercise_id: "sq" });
    v3.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.workoutBlocks.get("b1")).toMatchObject({ group_id: null, emom_minutes: null });
    expect(await db.workoutSets.get("s1")).toMatchObject({ drop_step: 0, missed: false });
    expect(await db.workoutBlocks.where("group_id").equals("g1").count()).toBe(0);
    db.close();
  });
});

describe("version 7", () => {
  it("keeps everything logged and adds the Lift Video stores", async () => {
    const name = `v6-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(1).stores({ meta: "key" });
    old.version(3).stores({ workouts: "id, started_at", workoutSets: "id, block_id, exercise_id" });
    await old.table("workoutSets").put({ id: "s1", block_id: "b1", exercise_id: "sq" });
    old.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.workoutSets.get("s1")).toMatchObject({ exercise_id: "sq" });
    expect(await db.liftVideos.where("set_id").equals("s1").count()).toBe(0);
    expect(await db.liftVideos.where("file_id").equals("f1").count()).toBe(0);
    expect(await db.videoFiles.count()).toBe(0);
    expect(await db.videoBlobs.orderBy("queued_at").count()).toBe(0);
    db.close();
  });
});

describe("version 8", () => {
  it("keeps logged Workouts as training Workouts and sets as non-Attempts", async () => {
    const name = `v7-${crypto.randomUUID()}`;
    const v3 = new Dexie(name);
    v3.version(1).stores({ meta: "key" });
    v3.version(2).stores({ catalogExercises: "id, name, *tags" });
    v3.version(3).stores({
      workouts: "id, started_at",
      workoutBlocks: "id, workout_id",
      workoutSets: "id, block_id, exercise_id",
      weighIns: "id, measured_on",
    });
    await v3.table("workouts").put({ id: "w1", started_at: "2026-03-02T18:00:00.000Z" });
    await v3.table("workoutSets").put({ id: "s1", block_id: "b1", exercise_id: "sq" });
    v3.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.workouts.get("w1")).toMatchObject({
      ruleset: null,
      competition_name: null,
      competition_date: null,
      weigh_in_kg: null,
      program_id: null,
    });
    expect(await db.workoutSets.get("s1")).toMatchObject({ attempt_result: null });
    expect(await db.workouts.where("program_id").equals("p1").count()).toBe(0);
    db.close();
  });
});

describe("version 9", () => {
  it("keeps everything logged, with no notes yet", async () => {
    const name = `v8-${crypto.randomUUID()}`;
    const v3 = new Dexie(name);
    v3.version(1).stores({ meta: "key" });
    v3.version(3).stores({
      workouts: "id, started_at",
      workoutBlocks: "id, workout_id",
      workoutSets: "id, block_id, exercise_id",
    });
    await v3.table("workoutBlocks").put({ id: "b1", workout_id: "w1", exercise_id: "sq" });
    await v3.table("workoutSets").put({ id: "s1", block_id: "b1", exercise_id: "sq", reps: 5 });
    v3.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.workoutBlocks.get("b1")).toMatchObject({ exercise_id: "sq", note: null, tags: [] });
    expect(await db.workoutSets.get("s1")).toMatchObject({ reps: 5, note: null });
    expect(await db.workoutBlocks.where("note").above("").count()).toBe(0);
    expect(await db.exerciseNotes.count()).toBe(0);
    db.close();
  });

  it("pulls everything again once the calendar has its store, and leaves Sessions as they were", async () => {
    const name = `calendar-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(9).stores({ meta: "key", programSessions: "id, week_id" });
    await old.table("meta").put({ key: "syncCursor", value: "past" });
    await old.table("programSessions").put({ id: "s1", week_id: "w1" });
    old.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.meta.get("syncCursor")).toBeUndefined();
    // No `planned_on: null` made up: sent to the server, it would erase another device's day.
    expect(await db.programSessions.get("s1")).toEqual({ id: "s1", week_id: "w1" });
    expect(await db.dayEntries.count()).toBe(0);
    db.close();
  });

  it("makes room for the watch's data, keeps the rest and pulls from the start again", async () => {
    const name = `health-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(10).stores({ meta: "key", workouts: "id, started_at, session_id, program_id" });
    await old.table("meta").put({ key: "syncCursor", value: "past" });
    await old.table("workouts").put({ id: "w1", started_at: "2026-03-02T18:00:00Z" });
    old.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.meta.get("syncCursor")).toBeUndefined();
    expect(await db.workouts.get("w1")).toEqual({ id: "w1", started_at: "2026-03-02T18:00:00Z" });
    expect(await db.healthDays.count()).toBe(0);
    expect(await db.workoutHearts.count()).toBe(0);
    expect(SCHEMA_VERSION).toBe(13);
    db.close();
  });

  it("makes room for the periods, keeps the rest and pulls from the start again", async () => {
    const name = `periods-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(11).stores({ meta: "key", outbox: "key, store, queued_at", healthDays: "id, day" });
    await old.table("meta").put({ key: "syncCursor", value: "past" });
    await old.table("healthDays").put({ id: "d1", day: "2026-03-02" });
    await old.table("outbox").put({ key: "workouts/w1", store: "workouts", id: "w1", queued_at: "" });
    old.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.meta.get("syncCursor")).toBeUndefined();
    expect(await db.healthDays.count()).toBe(1);
    expect(await db.outbox.count()).toBe(1);
    expect(await db.periods.count()).toBe(0);
    db.close();
  });

  it("makes room for the rep quality, keeps the rest and pulls from the start again", async () => {
    const name = `reps-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(12).stores({ meta: "key", periods: "id" });
    await old.table("meta").put({ key: "syncCursor", value: "past" });
    await old.table("periods").put({ id: "p1" });
    old.close();
    const db = new LocalDb(name);
    await db.open();
    expect(await db.meta.get("syncCursor")).toBeUndefined();
    expect(await db.periods.count()).toBe(1);
    expect(await db.repReviews.count()).toBe(0);
    expect(await db.repImages.count()).toBe(0);
    db.close();
  });
});
