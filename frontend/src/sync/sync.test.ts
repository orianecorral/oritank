import "../test/nodeBlobs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalDb } from "../db/local";
import { fakeSync } from "../test/fakeSync";
import {
  addBlock,
  addWeighIn,
  deleteSet,
  deleteWorkout,
  liveSets,
  loadWorkout,
  startWorkout,
  tickSet,
  updateSet,
} from "../workouts/repo";
import { attachVideo } from "../videos/repo";
import { outboxStatus } from "./outbox";
import { CURSOR_META_KEY, applyPage, pull } from "./pull";
import { push } from "./push";
import { LAST_SYNC_META_KEY, onSynced, requestSync, syncNow } from "./sync";

let clock: number;
const now = () => new Date((clock += 60_000));
const openDb = async () => {
  const db = new LocalDb(`sync-${crypto.randomUUID()}`);
  await db.open();
  return db;
};
let phone: LocalDb;

beforeEach(async () => {
  clock = Date.UTC(2026, 2, 2, 18);
  phone = await openDb();
});
afterEach(() => vi.restoreAllMocks());

/** A Workout with one squat block of `sets` sets. */
async function logged(db: LocalDb, sets = 2) {
  const workout = await startWorkout(db, now());
  const block = await addBlock(db, workout.id, "sq", now(), { sets });
  return { workout, block, sets: await liveSets(db, block.id) };
}

describe("push", () => {
  it("sends parents first and empties the outbox", async () => {
    const { workout, block, sets } = await logged(phone);
    const weigh = await addWeighIn(phone, 80, "2026-03-02", now());
    expect(await push(phone)).toEqual({ sent: 5, dropped: 0 });
    const [w, b, s1, s2, last] = fakeSync.requests;
    expect([w, b, last]).toEqual([`PUT /workouts/${workout.id}`, `PUT /workout-blocks/${block.id}`, `PUT /weigh-ins/${weigh.id}`]);
    expect([s1, s2].sort()).toEqual(sets.map((s) => `PUT /workout-sets/${s.id}`).sort());
    expect(await outboxStatus(phone)).toEqual({ count: 0, oldest: null });
    expect(fakeSync.get("workout_sets", sets[0]!.id)).toMatchObject({ block_id: block.id, deleted_at: null });
  });

  it("sends the row as it is now, one request for many edits", async () => {
    const { sets } = await logged(phone, 1);
    await updateSet(phone, sets[0]!.id, { reps: 5 }, now());
    await updateSet(phone, sets[0]!.id, { reps: 6, load_kg: 100 }, now());
    await push(phone);
    expect(fakeSync.requests.filter((r) => r.includes(sets[0]!.id))).toHaveLength(1);
    expect(fakeSync.get("workout_sets", sets[0]!.id)).toMatchObject({ reps: 6, load_kg: 100 });
  });

  it("sends a tombstone as a DELETE", async () => {
    const { sets } = await logged(phone, 1);
    await push(phone);
    await deleteSet(phone, sets[0]!.id, now());
    fakeSync.requests = [];
    await push(phone);
    expect(fakeSync.requests).toEqual([`DELETE /workout-sets/${sets[0]!.id}`]);
    expect(fakeSync.get("workout_sets", sets[0]!.id)?.deleted_at).not.toBeNull();
  });

  it("drops a row created and deleted offline, which the server never saw", async () => {
    const { workout } = await logged(phone, 1);
    await deleteWorkout(phone, workout.id, now());
    expect(await push(phone)).toEqual({ sent: 0, dropped: 3 });
    expect((await outboxStatus(phone)).count).toBe(0);
  });

  it("drops an entry whose row is gone", async () => {
    await phone.outbox.put({ key: "workouts/x", store: "workouts", id: "x", queued_at: new Date().toISOString() });
    expect(await push(phone)).toEqual({ sent: 0, dropped: 1 });
  });

  it("takes the server's copy back: a merged Exercise comes back as the kept one", async () => {
    fakeSync.merges = { sq: "kept" };
    const { block, sets } = await logged(phone, 1);
    await push(phone);
    expect((await phone.workoutBlocks.get(block.id))?.exercise_id).toBe("kept");
    const set = await phone.workoutSets.get(sets[0]!.id);
    expect(set?.exercise_id).toBe("kept");
    expect(set?.updated_at).toMatch(/\.\d{3}Z$/); // the phone's spelling, whatever the server's
  });

  it("keeps an entry whose row changed while its request was in flight", async () => {
    const { sets } = await logged(phone, 1);
    await push(phone);
    await updateSet(phone, sets[0]!.id, { reps: 3 }, now());
    fakeSync.holding = true;
    const sending = push(phone);
    await vi.waitFor(() => expect(fakeSync.held).toHaveLength(1));
    await updateSet(phone, sets[0]!.id, { reps: 4 }, now());
    fakeSync.release();
    await sending;
    expect((await phone.workoutSets.get(sets[0]!.id))?.reps).toBe(4);
    expect((await outboxStatus(phone)).count).toBe(1);
    await push(phone);
    expect(fakeSync.get("workout_sets", sets[0]!.id)?.reps).toBe(4);
  });

  it("drops what the server refuses and keeps the rest of the run going", async () => {
    const { workout, block } = await logged(phone, 1);
    await push(phone);
    fakeSync.write("workouts", { ...fakeSync.get("workouts", workout.id)!, deleted_at: "2026-03-02T19:00:00Z" });
    await updateSet(phone, (await liveSets(phone, block.id))[0]!.id, { reps: 1 }, now());
    const weigh = await addWeighIn(phone, 80, "2026-03-02", now());
    // The set's block still lives on the server, so the set goes through; then the Weigh-in.
    expect(await push(phone)).toEqual({ sent: 2, dropped: 0 });
    await updateSet(phone, (await liveSets(phone, block.id))[0]!.id, { reps: 2 }, now());
    fakeSync.write("workout_blocks", { ...fakeSync.get("workout_blocks", block.id)!, deleted_at: "2026-03-02T19:00:00Z" });
    expect(await push(phone)).toEqual({ sent: 0, dropped: 1 });
    expect(fakeSync.get("weigh_ins", weigh.id)).toBeDefined();
  });

  it.each([500, 401, 429])("stops on %i and keeps every entry", async (status) => {
    await logged(phone, 1);
    fakeSync.failWith = status;
    await expect(push(phone)).rejects.toMatchObject({ status });
    expect((await outboxStatus(phone)).count).toBe(3);
    expect(fakeSync.requests).toHaveLength(1);
  });

  it("stops when the network is down and keeps every entry", async () => {
    await logged(phone, 1);
    fakeSync.networkDown = true;
    await expect(push(phone)).rejects.toThrow();
    expect((await outboxStatus(phone)).count).toBe(3);
  });
});

