/**
 * The Lift Video upload queue (#40). Originals wait in Dexie (`videoBlobs`), so the queue
 * survives restarts; it runs on app open, on reconnect, on a connection change, after an attach,
 * every minute for retries, and when the Athlete taps **Upload now**.
 *
 * One file at a time:
 * 1. make sure the server has the file's row (push the outbox first);
 * 2. ask for a presigned PUT of exactly the file's type and size (decision V3);
 * 3. PUT the original, with progress;
 * 4. `complete`: the server checks the stored object, marks the file uploaded, and the phone
 *    takes that row and deletes its local copy.
 *
 * Only on Wi-Fi or a cable unless **Upload now** was tapped (`canUploadNow`). A failure waits
 * with backoff and the next run retries the whole file. Runs never overlap.
 */
import { ApiError, Unauthenticated, api } from "../api/client";
import { type LocalDb, localDb } from "../db/local";
import { outboxKey } from "../sync/outbox";
import { normaliseRow } from "../sync/rows";
import { syncNow } from "../sync/sync";
import { type Connection, backoffMs, canUploadNow } from "./logic";
import type { VideoBlob, VideoFile } from "./types";

/** A presigned request from the server: the only credential the store accepts. */
export type SignedRequest = { url: string; method: string; headers: Record<string, string>; expires_at: string };

/** Sends the bytes; rejects with an `UploadError` when the store refuses them or the network drops. */
export type Uploader = (signed: SignedRequest, blob: Blob, onProgress: (fraction: number) => void) => Promise<void>;

export class UploadError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(status === 0 ? "network" : `store answered ${status}`);
    this.status = status;
  }
}

/** The browser's upload: XHR, since fetch reports no upload progress. */
export const xhrUpload: Uploader = (signed, blob, onProgress) =>
  new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(signed.method, signed.url);
    for (const [name, value] of Object.entries(signed.headers)) {
      // The browser sets Content-Length from the Blob itself and refuses it as a header.
      if (name.toLowerCase() !== "content-length") xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new UploadError(xhr.status)));
    xhr.onerror = () => reject(new UploadError(0));
    xhr.onabort = () => reject(new UploadError(0));
    xhr.send(blob);
  });

/** What the phone says about its connection, read when a run starts. */
export function browserCanUpload(override: boolean): boolean {
  const connection = (navigator as Navigator & { connection?: Connection }).connection;
  const finePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
  return canUploadNow(connection, override, finePointer);
}

export type QueueEnv = {
  upload: Uploader;
  canUpload: (override: boolean) => boolean;
  now: () => Date;
};

export const browserEnv: QueueEnv = { upload: xhrUpload, canUpload: browserCanUpload, now: () => new Date() };

export type QueueOutcome = "done" | "empty" | "offline" | "waiting" | "failed" | "signed-out";

/** "uploading n/m": the file being sent, out of the run's files, and how far it is. */
export type Progress = { index: number; total: number; fraction: number };

type State = {
  override: boolean;
  progress: Progress | null;
  run: Promise<QueueOutcome> | null;
  again: boolean;
};

const states = new WeakMap<LocalDb, State>();
const listeners = new Set<() => void>();

function stateOf(db: LocalDb): State {
  let s = states.get(db);
  if (!s) states.set(db, (s = { override: false, progress: null, run: null, again: false }));
  return s;
}

function changed() {
  for (const listener of listeners) listener();
}

/** Told whenever the progress, the override or the queue changes; returns the unsubscribe. */
export function onQueueChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const uploadProgress = (db: LocalDb = localDb): Progress | null => stateOf(db).progress;
export const uploadNowTapped = (db: LocalDb = localDb): boolean => stateOf(db).override;

/** Run the queue. A call during a run makes exactly one more run after it. */
export function runQueue(db: LocalDb = localDb, env: QueueEnv = browserEnv): Promise<QueueOutcome> {
  const s = stateOf(db);
  if (s.run) {
    s.again = true;
    return s.run;
  }
  s.run = (async () => {
    let outcome: QueueOutcome;
    do {
      s.again = false;
      outcome = await runOnce(db, env, s);
    } while (s.again && outcome !== "signed-out");
    return outcome;
  })().finally(() => {
    s.run = null;
    s.progress = null;
    changed();
  });
  return s.run;
}

