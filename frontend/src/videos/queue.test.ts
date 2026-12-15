import "../test/nodeBlobs";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalDb } from "../db/local";
import { fakeSync } from "../test/fakeSync";
import { STORE, fakeVideos } from "../test/fakeVideos";
import { server } from "../test/server";
import { push } from "../sync/push";
import { addBlock, deleteSet, liveSets, startWorkout } from "../workouts/repo";
import {
  type QueueEnv,
  UploadError,
  browserCanUpload,
  onQueueChange,
  queueCounts,
  queueIdle,
  runQueue,
  uploadNow,
  uploadNowTapped,
  uploadProgress,
  xhrUpload,
} from "./queue";
import { attachVideo } from "./repo";

let clock: number;
const now = () => new Date((clock += 60_000));
let db: LocalDb;
let onWifi: boolean;
const env = (): QueueEnv => ({
  upload: fakeVideos.uploader,
  canUpload: (override) => override || onWifi,
  now: () => new Date(clock),
});

beforeEach(async () => {
  clock = Date.UTC(2026, 2, 2, 18);
  onWifi = true;
  db = new LocalDb(`queue-${crypto.randomUUID()}`);
  await db.open();
});
afterEach(() => vi.restoreAllMocks());

/** A logged set with a clip of a `bytes`-byte original attached. */
async function attached(bytes = 8, contentType: "video/mp4" | "video/webm" = "video/mp4") {
  const workout = await startWorkout(db, now());
  const block = await addBlock(db, workout.id, "sq", now(), { sets: 1 });
  const [set] = await liveSets(db, block.id);
  const { file, clips } = await attachVideo(
    db,
    { blob: new Blob([new Uint8Array(bytes)], { type: contentType }), contentType, durationS: 20, recordedAt: null },
    [{ setId: set!.id, start: 0, end: 10, angle: "side", repCalls: [] }],
    now(),
  );
  return { set: set!, file, clip: clips[0]! };
}

