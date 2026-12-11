import { beforeEach, describe, expect, it } from "vitest";
import { LocalDb } from "../db/local";
import { STALE_MS, enqueue, isStale, outboxStatus } from "./outbox";

let db: LocalDb;
const row = (id: string) => ({ id, created_at: "", updated_at: "", deleted_at: null });
const T0 = new Date(Date.UTC(2026, 2, 2, 18));

beforeEach(async () => {
  db = new LocalDb(`outbox-${crypto.randomUUID()}`);
  await db.open();
});

describe("outbox", () => {
  it("is empty at first", async () => {
    expect(await outboxStatus(db)).toEqual({ count: 0, oldest: null });
  });

  it("counts rows, not writes, and reports the oldest queued time", async () => {
    await enqueue(db, "workoutSets", [row("a"), row("b")], new Date(T0.getTime() + 60_000));
    await enqueue(db, "workouts", [row("w")], T0);
    await enqueue(db, "workoutSets", [row("a")], new Date(T0.getTime() + 120_000));
    await enqueue(db, "workoutSets", [], new Date());
    expect(await outboxStatus(db)).toEqual({ count: 3, oldest: T0.toISOString() });
  });

  it("is stale only after 24 h with something waiting", () => {
    const oldest = T0.toISOString();
    expect(isStale({ count: 0, oldest: null }, new Date(T0.getTime() + 2 * STALE_MS))).toBe(false);
    expect(isStale({ count: 1, oldest }, new Date(T0.getTime() + STALE_MS))).toBe(false);
    expect(isStale({ count: 1, oldest }, new Date(T0.getTime() + STALE_MS + 1))).toBe(true);
  });
});