/** The **Upload now** override: send everything waiting, on any connection, retries included. */
export function uploadNow(db: LocalDb = localDb, env: QueueEnv = browserEnv): Promise<QueueOutcome> {
  stateOf(db).override = true;
  changed();
  return runQueue(db, env);
}

/** Resolves once no run is going: signing out waits for it. */
export async function queueIdle(db: LocalDb = localDb): Promise<void> {
  for (let run = stateOf(db).run; run; run = stateOf(db).run) await run;
}

async function runOnce(db: LocalDb, env: QueueEnv, s: State): Promise<QueueOutcome> {
  const waiting = await db.videoBlobs.orderBy("queued_at").toArray();
  if (waiting.length === 0) {
    s.override = false;
    return "empty";
  }
  if (!navigator.onLine) return "offline";
  if (!env.canUpload(s.override)) return "waiting";
  const at = env.now().getTime();
  const due = s.override ? waiting : waiting.filter((b) => b.next_at === null || Date.parse(b.next_at) <= at);
  let failed = false;
  for (const [i, entry] of due.entries()) {
    s.progress = { index: i + 1, total: due.length, fraction: 0 };
    changed();
    try {
      await uploadOne(db, env, entry, (fraction) => {
        s.progress = { index: i + 1, total: due.length, fraction };
        changed();
      });
    } catch (error) {
      if (error instanceof Unauthenticated) return "signed-out";
      failed = true;
      await retryLater(db, env, entry, error);
      if (error instanceof UploadError && error.status === 0) break; // the network dropped
      if (error instanceof TypeError) break; // fetch could not reach the server
    }
  }
  if ((await db.videoBlobs.count()) === 0) s.override = false;
  return failed ? "failed" : "done";
}

async function uploadOne(db: LocalDb, env: QueueEnv, entry: VideoBlob, onProgress: (f: number) => void) {
  const file = await db.videoFiles.get(entry.id);
  if (!file || file.deleted_at !== null || file.uploaded_at !== null) {
    await db.videoBlobs.delete(entry.id); // deleted meanwhile, or already confirmed
    return;
  }
  if (await db.outbox.get(outboxKey("videoFiles", file.id))) {
    await syncNow(db); // the server must know the file before it signs its upload
    if (await db.outbox.get(outboxKey("videoFiles", file.id))) throw new Error("the file's row is not synced yet");
  }
  const path = `/video-files/${encodeURIComponent(file.id)}`;
  try {
    let signed: SignedRequest | null = null;
    try {
      signed = await api.post<SignedRequest>(`${path}/upload-url`);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) throw error; // 409: already uploaded
    }
    if (signed) await env.upload(signed, entry.blob, onProgress);
    const stored = await api.post<VideoFile>(`${path}/complete`);
    await confirmed(db, file, stored);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      await db.videoBlobs.delete(entry.id); // deleted on another device: nothing to upload
      return;
    }
    throw error;
  }
}

/** The server checked the object: take its row (unless deleted here meanwhile) and drop the copy. */
async function confirmed(db: LocalDb, sent: VideoFile, stored: VideoFile) {
  await db.transaction("rw", db.videoFiles, db.videoBlobs, async () => {
    const current = await db.videoFiles.get(sent.id);
    if (current && current.deleted_at === null) await db.videoFiles.put(normaliseRow({ ...stored, deleted_at: null }));
    await db.videoBlobs.delete(sent.id);
  });
}

async function retryLater(db: LocalDb, env: QueueEnv, entry: VideoBlob, error: unknown) {
  const attempts = entry.attempts + 1;
  const nextAt = new Date(env.now().getTime() + backoffMs(attempts)).toISOString();
  const lastError = error instanceof ApiError ? `api ${error.status}` : error instanceof Error ? error.message : "unknown";
  // A whole put: Dexie's update would clone the Blob field and could lose it.
  if (await db.videoBlobs.get(entry.id)) await db.videoBlobs.put({ ...entry, attempts, next_at: nextAt, last_error: lastError });
}

export type QueueCounts = { queued: number; failing: number };

/** How many originals wait on the phone, and how many of them failed at least once. */
export async function queueCounts(db: LocalDb = localDb): Promise<QueueCounts> {
  const rows = await db.videoBlobs.toArray();
  return { queued: rows.length, failing: rows.filter((r) => r.attempts > 0).length };
}
