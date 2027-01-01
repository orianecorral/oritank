/** The phone side of rep quality. The only module that writes `repReviews` and `repImages`, with videos/cascade. */
import type { LocalDb } from "../db/local";
import { dropReviews } from "../videos/cascade";
import { add, live, patch, stamp } from "../workouts/repo";
import type { WorkoutSet } from "../workouts/types";
import type { FilmResult } from "./film";
import type { Movement, RepImage, RepReview } from "./types";

const tables = (db: LocalDb) => [db.repReviews, db.repImages, db.outbox];

/** Videos opened since the app started, by set id, to replay a rep. Never stored. */
const films = new Map<string, Blob>();
export const keepFilm = (setId: string, film: Blob) => void films.set(setId, film);
export const filmOf = (setId: string) => films.get(setId) ?? null;
export const forgetFilms = () => films.clear();

const newestFirst = (a: RepReview, b: RepReview) => b.created_at.localeCompare(a.created_at);

/** What is known of a set's reps: one review a set, the newest when two devices made one each. */
export async function reviewOf(db: LocalDb, setId: string): Promise<RepReview | null> {
  return (await db.repReviews.where("set_id").equals(setId).toArray()).filter(live).sort(newestFirst)[0] ?? null;
}

export async function reviewsOf(db: LocalDb, setIds: readonly string[]): Promise<Map<string, RepReview>> {
  const rows = (await db.repReviews.where("set_id").anyOf([...setIds]).toArray()).filter(live);
  return new Map(rows.sort(newestFirst).reverse().map((r) => [r.set_id, r]));
}

export const imagesOf = (db: LocalDb, reviewId: string): Promise<RepImage[]> =>
  db.repImages.where("review_id").equals(reviewId).toArray();

/** Keep what the video showed, in place of an earlier analysis of the same set. */
export async function saveReview(db: LocalDb, setId: string, movement: Movement, film: FilmResult, now: Date): Promise<void> {
  await db.transaction("rw", [...tables(db), db.workoutSets], async () => {
    if (!live(await db.workoutSets.get(setId))) return; // the set was deleted meanwhile
    const values = { movement, reps: film.reps };
    const before = await reviewOf(db, setId);
    const row = { ...stamp(now), set_id: setId, ...values };
    if (before) await patch(db.repReviews, before.id, values, now.toISOString());
    else await add(db.repReviews, [row], now);
    const id = before?.id ?? row.id;
    await db.repImages.where("review_id").equals(id).delete();
    await db.repImages.bulkPut(film.images.map((i) => ({ ...i, id: `${id}/${i.rep}/${i.step}`, review_id: id })));
  });
}

export async function deleteReview(db: LocalDb, setId: string, now: Date): Promise<void> {
  await db.transaction("rw", tables(db), async () => {
    await dropReviews(db, (await db.repReviews.where("set_id").equals(setId).toArray()).filter(live), now);
  });
}

/** Drop the images of reviews deleted from another device. */
export async function tidyImages(db: LocalDb): Promise<void> {
  await db.transaction("rw", tables(db), async () => {
    const owners = (await db.repImages.orderBy("review_id").uniqueKeys()) as string[];
    const rows = await db.repReviews.bulkGet(owners);
    await db.repImages.where("review_id").anyOf(owners.filter((_, i) => !live(rows[i]))).delete();
  });
}

/** Earlier sets of the same Exercise with their reps, newest first, to compare with. */
export type Earlier = { review: RepReview; day: string; set: WorkoutSet };
export async function earlierReviews(db: LocalDb, setId: string, dayOf: (startedAt: string) => string): Promise<Earlier[]> {
  const mine = await db.workoutSets.get(setId);
  if (!mine) return [];
  const sets = (await db.workoutSets.where("exercise_id").equals(mine.exercise_id).toArray()).filter((s) => live(s) && s.id !== setId);
  const reviews = await reviewsOf(db, sets.map((s) => s.id));
  const out: (Earlier & { at: string })[] = [];
  for (const set of sets) {
    const review = reviews.get(set.id);
    if (!review) continue;
    const workout = await db.workouts.get((await db.workoutBlocks.get(set.block_id))?.workout_id ?? "");
    if (live(workout)) out.push({ review, day: dayOf(workout.started_at), set, at: workout.started_at + String(set.position).padStart(4, "0") });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
