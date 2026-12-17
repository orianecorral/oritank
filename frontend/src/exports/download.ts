/**
 * Exports (#35): the server builds every .xlsx (decision E1). The phone syncs first, so the file
 * holds what the phone shows, then downloads it. An export needs a connection.
 */
import { api, Unauthenticated } from "../api/client";
import { type LocalDb, localDb } from "../db/local";
import { syncNow } from "../sync/sync";

export type ExportOutcome = "done" | "offline" | "failed" | "signed-out";

/** Hand a file to the browser to save. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Sync, then download `path` (under /api) and save it; `fallback` names it if the server does not. */
export async function downloadExport(path: string, fallback: string, db: LocalDb = localDb): Promise<ExportOutcome> {
  if (!navigator.onLine) return "offline";
  const synced = await syncNow(db);
  if (synced !== "done") return synced;
  try {
    const { blob, filename } = await api.download(path);
    saveBlob(blob, filename ?? fallback);
    return "done";
  } catch (error) {
    if (error instanceof Unauthenticated) return "signed-out";
    return navigator.onLine ? "failed" : "offline";
  }
}
