/**
 * The sender: turn outbox entries into the per-row logging routes. Tables go parents first
 * (`SYNCED`), so a block never reaches the server before its Workout.
 *
 * - A live row is a PUT of the row as it is now; the server answers with what it stored (its
 *   own newer edit, or a merged Exercise resolved to the kept one), which replaces the local row.
 * - A tombstone is a DELETE, even if the server has a newer edit: a delete beats an edit.
 * - A row edited while its request was in flight keeps its entry, so the newer edit goes next.
 * - The server refusing a row (404: deleted there or parent gone; 422) drops the entry; the
 *   next pull brings the server's truth. A network error, a 5xx or a 401 stops the run and
 *   keeps every entry for the next one.
 */
import { ApiError, api } from "../api/client";
import type { LocalDb, OutboxEntry } from "../db/local";
import type { SyncRow } from "../workouts/types";
import { normaliseRow } from "./rows";
import { SYNCED, type SyncedTable } from "./registry";

export type PushResult = { sent: number; dropped: number };

/** Statuses that refuse this row for good; anything else is worth retrying later. */
const isRefusal = (status: number) => status >= 400 && status < 500 && ![401, 408, 429].includes(status);

export async function push(db: LocalDb): Promise<PushResult> {
  const result: PushResult = { sent: 0, dropped: 0 };
  for (const table of SYNCED) {
    const entries = await db.outbox.where("store").equals(table.store).sortBy("queued_at");
    for (const entry of entries) {
      if (await sendOne(db, table, entry)) result.sent++;
      else result.dropped++;
    }
  }
  return result;
}

/** Send one row; true when the server took it, false when the entry was dropped. */
async function sendOne(db: LocalDb, table: SyncedTable, entry: OutboxEntry): Promise<boolean> {
  const rows = db.table<SyncRow, string>(table.store);
  const row = await rows.get(entry.id);
  if (!row) {
    await db.outbox.delete(entry.key);
    return false;
  }
  const url = `${table.path}/${encodeURIComponent(row.id)}`;
  try {
    if (row.deleted_at !== null) {
      await api.delete(url);
      await settle(db, table, entry, row, null);
    } else {
      const { id, deleted_at, ...body } = row;
      void id;
      void deleted_at;
      const stored = await api.put<SyncRow>(url, body);
      await settle(db, table, entry, row, { ...stored, deleted_at: null });
    }
    return true;
  } catch (error) {
    if (error instanceof ApiError && isRefusal(error.status)) {
      await settle(db, table, entry, row, null);
      return false;
    }
    throw error;
  }
}

/**
 * The server has answered for `sent`. Unless the row changed meanwhile, take the server's
 * copy (when there is one) and clear the entry.
 */
async function settle(db: LocalDb, table: SyncedTable, entry: OutboxEntry, sent: SyncRow, stored: SyncRow | null) {
  const rows = db.table<SyncRow, string>(table.store);
  await db.transaction("rw", rows, db.outbox, async () => {
    const current = await rows.get(entry.id);
    if (current && current.updated_at !== sent.updated_at) return; // edited in flight: send again
    if (stored) await rows.put(normaliseRow(stored));
    await db.outbox.delete(entry.key);
  });
}
