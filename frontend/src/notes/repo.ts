/**
 * Notes: what the Athlete wrote on a Workout, on an Exercise that day, on one set, and the Cues
 * pinned to an Exercise. Written to the phone first and queued for the server like any logged
 * row. A blank note is stored as null, so it leaves the `note` index and the lists.
 */
import type { LocalDb } from "../db/local";
import type { Side } from "../lib/training-math";
import { clipsBySet } from "../videos/repo";
import { localDate, setRows } from "../workouts/logic";
import { add, historyExerciseIds, live, logTables, patch, stamp, tombstone } from "../workouts/repo";
import type { ExerciseNote, Workout, WorkoutBlock, WorkoutSet } from "../workouts/types";
import { MAX_NOTE, PAIN_MIN, PAIN_WINDOW } from "./tags";

const clean = (text: string): string | null => (text.trim() === "" ? null : text.slice(0, MAX_NOTE));

export async function setWorkoutNote(db: LocalDb, id: string, text: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), () => patch(db.workouts, id, { note: clean(text) }, now.toISOString()));
}

export async function setBlockNote(db: LocalDb, id: string, text: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), () => patch(db.workoutBlocks, id, { note: clean(text) }, now.toISOString()));
}

export async function setSetNote(db: LocalDb, id: string, text: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), () => patch(db.workoutSets, id, { note: clean(text) }, now.toISOString()));
}

/** Put a tag on a block, or take it off. */
export async function toggleTag(db: LocalDb, blockId: string, tag: string, now: Date): Promise<void> {
  await db.transaction("rw", logTables(db), async () => {
    const tags = (await db.workoutBlocks.get(blockId))?.tags ?? [];
    const next = tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag];
    await patch(db.workoutBlocks, blockId, { tags: next }, now.toISOString());
  });
}

// --- Cues ----------------------------------------------------------------------------------------

const cueTables = (db: LocalDb) => [db.exerciseNotes, db.outbox];

export async function addCue(db: LocalDb, exerciseId: string, text: string, now: Date): Promise<ExerciseNote | null> {
  const value = clean(text);
  if (value === null) return null;
  const row: ExerciseNote = { ...stamp(now), exercise_id: exerciseId, text: value };
  await db.transaction("rw", cueTables(db), () => add(db.exerciseNotes, [row], now));
  return row;
}

/** Change a Cue; emptied, it is removed. */
export async function updateCue(db: LocalDb, id: string, text: string, now: Date): Promise<void> {
  const value = clean(text);
  await db.transaction("rw", cueTables(db), async () => {
    const row = await db.exerciseNotes.get(id);
    if (!live(row)) return;
    if (value === null) await tombstone(db.exerciseNotes, [row], now);
    else await patch(db.exerciseNotes, id, { text: value }, now.toISOString());
  });
}

