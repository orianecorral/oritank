/**
 * What is being typed, kept where a write finishes at once. IndexedDB saves a moment later, so a
 * page killed or reloaded right after a word would lose it; the next start picks it up from here.
 */
import type { LocalDb } from "../db/local";
import * as repo from "./repo";

export type NoteTarget = { kind: "workout" | "block" | "set"; id: string };

const PREFIX = "oritank.draft.";
const keyOf = ({ kind, id }: NoteTarget) => `${PREFIX}${kind}.${id}`;

const SAVE = { workout: repo.setWorkoutNote, block: repo.setBlockNote, set: repo.setSetNote };

export function saveNote(db: LocalDb, target: NoteTarget, text: string, now: Date): Promise<void> {
  return SAVE[target.kind](db, target.id, text, now);
}

/** Storage can be full or blocked; the ordinary save still runs, so a draft may fail quietly. */
export function keepDraft(target: NoteTarget, text: string, now: Date): void {
  try {
    localStorage.setItem(keyOf(target), JSON.stringify({ text, at: now.toISOString() }));
  } catch {
    // Nothing to do: see above.
  }
}

/** Forget the draft once saved, unless more was typed meanwhile. */
export function dropDraft(target: NoteTarget, text: string): void {
  try {
    const raw = localStorage.getItem(keyOf(target));
    if (raw !== null && (JSON.parse(raw) as { text: string }).text === text) localStorage.removeItem(keyOf(target));
  } catch {
    // Same as above.
  }
}

function draftKeys(): string[] {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(PREFIX));
  } catch {
    return [];
  }
}

/** Save what the last page did not have time to, then forget it. A newer row wins. True if any was found. */
export async function recoverDrafts(db: LocalDb): Promise<boolean> {
  const keys = draftKeys();
  for (const key of keys) {
    const [kind, id] = key.slice(PREFIX.length).split(".") as [NoteTarget["kind"], string];
    try {
      const { text, at } = JSON.parse(localStorage.getItem(key)!) as { text: string; at: string };
      const table = { workout: db.workouts, block: db.workoutBlocks, set: db.workoutSets }[kind];
      const row = await table.get(id);
      if (row && !row.deleted_at && row.updated_at <= at) await saveNote(db, { kind, id }, text, new Date());
    } catch {
      // An unreadable draft must not stop the app from starting.
    }
    localStorage.removeItem(key);
  }
  return keys.length > 0;
}

/** Signing out: a draft belongs to its Athlete. */
export function clearDrafts(): void {
  for (const key of draftKeys()) localStorage.removeItem(key);
}
