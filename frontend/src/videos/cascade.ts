/**
 * Deleting Lift Videos on the phone, with what they belong to (#40). Deleting a set, block or
 * Workout tombstones its clips; a file left with no live clip is tombstoned too, and its local
 * original (if it never uploaded) is dropped. The server does the same when the deletes reach
 * it, and deletes the stored object.
 *
 * Runs inside the caller's transaction, which must include `videoTables(db)`.
 */
import type { LocalDb } from "../db/local";
import type { RepReview } from "../reps/types";
import { enqueue } from "../sync/outbox";
import type { LiftVideo } from "./types";

export const videoTables = (db: LocalDb) => [db.videoFiles, db.liftVideos, db.videoBlobs, db.repReviews, db.repImages];

/** The clips and the rep quality of these sets. */
export async function dropVideosOfSets(db: LocalDb, setIds: string[], now: Date): Promise<void> {
  if (setIds.length === 0) return;
  const clips = (await db.liftVideos.where("set_id").anyOf(setIds).toArray()).filter((c) => c.deleted_at === null);
  await dropClips(db, clips, now);
  const reviews = (await db.repReviews.where("set_id").anyOf(setIds).toArray()).filter((r) => r.deleted_at === null);
  await dropReviews(db, reviews, now);
}

export async function dropReviews(db: LocalDb, reviews: RepReview[], now: Date): Promise<void> {
  if (reviews.length === 0) return;
  const at = now.toISOString();
  const dead = reviews.map((r) => ({ ...r, deleted_at: at, updated_at: at }));
  await db.repReviews.bulkPut(dead);
  await enqueue(db, "repReviews", dead, now);
  await db.repImages.where("review_id").anyOf(dead.map((r) => r.id)).delete();
}

export async function dropClips(db: LocalDb, clips: LiftVideo[], now: Date): Promise<void> {
  if (clips.length === 0) return;
  const at = now.toISOString();
  const dead = clips.map((c) => ({ ...c, deleted_at: at, updated_at: at }));
  await db.liftVideos.bulkPut(dead);
  await enqueue(db, "liftVideos", dead, now);
  for (const fileId of new Set(clips.map((c) => c.file_id))) {
    const left = await db.liftVideos.where("file_id").equals(fileId).filter((c) => c.deleted_at === null).count();
    if (left > 0) continue;
    const file = await db.videoFiles.get(fileId);
    if (file && file.deleted_at === null) {
      const gone = { ...file, deleted_at: at, updated_at: at };
      await db.videoFiles.put(gone);
      await enqueue(db, "videoFiles", [gone], now);
    }
    await db.videoBlobs.delete(fileId);
  }
}