describe("runQueue", () => {
  it("pushes the file's row, uploads the original, confirms it and drops the local copy", async () => {
    const { file } = await attached(8);
    expect(await queueCounts(db)).toEqual({ queued: 1, failing: 0 });
    expect(await runQueue(db, env())).toBe("done");
    expect(fakeSync.requests).toContain(`PUT /video-files/${file.id}`);
    expect(fakeVideos.uploads).toEqual([file.id]);
    expect(fakeVideos.objects.get(file.id)).toEqual({ size: 8, type: "video/mp4" });
    expect((await db.videoFiles.get(file.id))?.uploaded_at).not.toBeNull();
    expect(await db.videoBlobs.count()).toBe(0);
    expect(await runQueue(db, env())).toBe("empty");
  });

  it("uploads nothing on mobile data until Upload now, then everything", async () => {
    const a = await attached();
    const b = await attached();
    onWifi = false;
    expect(await runQueue(db, env())).toBe("waiting");
    expect(fakeVideos.uploads).toEqual([]);
    expect(uploadNowTapped(db)).toBe(false);
    const seen: (string | null)[] = [];
    const stop = onQueueChange(() => {
      const p = uploadProgress(db);
      seen.push(p ? `${p.index}/${p.total} ${p.fraction}` : null);
    });
    expect(await uploadNow(db, env())).toBe("done");
    stop();
    expect(fakeVideos.uploads).toEqual([a.file.id, b.file.id]);
    expect(seen).toEqual(expect.arrayContaining(["1/2 0", "1/2 0.5", "2/2 1", null]));
    expect(uploadNowTapped(db)).toBe(false); // the override ends with the queue
  });

  it("waits while offline", async () => {
    await attached();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await runQueue(db, env())).toBe("offline");
    expect(await db.videoBlobs.count()).toBe(1);
  });

  it("survives a restart: a new database object finds the queue", async () => {
    const { file } = await attached();
    db.close();
    const reopened = new LocalDb(db.name);
    await reopened.open();
    expect(await runQueue(reopened, env())).toBe("done");
    expect(fakeVideos.uploads).toEqual([file.id]);
  });

  it("retries a failed upload later with backoff, the whole file again", async () => {
    const { file } = await attached();
    fakeVideos.storeFails = [500];
    expect(await runQueue(db, env())).toBe("failed");
    expect(await db.videoBlobs.get(file.id)).toMatchObject({ attempts: 1, last_error: "store answered 500" });
    expect(await queueCounts(db)).toEqual({ queued: 1, failing: 1 });
    expect(await runQueue(db, env())).toBe("done"); // not due yet: skipped
    expect(fakeVideos.uploads).toEqual([]);
    clock += 31_000;
    expect(await runQueue(db, env())).toBe("done");
    expect(fakeVideos.uploads).toEqual([file.id]);
    expect(await db.videoBlobs.count()).toBe(0);
  });

  it("Upload now retries at once", async () => {
    await attached();
    fakeVideos.storeFails = [403];
    await runQueue(db, env());
    expect(await uploadNow(db, env())).toBe("done");
    expect(fakeVideos.uploads).toHaveLength(1);
  });

  it("stops the run when the network drops, and keeps the rest", async () => {
    await attached();
    await attached();
    fakeVideos.storeFails = [0];
    expect(await runQueue(db, env())).toBe("failed");
    const rows = await db.videoBlobs.orderBy("queued_at").toArray();
    expect(rows.map((r) => r.attempts)).toEqual([1, 0]);
  });

  it("stops when the server is out of reach", async () => {
    await attached();
    await push(db);
    server.use(http.post("*/api/video-files/:id/upload-url", () => HttpResponse.error()));
    expect(await runQueue(db, env())).toBe("failed");
    expect((await db.videoBlobs.toArray())[0]).toMatchObject({ attempts: 1 });
  });

  it("waits when the file's row cannot reach the server yet", async () => {
    const { file } = await attached();
    fakeSync.failWith = 503;
    expect(await runQueue(db, env())).toBe("failed");
    expect(await db.videoBlobs.get(file.id)).toMatchObject({ attempts: 1, last_error: "the file's row is not synced yet" });
  });

  it("a store object that is not the declared video is retried", async () => {
    const { file } = await attached(8);
    await push(db);
    fakeSync.write("video_files", { ...fakeSync.get("video_files", file.id)!, size_bytes: 9 });
    expect(await runQueue(db, env())).toBe("failed");
    expect(await db.videoBlobs.get(file.id)).toMatchObject({ last_error: "api 422" });
    expect(fakeVideos.objects.has(file.id)).toBe(false);
  });

  it("an upload already done only needs completing", async () => {
    const { file } = await attached(8);
    await push(db);
    fakeVideos.objects.set(file.id, { size: 8, type: "video/mp4" });
    await runQueue(db, env());
    fakeVideos.uploads = [];
    // The phone lost the confirmation: the server says the upload is done.
    const pending = { id: file.id, blob: new Blob([new Uint8Array(8)]), queued_at: "x", attempts: 0, next_at: null, last_error: null };
    await db.videoFiles.update(file.id, { uploaded_at: null });
    await db.videoBlobs.put(pending);
    expect(await runQueue(db, env())).toBe("done");
    expect(fakeVideos.uploads).toEqual([]);
    expect(await db.videoBlobs.count()).toBe(0);
  });

  it("a signed URL refused as already uploaded goes straight to complete", async () => {
    const { file } = await attached(8);
    await push(db);
    fakeVideos.objects.set(file.id, { size: 8, type: "video/mp4" });
    server.use(http.post("*/api/video-files/:id/upload-url", () => HttpResponse.json({ detail: "x" }, { status: 409 })));
    expect(await runQueue(db, env())).toBe("done");
    expect(fakeVideos.uploads).toEqual([]);
    expect((await db.videoFiles.get(file.id))?.uploaded_at).not.toBeNull();
  });

  it("drops the copy of a file deleted here or on another device", async () => {
    const a = await attached();
    const b = await attached();
    await push(db);
    fakeSync.write("video_files", { ...fakeSync.get("video_files", a.file.id)!, deleted_at: "2026-03-02T19:00:00.000Z" });
    await db.videoFiles.update(b.file.id, { deleted_at: "2026-03-02T19:00:00.000Z" });
    expect(await runQueue(db, env())).toBe("done");
    expect(await db.videoBlobs.count()).toBe(0);
    expect(fakeVideos.uploads).toEqual([]);
  });

  it("keeps a file deleted here while its upload was in flight deleted", async () => {
    const { set, file } = await attached();
    const upload = fakeVideos.uploader;
    const e = env();
    e.upload = async (signed, blob, progress) => {
      await deleteSet(db, set.id, now());
      await upload(signed, blob, progress);
    };
    await runQueue(db, e);
    expect((await db.videoFiles.get(file.id))?.deleted_at).not.toBeNull();
    expect(await db.videoBlobs.count()).toBe(0);
  });

  it("records an unknown failure, and forgets a file deleted while it failed", async () => {
    const a = await attached();
    const b = await attached();
    const e = env();
    e.upload = async (signed) => {
      if (signed.url.endsWith(a.file.id)) throw "boom"; // not an Error
      await deleteSet(db, b.set.id, now());
      throw new UploadError(500);
    };
    expect(await runQueue(db, e)).toBe("failed");
    expect(await db.videoBlobs.get(a.file.id)).toMatchObject({ attempts: 1, last_error: "unknown" });
    expect(await db.videoBlobs.get(b.file.id)).toBeUndefined();
  });

  it("stops when signed out", async () => {
    await attached();
    await push(db);
    server.use(http.post("*/api/video-files/:id/upload-url", () => HttpResponse.json({ detail: "x" }, { status: 401 })));
    expect(await runQueue(db, env())).toBe("signed-out");
    expect((await db.videoBlobs.toArray())[0]).toMatchObject({ attempts: 0 });
  });

  it("never overlaps runs: a call during a run makes one more run", async () => {
    await attached();
    let release!: () => void;
    const gate = new Promise<void>((go) => (release = go));
    const e = env();
    const calls: string[] = [];
    e.upload = async (signed, blob, progress) => {
      calls.push(signed.url);
      await gate;
      await fakeVideos.uploader(signed, blob, progress);
    };
    const first = runQueue(db, e);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await attached();
    const second = runQueue(db, e);
    expect(second).toBe(first);
    release();
    await queueIdle(db);
    expect(await first).toBe("done");
    expect(calls).toHaveLength(2);
    expect(await db.videoBlobs.count()).toBe(0);
  });
});

