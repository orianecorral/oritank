/**
 * The puller: apply what changed on the server (another device, the desktop, a merged Exercise
 * resolved to the kept one) to the phone, page by page from `GET /api/sync/changes`.
 *
 * Each page is applied in one transaction with its cursor, so an interrupted pull resumes
 * where it stopped. For each row:
 * - a server tombstone always wins, and drops any local entry (deletes stick);
 * - a local row still waiting in the outbox wins if it is a tombstone (a delete beats an
 *   edit) or a strictly newer edit: it goes to the server on the next push;
 * - otherwise the server's row replaces the local one, and an older local entry is dropped.
 */
import { api } from "../api/client";
import type { LocalDb } from "../db/local";
import type { SyncRow } from "../workouts/types";
import { outboxKey } from "./outbox";
import { SYNCED } from "./registry";
import { isLater, normaliseRow } from "./rows";

export const CURSOR_META_KEY = "syncCursor";

/** A server row: the sync columns plus its own fields. */
export type ServerRow = SyncRow & Record<string, unknown>;

export type ChangesPage = { changes: Record<string, ServerRow[]>; cursor: string; more: boolean };

/** Pull until the server has nothing more; returns how many rows changed on the phone. */
export async function pull(db: LocalDb): Promise<number> {
  let cursor = (await db.meta.get(CURSOR_META_KEY))?.value as string | undefined;
  let changed = 0;
  for (;;) {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    const page = await api.get<ChangesPage>(`/sync/changes${query}`);
    changed += await applyPage(db, page);
    cursor = page.cursor;
    if (!page.more) return changed;
  }
}

export async function applyPage(db: LocalDb, page: ChangesPage): Promise<number> {
  const tables = SYNCED.map((t) => db.table<SyncRow, string>(t.store));
  let changed = 0;
  await db.transaction("rw", [...tables, db.outbox, db.meta], async () => {
    for (const table of SYNCED) {
      const rows = db.table<SyncRow, string>(table.store);
      for (const server of page.changes[table.server] ?? []) {
        const key = outboxKey(table.store, server.id);
        const [local, entry] = await Promise.all([rows.get(server.id), db.outbox.get(key)]);
        if (server.deleted_at === null && local && entry) {
          if (local.deleted_at !== null || isLater(local.updated_at, server.updated_at)) continue;
        }
        await rows.put(normaliseRow(server));
        if (entry) await db.outbox.delete(key);
        changed++;
      }
    }
    await db.meta.put({ key: CURSOR_META_KEY, value: page.cursor });
  });
  return changed;
}
