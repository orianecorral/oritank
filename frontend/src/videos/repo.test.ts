import "../test/nodeBlobs";
import { beforeEach, describe, expect, it } from "vitest";
import { LocalDb } from "../db/local";
import { addBlock, deleteBlock, deleteSet, deleteWorkout, liveSets, setPerSide, startWorkout } from "../workouts/repo";
import { MAX_BYTES } from "./logic";
import { type ClipDraft, VideoError, attachVideo, clipSource, clipsBySet, deleteClip, liveClips, updateClip } from "./repo";

let clock: number;
const now = () => new Date((clock += 60_000));
let db: LocalDb;

beforeEach(async () => {
  clock = Date.UTC(2026, 2, 2, 18);
  db = new LocalDb(`videos-${crypto.randomUUID()}`);
  await db.open();
});

async function logged(sets = 2, perSide = false) {
  const workout = await startWorkout(db, now());
  const block = await addBlock(db, workout.id, "sq", now(), { sets, perSide });
  return { workout, block, sets: await liveSets(db, block.id) };
}

const picked = (bytes = 16, durationS: number | null = 90) => ({
  blob: new Blob([new Uint8Array(bytes)], { type: "video/mp4" }),
  contentType: "video/mp4" as const,
  durationS,
  recordedAt: "2026-03-02T18:03:00.000Z",
});

const part = (setId: string, start = 0, end = 20): ClipDraft => ({ setId, start, end, angle: "side", repCalls: [] });

const outbox = async () => (await db.outbox.toArray()).map((e) => e.key).filter((k) => k.startsWith("video") || k.startsWith("lift"));

describe("attachVideo", () => {
  it("stores one file, one clip per part, the original, and queues the rows", async () => {
    const { sets } = await logged();
    const { file, clips } = await attachVideo(db, picked(16, 90.04), [part(sets[0]!.id, 0, 45.04), part(sets[1]!.id, 45, 90)], now());
    expect(file).toMatchObject({ content_type: "video/mp4", size_bytes: 16, duration_s: 90, uploaded_at: null });
    expect(clips.map((c) => [c.set_id, c.trim_start_s, c.trim_end_s, c.file_id])).toEqual([
      [sets[0]!.id, 0, 45, file.id],
      [sets[1]!.id, 45, 90, file.id],
    ]);
    expect((await db.videoBlobs.get(file.id))?.blob.size).toBe(16);
    expect((await outbox()).sort()).toEqual(
      [`videoFiles/${file.id}`, ...clips.map((c) => `liftVideos/${c.id}`)].sort(),
    );
    expect((await clipsBySet(db, sets.map((s) => s.id))).get(sets[1]!.id)?.map((c) => c.id)).toEqual([clips[1]!.id]);
  });

  it("keeps an unknown duration", async () => {
    const { sets } = await logged(1);
    const { file } = await attachVideo(db, picked(4, null), [part(sets[0]!.id, 100, 130)], now());
    expect(file.duration_s).toBeNull();
  });

  it("refuses an empty or too big file, no part, or a bad trim", async () => {
    const { sets } = await logged(1);
    const id = sets[0]!.id;
    const huge = { ...picked(), blob: { size: MAX_BYTES + 1 } as Blob };
    await expect(attachVideo(db, picked(0), [part(id)], now())).rejects.toMatchObject({ code: "tooBig" });
    await expect(attachVideo(db, huge, [part(id)], now())).rejects.toMatchObject({ code: "tooBig" });
    await expect(attachVideo(db, picked(), [], now())).rejects.toMatchObject({ code: "noParts" });
    await expect(attachVideo(db, picked(), [part(id, 0, 61)], now())).rejects.toMatchObject({ code: "badTrim" });
    expect(await db.videoFiles.count()).toBe(0);
  });

  it("allows two videos per set, never three", async () => {
    const { sets } = await logged(1);
    const id = sets[0]!.id;
    await attachVideo(db, picked(), [part(id)], now());
    await expect(attachVideo(db, picked(), [part(id), part(id, 20, 40)], now())).rejects.toBeInstanceOf(VideoError);
    await attachVideo(db, picked(), [part(id)], now());
    await expect(attachVideo(db, picked(), [part(id)], now())).rejects.toMatchObject({ code: "full" });
    expect(await liveClips(db, id)).toHaveLength(2);
    expect(await db.videoFiles.count()).toBe(2); // the refused attaches left nothing behind
  });

  it("needs a live set", async () => {
    const { sets } = await logged(1);
    await deleteSet(db, sets[0]!.id, now());
    await expect(attachVideo(db, picked(), [part(sets[0]!.id)], now())).rejects.toMatchObject({ code: "noSet" });
    await expect(attachVideo(db, picked(), [part("nope")], now())).rejects.toMatchObject({ code: "noSet" });
  });
});