describe("browserCanUpload", () => {
  it("reads the connection type and the pointer", () => {
    const nav = navigator as Navigator & { connection?: { type?: string } };
    const matches = { value: false };
    vi.stubGlobal("matchMedia", () => ({ matches: matches.value }));
    Object.defineProperty(nav, "connection", { value: { type: "cellular" }, configurable: true });
    expect(browserCanUpload(false)).toBe(false);
    expect(browserCanUpload(true)).toBe(true);
    Object.defineProperty(nav, "connection", { value: { type: "wifi" }, configurable: true });
    expect(browserCanUpload(false)).toBe(true);
    Object.defineProperty(nav, "connection", { value: undefined, configurable: true });
    expect(browserCanUpload(false)).toBe(false);
    matches.value = true;
    expect(browserCanUpload(false)).toBe(true);
    vi.unstubAllGlobals();
    expect(browserCanUpload(false)).toBe(false); // no matchMedia: count it as a phone
  });
});

describe("xhrUpload", () => {
  type Fake = {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: unknown;
    status: number;
    upload: { onprogress: ((e: Partial<ProgressEvent>) => void) | null };
    onload: (() => void) | null;
    onerror: (() => void) | null;
    onabort: (() => void) | null;
  };
  let sent: Fake[];

  beforeEach(() => {
    sent = [];
    vi.stubGlobal(
      "XMLHttpRequest",
      class {
        method = "";
        url = "";
        headers: Record<string, string> = {};
        body: unknown = null;
        status = 0;
        upload = { onprogress: null };
        onload = null;
        onerror = null;
        onabort = null;
        open(method: string, url: string) {
          this.method = method;
          this.url = url;
        }
        setRequestHeader(name: string, value: string) {
          this.headers[name] = value;
        }
        send(body: unknown) {
          this.body = body;
          sent.push(this as unknown as Fake);
        }
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const signed = { url: `${STORE}/put/f`, method: "PUT", headers: { "Content-Type": "video/mp4", "Content-Length": "3" }, expires_at: "" };

  it("PUTs the blob with the signed headers, reporting progress", async () => {
    const blob = new Blob([new Uint8Array(3)]);
    const progress: number[] = [];
    const done = xhrUpload(signed, blob, (f) => progress.push(f));
    const xhr = sent[0]!;
    expect([xhr.method, xhr.url, xhr.body]).toEqual(["PUT", `${STORE}/put/f`, blob]);
    expect(xhr.headers).toEqual({ "Content-Type": "video/mp4" }); // the browser sets the length
    xhr.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 4 });
    xhr.upload.onprogress!({ lengthComputable: false, loaded: 1, total: 0 });
    xhr.status = 200;
    xhr.onload!();
    await done;
    expect(progress).toEqual([0.25]);
  });

  it("rejects when the store refuses, or the network drops or aborts", async () => {
    const refused = xhrUpload(signed, new Blob([]), () => {});
    sent[0]!.status = 403;
    sent[0]!.onload!();
    await expect(refused).rejects.toEqual(new UploadError(403));
    const dropped = xhrUpload(signed, new Blob([]), () => {});
    sent[1]!.onerror!();
    await expect(dropped).rejects.toMatchObject({ status: 0, message: "network" });
    const aborted = xhrUpload(signed, new Blob([]), () => {});
    sent[2]!.onabort!();
    await expect(aborted).rejects.toMatchObject({ status: 0 });
  });
});