describe("Lift Videos (#40)", () => {
  it("push a file before its clip, after the set, and pull them on another phone", async () => {
    const { sets } = await logged(phone, 1);
    const { file, clips } = await attachVideo(
      phone,
      { blob: new Blob([new Uint8Array(4)]), contentType: "video/mp4", durationS: 30, recordedAt: null },
      [{ setId: sets[0]!.id, start: 1, end: 20, angle: "back", repCalls: [] }],
      now(),
    );
    await push(phone);
    const order = fakeSync.requests.map((r) => r.split("/")[1]);
    expect(order.slice(-2)).toEqual(["video-files", "lift-videos"]);
    expect(fakeSync.get("lift_videos", clips[0]!.id)).toMatchObject({ file_id: file.id, angle: "back" });
    const desk = await openDb();
    await pull(desk);
    expect(await desk.liftVideos.get(clips[0]!.id)).toMatchObject({ trim_start_s: 1, trim_end_s: 20 });
    expect(await desk.videoFiles.get(file.id)).toMatchObject({ size_bytes: 4 });
    expect(await desk.videoBlobs.count()).toBe(0); // the bytes never go through sync
  });

  it("a set deleted on the server takes its clip on the phone", async () => {
    const { sets } = await logged(phone, 1);
    const { clips } = await attachVideo(
      phone,
      { blob: new Blob([new Uint8Array(4)]), contentType: "video/webm", durationS: null, recordedAt: null },
      [{ setId: sets[0]!.id, start: 0, end: 10, angle: "side", repCalls: [] }],
      now(),
    );
    await syncNow(phone);
    const desk = await openDb();
    await pull(desk);
    await deleteSet(desk, sets[0]!.id, now());
    await push(desk);
    await pull(phone);
    expect((await phone.liftVideos.get(clips[0]!.id))?.deleted_at).not.toBeNull();
  });
});

