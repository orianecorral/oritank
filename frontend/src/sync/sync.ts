/**
 * One sync run: push the outbox, then pull what changed elsewhere. Runs never overlap: a call
 * during a run schedules exactly one more run after it, so a burst of writes costs two runs.
 *
 * Nothing in the logging flow awaits this. Writes resolve once Dexie has them; screens call
 * `requestSync()` and move on.
 */
import { Unauthenticated } from "../api/client";
import { type LocalDb, localDb } from "../db/local";
import { pull } from "./pull";
import { push } from "./push";

export const LAST_SYNC_META_KEY = "lastSyncAt";

export type SyncOutcome = "done" | "offline" | "failed" | "signed-out";

type Runs = { run: Promise<SyncOutcome> | null; next: Promise<SyncOutcome> | null };
const runs = new WeakMap<LocalDb, Runs>();
const listeners = new Set<(outcome: SyncOutcome) => void>();

/** Called after every run, for screens to refresh what they read from Dexie. */
export function onSynced(listener: (outcome: SyncOutcome) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function syncNow(db: LocalDb = localDb): Promise<SyncOutcome> {
  let state = runs.get(db);
  if (!state) runs.set(db, (state = { run: null, next: null }));
  const s = state;
  if (!s.run) {
    s.run = runOnce(db).finally(() => {
      s.run = null;
    });
    return s.run;
  }
  s.next ??= s.run.then(() => {
    s.next = null;
    return syncNow(db);
  });
  return s.next;
}

/**
 * Resolves once no run is going for `db`. Signing out waits for it, so a pull in flight cannot
 * write the signed-out Athlete's rows back after they were cleared.
 */
export async function syncIdle(db: LocalDb = localDb): Promise<void> {
  for (let s = runs.get(db); s?.run || s?.next; s = runs.get(db)) await (s.next ?? s.run);
}

/** Fire and forget: what the logging screens call after each write. */
export function requestSync(db: LocalDb = localDb): void {
  void syncNow(db);
}

async function runOnce(db: LocalDb): Promise<SyncOutcome> {
  if (!navigator.onLine) return "offline";
  let outcome: SyncOutcome;
  try {
    await push(db);
    await pull(db);
    await db.meta.put({ key: LAST_SYNC_META_KEY, value: new Date().toISOString() });
    outcome = "done";
  } catch (error) {
    outcome = error instanceof Unauthenticated ? "signed-out" : "failed";
  }
  for (const listener of listeners) listener(outcome);
  return outcome;
}
