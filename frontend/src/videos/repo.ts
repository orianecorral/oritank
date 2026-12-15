/**
 * The phone side of Lift Videos (#40), the only module that writes them to Dexie. Like the
 * logging repo, each write queues its rows in the sync outbox in the same transaction and bumps
 * `updated_at`; deletes are tombstones. Attaching also keeps the picked original in
 * `videoBlobs` until the upload queue (`queue.ts`) has sent it.
 */
import type { LocalDb } from "../db/local";
import { enqueue } from "../sync/outbox";
import { logTables } from "../workouts/repo";
import type { SyncRow } from "../workouts/types";
import { dropClips } from "./cascade";
import { MAX_BYTES, MAX_PER_SET, type Part, tenth, trimError } from "./logic";
import type { Angle, LiftVideo, RepCall, VideoFile, VideoType } from "./types";

export class VideoError extends Error {
  readonly code: "tooBig" | "noParts" | "badTrim" | "full" | "noSet";

  constructor(code: VideoError["code"]) {
    super(code);
    this.code = code;
  }
}

const live = <T extends SyncRow>(row: T | undefined): row is T => row !== undefined && row.deleted_at === null;

function stamp(now: Date): SyncRow {
  const at = now.toISOString();
  return { id: crypto.randomUUID(), created_at: at, updated_at: at, deleted_at: null };
}

export type PickedVideo = {
  blob: Blob;
  contentType: VideoType;
  durationS: number | null;
  recordedAt: string | null;
};

export type ClipDraft = Part & { setId: string; angle: Angle; repCalls: RepCall[] };

/** Attach parts of one picked original to sets: one file row, one clip per part. */
export async function attachVideo(
  db: LocalDb,
  picked: PickedVideo,
  parts: ClipDraft[],
  now: Date,
): Promise<{ file: VideoFile; clips: LiftVideo[] }> {
  if (picked.blob.size < 1 || picked.blob.size > MAX_BYTES) throw new VideoError("tooBig");
  if (parts.length === 0) throw new VideoError("noParts");
  if (parts.some((p) => trimError(p, picked.durationS) !== null)) throw new VideoError("badTrim");
  return db.transaction("rw", logTables(db), async () => {
    const adding = new Map<string, number>();
    for (const p of parts) adding.set(p.setId, (adding.get(p.setId) ?? 0) + 1);
    for (const [setId, count] of adding) {
      if (!live(await db.workoutSets.get(setId))) throw new VideoError("noSet");
      if ((await liveClips(db, setId)).length + count > MAX_PER_SET) throw new VideoError("full");
    }
    const file: VideoFile = {
      ...stamp(now),
      content_type: picked.contentType,
      size_bytes: picked.blob.size,
      duration_s: picked.durationS === null ? null : tenth(picked.durationS),
      recorded_at: picked.recordedAt,
      uploaded_at: null,
    };
    const clips: LiftVideo[] = parts.map((p) => ({
      ...stamp(now),
      file_id: file.id,
      set_id: p.setId,
      trim_start_s: tenth(p.start),
      trim_end_s: tenth(p.end),
      angle: p.angle,
      rep_calls: p.repCalls,
    }));
    await db.videoFiles.add(file);
    await db.liftVideos.bulkAdd(clips);
    await db.videoBlobs.put({
      id: file.id,
      blob: picked.blob,
      queued_at: now.toISOString(),
      attempts: 0,
      next_at: null,
      last_error: null,
    });
    await enqueue(db, "videoFiles", [file], now);
    await enqueue(db, "liftVideos", clips, now);
    return { file, clips };
  });
}

export type ClipPatch = Partial<Pick<LiftVideo, "angle" | "rep_calls">>;

export async function updateClip(db: LocalDb, clipId: string, changes: ClipPatch, now: Date): Promise<LiftVideo> {
  return db.transaction("rw", logTables(db), async () => {
    const clip = await db.liftVideos.get(clipId);
    if (!live(clip)) throw new Error(`No live clip ${clipId}`);
    const row = { ...clip, ...changes, updated_at: now.toISOString() };
    await db.liftVideos.put(row);
    await enqueue(db, "liftVideos", [row], now);
    return row;
  });
}

/** Delete a clip; its file goes too once no clip uses it. */
export async function deleteClip(db: LocalDb, clipId: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const clip = await db.liftVideos.get(clipId);
    if (live(clip)) await dropClips(db, [clip], now);
  });
}

/** A set's live clips, oldest first. */
export async function liveClips(db: LocalDb, setId: string): Promise<LiftVideo[]> {
  const rows = (await db.liftVideos.where("set_id").equals(setId).toArray()).filter(live);
  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** Live clips of the given sets, by set id (sets without one are left out). */
export async function clipsBySet(db: LocalDb, setIds: string[]): Promise<Map<string, LiftVideo[]>> {
  const rows = (await db.liftVideos.where("set_id").anyOf(setIds).toArray()).filter(live);
  rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
  const out = new Map<string, LiftVideo[]>();
  for (const row of rows) out.set(row.set_id, [...(out.get(row.set_id) ?? []), row]);
  return out;
}

/** A clip with its file and, while it waits for its upload, the original on the phone. */
export type ClipSource = { clip: LiftVideo; file: VideoFile | undefined; local: Blob | null };

export async function clipSource(db: LocalDb, clipId: string): Promise<ClipSource | null> {
  const clip = await db.liftVideos.get(clipId);
  if (!live(clip)) return null;
  const [file, blob] = await Promise.all([db.videoFiles.get(clip.file_id), db.videoBlobs.get(clip.file_id)]);
  return { clip, file, local: blob?.blob ?? null };
}