/** The live Cues of these Exercises, oldest first. */
async function cuesOf(db: LocalDb, exerciseIds: string[]): Promise<ExerciseNote[]> {
  const rows = await db.exerciseNotes.where("exercise_id").anyOf(exerciseIds).toArray();
  return rows.filter(live).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

// --- reading back --------------------------------------------------------------------------------

export type SetNote = { id: string; number: number; side: Side | null; text: string };

/** One Exercise on one day, with whatever was written about it. */
export type NoteEntry = {
  id: string;
  exerciseId: string;
  workout: Workout;
  /** The day it was done, YYYY-MM-DD: a Competition's own date. */
  day: string;
  text: string | null;
  tags: string[];
  sets: SetNote[];
  /** What the coach asked for on that Prescription. */
  coach: string | null;
  /** How many Lift Videos its sets have. */
  clips: number;
};

export type WorkoutNote = { id: string; workout: Workout; day: string; text: string };

export const dayOf = (w: Workout) => w.competition_date ?? localDate(new Date(w.started_at));

const newestFirst = (a: { workout: Workout }, b: { workout: Workout }) =>
  b.workout.started_at.localeCompare(a.workout.started_at);

/** The notes on a block's sets, numbered as the logbook shows them. */
export function setNotes(sets: readonly WorkoutSet[]): SetNote[] {
  return setRows(sets).flatMap(({ set, number }) => (set.note ? [{ id: set.id, number, side: set.side, text: set.note }] : []));
}

/** Entries for these blocks, newest first; blocks nothing was written on are left out. */
async function entriesOf(db: LocalDb, blocks: WorkoutBlock[]): Promise<NoteEntry[]> {
  const alive = blocks.filter(live);
  const workouts = new Map(
    (await db.workouts.bulkGet([...new Set(alive.map((b) => b.workout_id))])).filter(live).map((w) => [w.id, w]),
  );
  const sets = new Map<string, WorkoutSet[]>();
  for (const s of await db.workoutSets.where("block_id").anyOf(alive.map((b) => b.id)).toArray()) {
    if (!live(s)) continue;
    const mine = sets.get(s.block_id);
    if (mine) mine.push(s);
    else sets.set(s.block_id, [s]);
  }
  const noted = alive.filter(
    (b) => workouts.has(b.workout_id) && (b.note || b.tags.length > 0 || sets.get(b.id)?.some((s) => s.note)),
  );
  const clips = await clipsBySet(db, noted.flatMap((b) => (sets.get(b.id) ?? []).map((s) => s.id)));
  const rxIds = [...new Set(noted.flatMap((b) => (b.prescription_id ? [b.prescription_id] : [])))];
  const coach = new Map((await db.prescriptions.bulkGet(rxIds)).map((p) => [p?.id, p?.note ?? null]));
  return noted
    .map((block): NoteEntry => {
      const workout = workouts.get(block.workout_id)!;
      const mine = sets.get(block.id) ?? [];
      return {
        id: block.id,
        exerciseId: block.exercise_id,
        workout,
        day: dayOf(workout),
        text: block.note,
        tags: block.tags,
        sets: setNotes(mine),
        coach: coach.get(block.prescription_id ?? undefined) ?? null,
        clips: mine.reduce((n, s) => n + (clips.get(s.id)?.length ?? 0), 0),
      };
    })
    .sort(newestFirst);
}

/** What the phone remembers of an Exercise, to show while doing it again. */
export type ExerciseMemory = {
  cues: ExerciseNote[];
  /** The last note written before this Workout. */
  last: NoteEntry | null;
  /** Pain tagged in this many of the last Workouts with it, or null when it is not a pattern. */
  pain: { count: number; of: number } | null;
};

export async function exerciseMemory(db: LocalDb, exerciseId: string, workoutId: string): Promise<ExerciseMemory> {
  const ids = await historyExerciseIds(db, exerciseId);
  const before = (await db.workouts.get(workoutId))?.started_at ?? "\uffff";
  const blocks = (await db.workoutBlocks.where("exercise_id").anyOf(ids).toArray()).filter(live);
  const past = (await db.workouts.bulkGet([...new Set(blocks.map((b) => b.workout_id))]))
    .filter(live)
    .filter((w) => w.id !== workoutId && w.started_at < before)
    .sort((a, b) => b.started_at.localeCompare(a.started_at));
  const pastIds = new Set(past.map((w) => w.id));
  const entries = await entriesOf(db, blocks.filter((b) => pastIds.has(b.workout_id)));
  const recent = past.slice(0, PAIN_WINDOW);
  const count = recent.filter((w) => entries.some((e) => e.workout.id === w.id && e.tags.includes("pain"))).length;
  return {
    cues: await cuesOf(db, ids),
    last: entries[0] ?? null,
    pain: count >= PAIN_MIN ? { count, of: recent.length } : null,
  };
}

/** An Exercise's Cues and every note about it, newest first. */
export async function exerciseNotes(db: LocalDb, exerciseId: string): Promise<{ cues: ExerciseNote[]; entries: NoteEntry[] }> {
  const ids = await historyExerciseIds(db, exerciseId);
  const [cues, blocks] = await Promise.all([cuesOf(db, ids), db.workoutBlocks.where("exercise_id").anyOf(ids).toArray()]);
  return { cues, entries: await entriesOf(db, blocks) };
}

export type AllNotes = { cues: ExerciseNote[]; entries: NoteEntry[]; workouts: WorkoutNote[] };

/** Everything the Athlete ever wrote, for the Notes page. Reads the note indexes, not the log. */
export async function allNotes(db: LocalDb): Promise<AllNotes> {
  const [byText, byTag, noted, cues, workouts] = await Promise.all([
    db.workoutBlocks.where("note").above("").toArray(),
    db.workoutBlocks.where("tags").above("").distinct().toArray(),
    db.workoutSets.where("note").above("").toArray(),
    db.exerciseNotes.toArray(),
    db.workouts.toArray(),
  ]);
  const found = new Map([...byText, ...byTag].map((b) => [b.id, b]));
  const missing = [...new Set(noted.filter(live).map((s) => s.block_id))].filter((id) => !found.has(id));
  for (const b of await db.workoutBlocks.bulkGet(missing)) if (b) found.set(b.id, b);
  return {
    cues: cues.filter(live).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    entries: await entriesOf(db, [...found.values()]),
    workouts: workouts
      .flatMap((w) => (live(w) && w.note ? [{ id: w.id, workout: w, day: dayOf(w), text: w.note }] : []))
      .sort(newestFirst),
  };
}