describe("pull", () => {
  const remoteWorkout = (id: string, updated: string, extra: Record<string, unknown> = {}) => ({
    id,
    created_at: "2026-03-01T10:00:00Z",
    updated_at: updated,
    deleted_at: null,
    started_at: "2026-03-01T10:00:00Z",
    finished_at: null,
    note: null,
    ...extra,
  });

  it("brings the desktop's rows and stores the cursor", async () => {
    fakeSync.write("workouts", remoteWorkout("desk", "2026-03-01T10:00:00Z", { note: "from desktop" }));
    expect(await pull(phone)).toBe(1);
    expect(await phone.workouts.get("desk")).toMatchObject({
      note: "from desktop",
      started_at: "2026-03-01T10:00:00.000Z",
    });
    expect((await phone.meta.get(CURSOR_META_KEY))?.value).toBe("s.1");
    expect(await pull(phone)).toBe(0);
    expect(await outboxStatus(phone)).toEqual({ count: 0, oldest: null });
  });

  it("walks every page", async () => {
    fakeSync.pageSize = 2;
    for (const id of ["a", "b", "c", "d", "e"]) fakeSync.write("workouts", remoteWorkout(id, "2026-03-01T10:00:00Z"));
    expect(await pull(phone)).toBe(5);
    expect(await phone.workouts.count()).toBe(5);
    expect(fakeSync.requests).toHaveLength(3);
  });

  it("keeps a waiting local edit that is newer, and takes an older one's server copy", async () => {
    const { workout } = await logged(phone, 1);
    const local = (await phone.workouts.get(workout.id))!;
    const page = (updated_at: string) => ({
      changes: { workouts: [{ ...local, updated_at, note: "server" }] },
      cursor: "s.9",
      more: false,
    });
    await applyPage(phone, page("2026-03-02T17:00:00Z"));
    expect((await phone.workouts.get(workout.id))?.note).toBeNull();
    expect(await phone.outbox.get(`workouts/${workout.id}`)).toBeDefined();
    await applyPage(phone, page("2026-03-02T23:00:00Z"));
    expect((await phone.workouts.get(workout.id))?.note).toBe("server");
    expect(await phone.outbox.get(`workouts/${workout.id}`)).toBeUndefined();
  });

  it("a server tombstone always wins; a waiting local tombstone beats a server edit", async () => {
    const { workout, sets } = await logged(phone, 1);
    await updateSet(phone, sets[0]!.id, { reps: 9 }, now());
    const set = (await phone.workoutSets.get(sets[0]!.id))!;
    await applyPage(phone, {
      changes: { workout_sets: [{ ...set, updated_at: "2026-03-01T00:00:00Z", deleted_at: "2026-03-01T00:00:00Z" }] },
      cursor: "s.1",
      more: false,
    });
    expect((await phone.workoutSets.get(set.id))?.deleted_at).not.toBeNull();
    expect(await phone.outbox.get(`workoutSets/${set.id}`)).toBeUndefined();

    await deleteWorkout(phone, workout.id, now());
    const dead = (await phone.workouts.get(workout.id))!;
    await applyPage(phone, {
      changes: { workouts: [{ ...dead, deleted_at: null, updated_at: "2027-01-01T00:00:00Z", note: "edit" }] },
      cursor: "s.2",
      more: false,
    });
    expect((await phone.workouts.get(workout.id))?.deleted_at).not.toBeNull();
  });
});

describe("syncNow", () => {
  it("pushes, pulls, records the time and tells listeners", async () => {
    const heard: string[] = [];
    const stop = onSynced((outcome) => heard.push(outcome));
    await logged(phone, 1);
    fakeSync.write("weigh_ins", {
      id: "w",
      created_at: "2026-03-01T08:00:00Z",
      updated_at: "2026-03-01T08:00:00Z",
      deleted_at: null,
      measured_on: "2026-03-01",
      bodyweight_kg: 80,
    });
    expect(await syncNow(phone)).toBe("done");
    stop();
    expect(heard).toEqual(["done"]);
    expect(await phone.weighIns.get("w")).toBeDefined();
    expect((await outboxStatus(phone)).count).toBe(0);
    expect((await phone.meta.get(LAST_SYNC_META_KEY))?.value).toEqual(expect.any(String));
  });

  it("does nothing offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await logged(phone, 1);
    expect(await syncNow(phone)).toBe("offline");
    expect(fakeSync.requests).toEqual([]);
  });

  it("reports a failed run and a signed-out one", async () => {
    await logged(phone, 1);
    fakeSync.networkDown = true;
    expect(await syncNow(phone)).toBe("failed");
    fakeSync.networkDown = false;
    fakeSync.failWith = 401;
    expect(await syncNow(phone)).toBe("signed-out");
  });

  it("never overlaps runs: calls during a run make one more run", async () => {
    await logged(phone, 1);
    fakeSync.holding = true;
    const first = syncNow(phone);
    await vi.waitFor(() => expect(fakeSync.held).toHaveLength(1));
    const second = syncNow(phone);
    const third = syncNow(phone);
    expect(third).toBe(second);
    fakeSync.holding = false;
    fakeSync.release();
    expect(await Promise.all([first, second, third])).toEqual(["done", "done", "done"]);
    const pulls = fakeSync.requests.filter((r) => r === "GET /sync/changes");
    expect(pulls).toHaveLength(2);
  });

  it("requestSync never makes the caller wait", async () => {
    await logged(phone, 1);
    fakeSync.holding = true;
    expect(requestSync(phone)).toBeUndefined();
    await vi.waitFor(() => expect(fakeSync.held).toHaveLength(1));
    fakeSync.holding = false;
    fakeSync.release();
    await syncNow(phone);
  });
});

