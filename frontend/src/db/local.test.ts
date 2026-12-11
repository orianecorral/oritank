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
