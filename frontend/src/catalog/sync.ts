import type { LocalDb } from "../db/local";
import type { CatalogAttribution, CatalogResponse } from "./types";

export const CATALOG_META_KEY = "catalog";

export type CatalogMeta = { etag: string; attribution: CatalogAttribution | null };

export type SyncResult = "updated" | "unchanged" | "offline" | "failed";

/**
 * Revalidate the cached catalog with `If-None-Match`. A 304 costs a few bytes; a new
 * version replaces the cache in one transaction, so search never sees half a catalog.
 * Offline or on error the cache is left as it is.
 */
export async function syncCatalog(db: LocalDb): Promise<SyncResult> {
  const meta = (await db.meta.get(CATALOG_META_KEY))?.value as CatalogMeta | undefined;
  const headers: Record<string, string> = { accept: "application/json" };
  if (meta?.etag) headers["if-none-match"] = meta.etag;
  let response: Response;
  try {
    response = await fetch("/api/catalog", { credentials: "same-origin", headers });
  } catch {
    return "offline";
  }
  if (response.status === 304) return "unchanged";
  if (!response.ok) return "failed";
  const body = (await response.json()) as CatalogResponse;
  const value: CatalogMeta = {
    etag: response.headers.get("etag") ?? `W/"${body.version}"`,
    attribution: body.attribution,
  };
  await db.transaction("rw", db.catalogExercises, db.meta, async () => {
    await db.catalogExercises.clear();
    await db.catalogExercises.bulkPut(body.exercises);
    await db.meta.put({ key: CATALOG_META_KEY, value });
  });
  return "updated";
}