describe("two phones (convergence)", () => {
  it("offline edits on both converge on the latest edit per set", async () => {
    const desk = await openDb();
    const { block, sets } = await logged(phone, 2);
    await syncNow(phone);
    await syncNow(desk);
    expect((await loadWorkout(desk, block.workout_id))?.blocks[0]?.sets).toHaveLength(2);

    // Both go offline and edit: the phone set 0 then set 1, the desk set 1 later.
    await updateSet(phone, sets[0]!.id, { reps: 5 }, now());
    await updateSet(phone, sets[1]!.id, { reps: 3 }, now());
    await updateSet(desk, sets[1]!.id, { reps: 8 }, now());
    await tickSet(desk, sets[0]!.id, "external", now()); // a later edit of set 0 on the desk

    await syncNow(phone);
    await syncNow(desk);
    await syncNow(phone);

    for (const db of [phone, desk]) {
      const [a, b] = await liveSets(db, block.id);
      expect([a?.reps, a?.done_at !== null, b?.reps]).toEqual([null, true, 8]);
      expect((await outboxStatus(db)).count).toBe(0);
    }
    expect(await phone.workoutSets.toArray()).toEqual(await desk.workoutSets.toArray());
  });

  it("a delete beats a concurrent, later edit", async () => {
    const desk = await openDb();
    const { workout, sets } = await logged(phone, 1);
    await syncNow(phone);
    await syncNow(desk);

    await deleteWorkout(phone, workout.id, now());
    await updateSet(desk, sets[0]!.id, { reps: 12 }, now()); // later than the delete

    await syncNow(desk);
    await syncNow(phone);
    await syncNow(desk);

    for (const db of [phone, desk]) {
      expect(await loadWorkout(db, workout.id)).toBeNull();
      expect((await db.workoutSets.get(sets[0]!.id))?.deleted_at).not.toBeNull();
      expect((await outboxStatus(db)).count).toBe(0);
    }
    expect(fakeSync.get("workout_sets", sets[0]!.id)?.deleted_at).not.toBeNull();
  });
});

describe("two phones, the other order", () => {
  it("an edit pushed after the delete reached the server loses, and the pull brings the tombstone", async () => {
    const desk = await openDb();
    const { workout, sets } = await logged(phone, 1);
    await syncNow(phone);
    await syncNow(desk);

    await updateSet(desk, sets[0]!.id, { reps: 12 }, now());
    await deleteWorkout(phone, workout.id, now()); // later, but either order must end deleted
    await syncNow(phone);
    await syncNow(desk); // the PUT is a 404: dropped, and the pull brings the tombstone

    expect(await loadWorkout(desk, workout.id)).toBeNull();
    expect((await desk.workoutSets.get(sets[0]!.id))?.deleted_at).not.toBeNull();
    expect((await outboxStatus(desk)).count).toBe(0);
  });

  it("an older edit pushed later is ignored, and its phone takes the newer one", async () => {
    const desk = await openDb();
    const { sets } = await logged(phone, 1);
    await syncNow(phone);
    await syncNow(desk);

    await updateSet(phone, sets[0]!.id, { reps: 4 }, now()); // older
    await updateSet(desk, sets[0]!.id, { reps: 7 }, now()); // newer
    await syncNow(desk);
    await syncNow(phone);

    expect((await phone.workoutSets.get(sets[0]!.id))?.reps).toBe(7);
    expect(fakeSync.get("workout_sets", sets[0]!.id)?.reps).toBe(7);
  });

  it("deleting on both phones is fine: the second DELETE is a no-op", async () => {
    const desk = await openDb();
    const { workout } = await logged(phone, 1);
    await syncNow(phone);
    await syncNow(desk);
    await deleteWorkout(phone, workout.id, now());
    await deleteWorkout(desk, workout.id, now());
    expect(await syncNow(phone)).toBe("done");
    expect(await syncNow(desk)).toBe("done");
    expect((await outboxStatus(desk)).count).toBe(0);
    expect(fakeSync.get("workouts", workout.id)?.deleted_at).not.toBeNull();
  });
});

describe("syncIdle", () => {
  it("waits for the run and the one queued after it", async () => {
    const { syncIdle } = await import("./sync");
    await logged(phone, 1);
    fakeSync.holding = true;
    void syncNow(phone);
    await vi.waitFor(() => expect(fakeSync.held).toHaveLength(1));
    void syncNow(phone);
    let idle = false;
    const waiting = syncIdle(phone).then(() => (idle = true));
    await Promise.resolve();
    expect(idle).toBe(false);
    fakeSync.holding = false;
    fakeSync.release();
    await waiting;
    expect(fakeSync.requests.filter((r) => r === "GET /sync/changes")).toHaveLength(2);
    await syncIdle(phone); // idle already
  });
});
