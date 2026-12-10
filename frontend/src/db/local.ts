import Dexie, { type Table } from "dexie";

/**
 * The phone's local database. Everything the athlete logs is written here first.
 *
 * Migration rule: never edit an existing `version(n)` block once it has shipped. Add
 * `version(n + 1)` with the new stores (and an `.upgrade()` if rows must change), then bump
 * SCHEMA_VERSION. Rows use the same UUIDs as the server, so sync never remaps ids.
 */
export const SCHEMA_VERSION = 1;

export type MetaRow = { key: string; value: unknown };

export class LocalDb extends Dexie {
  meta!: Table<MetaRow, string>;

  constructor(name = "oritank") {
    super(name);
    this.version(1).stores({ meta: "key" });
  }
}

export const localDb = new LocalDb();
