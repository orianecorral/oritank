/**
 * The outbox: which rows the server has not confirmed yet. One entry per row, so ten edits of
 * a set are one request; the sender reads the row as it is when it sends. `queued_at` keeps
 * the first time the row was queued, for the 24 h warning.
 *
 * `enqueue` must run inside the same Dexie transaction as the write (include `db.outbox`), so
 * a row is never changed without being queued.
 */
import type { LocalDb, OutboxEntry } from "../db/local";
import type { SyncRow } from "../workouts/types";
import type { SyncedStore } from "./registry";

export const outboxKey = (store: SyncedStore, id: string) => `${store}/${id}`;

export async function enqueue(db: LocalDb, store: SyncedStore, rows: SyncRow[], now: Date): Promise<void> {
  if (rows.length === 0) return;
  const keys = rows.map((row) => outboxKey(store, row.id));
  const existing = await db.outbox.bulkGet(keys);
  const at = now.toISOString();
  await db.outbox.bulkPut(
    rows.map((row, i): OutboxEntry => ({ key: keys[i]!, store, id: row.id, queued_at: existing[i]?.queued_at ?? at })),
  );
}

export type OutboxStatus = { count: number; oldest: string | null };

/** How many rows wait to be sent, and since when the oldest has waited. */
export async function outboxStatus(db: LocalDb): Promise<OutboxStatus> {
  const [count, first] = await Promise.all([db.outbox.count(), db.outbox.orderBy("queued_at").first()]);
  return { count, oldest: first?.queued_at ?? null };
}

/** Waiting longer than this turns the sync icon into a warning. */
export const STALE_MS = 24 * 60 * 60 * 1000;

export function isStale(status: OutboxStatus, now: Date): boolean {
  return status.oldest !== null && now.getTime() - Date.parse(status.oldest) > STALE_MS;
}