describe("editing and deleting", () => {
  it("edits the angle and rep calls and queues the clip", async () => {
    const { sets } = await logged(1);
    const { clips } = await attachVideo(db, picked(), [part(sets[0]!.id)], now());
    await db.outbox.clear();
    const row = await updateClip(db, clips[0]!.id, { angle: "front", rep_calls: [{ rep: 1, call: "no_rep", rule: "depth" }] }, now());
    expect(row).toMatchObject({ angle: "front", rep_calls: [{ rep: 1, call: "no_rep", rule: "depth" }] });
    expect(row.updated_at > clips[0]!.updated_at).toBe(true);
    expect(await outbox()).toEqual([`liftVideos/${row.id}`]);
    await expect(updateClip(db, "nope", { angle: "back" }, now())).rejects.toThrow();
  });

  it("deletes the file with its last clip, and drops the original", async () => {
    const { sets } = await logged(2);
    const { file, clips } = await attachVideo(db, picked(), [part(sets[0]!.id), part(sets[1]!.id, 20, 40)], now());
    await deleteClip(db, clips[0]!.id, now());
    expect((await db.videoFiles.get(file.id))?.deleted_at).toBeNull();
    expect(await db.videoBlobs.get(file.id)).toBeDefined();
    await deleteClip(db, clips[1]!.id, now());
    await deleteClip(db, clips[1]!.id, now()); // already gone: nothing happens
    expect((await db.videoFiles.get(file.id))?.deleted_at).not.toBeNull();
    expect(await db.videoBlobs.get(file.id)).toBeUndefined();
    expect(await clipSource(db, clips[1]!.id)).toBeNull();
    expect((await outbox()).sort()).toEqual([`videoFiles/${file.id}`, ...clips.map((c) => `liftVideos/${c.id}`)].sort());
  });

  it("deleting the last clip of a file already gone touches nothing else", async () => {
    const { sets } = await logged(1);
    const { file, clips } = await attachVideo(db, picked(), [part(sets[0]!.id)], now());
    await db.videoFiles.delete(file.id); // e.g. never pulled on this phone
    await deleteClip(db, clips[0]!.id, now());
    expect(await db.videoFiles.get(file.id)).toBeUndefined();
    expect(await db.videoBlobs.get(file.id)).toBeUndefined();
  });

  it("reads a clip with its file and the original waiting on the phone", async () => {
    const { sets } = await logged(1);
    const { file, clips } = await attachVideo(db, picked(8), [part(sets[0]!.id)], now());
    expect(await clipSource(db, clips[0]!.id)).toMatchObject({ clip: { id: clips[0]!.id }, file: { id: file.id } });
    expect((await clipSource(db, clips[0]!.id))?.local?.size).toBe(8);
    await db.videoBlobs.clear();
    expect((await clipSource(db, clips[0]!.id))?.local).toBeNull();
  });
});

describe("deleting what a clip belongs to", () => {
  it("a deleted set takes its videos", async () => {
    const { sets } = await logged(2);
    const { file, clips } = await attachVideo(db, picked(), [part(sets[0]!.id)], now());
    await deleteSet(db, sets[1]!.id, now());
    expect((await db.liftVideos.get(clips[0]!.id))?.deleted_at).toBeNull();
    await deleteSet(db, sets[0]!.id, now());
    expect((await db.liftVideos.get(clips[0]!.id))?.deleted_at).not.toBeNull();
    expect((await db.videoFiles.get(file.id))?.deleted_at).not.toBeNull();
  });

  it("a file shared with another set stays", async () => {
    const { sets } = await logged(2);
    const { file } = await attachVideo(db, picked(), [part(sets[0]!.id), part(sets[1]!.id, 20, 40)], now());
    await deleteSet(db, sets[0]!.id, now());
    expect((await db.videoFiles.get(file.id))?.deleted_at).toBeNull();
    expect(await liveClips(db, sets[1]!.id)).toHaveLength(1);
  });

  it("a deleted block or Workout takes its videos", async () => {
    const a = await logged(1);
    const b = await logged(1);
    const clipA = (await attachVideo(db, picked(), [part(a.sets[0]!.id)], now())).clips[0]!;
    const clipB = (await attachVideo(db, picked(), [part(b.sets[0]!.id)], now())).clips[0]!;
    await deleteBlock(db, a.block.id, now());
    await deleteWorkout(db, b.workout.id, now());
    expect((await db.liftVideos.get(clipA.id))?.deleted_at).not.toBeNull();
    expect((await db.liftVideos.get(clipB.id))?.deleted_at).not.toBeNull();
    expect(await db.videoBlobs.count()).toBe(0);
  });

  it("a right side removed by switching back to bilateral takes its videos", async () => {
    const { block, sets } = await logged(1, true);
    const right = sets.find((s) => s.side === "right")!;
    const { clips } = await attachVideo(db, picked(), [part(right.id)], now());
    await setPerSide(db, block.id, false, now());
    expect((await db.liftVideos.get(clips[0]!.id))?.deleted_at).not.toBeNull();
  });
});
