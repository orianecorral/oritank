/**
 * The Lift Video routes of the fake backend (#40), on top of `fakeSync`'s tables: presigned
 * upload links, `complete` checking what the fake store holds, and view links. The store is a
 * map the tests' uploader writes to, standing in for R2.
 */
import { HttpResponse, http } from "msw";
import type { SignedRequest, Uploader } from "../videos/queue";
import { UploadError } from "../videos/queue";
import { fakeSync } from "./fakeSync";

export const STORE = "https://store.example.com";

export const fakeVideos = {
  /** Object key → bytes stored and their type. */
  objects: new Map<string, { size: number; type: string }>(),
  /** Every upload the fake store took, as file ids. */
  uploads: [] as string[],
  /** The store refuses the next uploads with this status (0: the network drops). */
  storeFails: [] as number[],
  views: 0,
  reset() {
    this.objects = new Map();
    this.uploads = [];
    this.storeFails = [];
    this.views = 0;
  },
  /** An uploader that writes to the fake store, reporting progress in two steps. */
  uploader: (async (signed: SignedRequest, blob: Blob, onProgress: (f: number) => void) => {
    const fail = fakeVideos.storeFails.shift();
    if (fail !== undefined) throw new UploadError(fail);
    onProgress(0.5);
    const id = signed.url.slice(`${STORE}/put/`.length);
    fakeVideos.objects.set(id, { size: blob.size, type: signed.headers["Content-Type"] ?? "" });
    fakeVideos.uploads.push(id);
    onProgress(1);
  }) as Uploader,
};

const notFound = () => HttpResponse.json({ detail: "Not found" }, { status: 404 });
const conflict = (detail: string) => HttpResponse.json({ detail }, { status: 409 });
const liveRow = (table: string, id: string) => {
  const row = fakeSync.get(table, id);
  return row && row.deleted_at === null ? row : undefined;
};
const inTenMinutes = () => new Date(Date.now() + 600_000).toISOString();
const plain = (row: Record<string, unknown>) => {
  const { deleted_at, ...rest } = row;
  void deleted_at;
  return rest;
};

export const videoHandlers = [
  http.post("*/api/video-files/:id/upload-url", ({ params }) => {
    const file = liveRow("video_files", String(params.id));
    if (!file) return notFound();
    if (file.uploaded_at) return conflict("already uploaded");
    return HttpResponse.json({
      url: `${STORE}/put/${file.id}`,
      method: "PUT",
      headers: { "Content-Type": String(file.content_type) },
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    });
  }),
  http.post("*/api/video-files/:id/complete", ({ params }) => {
    const file = liveRow("video_files", String(params.id));
    if (!file) return notFound();
    if (file.uploaded_at) return HttpResponse.json(plain(file));
    const object = fakeVideos.objects.get(file.id);
    if (!object) return conflict("nothing uploaded yet");
    if (object.size !== file.size_bytes || object.type !== file.content_type) {
      fakeVideos.objects.delete(file.id);
      return HttpResponse.json({ detail: "the stored file is not the declared video" }, { status: 422 });
    }
    const at = new Date().toISOString();
    const row = { ...file, uploaded_at: at, updated_at: at };
    fakeSync.write("video_files", row);
    return HttpResponse.json(plain(row));
  }),
  http.get("*/api/lift-videos/:id/view", ({ params }) => {
    const clip = liveRow("lift_videos", String(params.id));
    const file = clip && liveRow("video_files", String(clip.file_id));
    if (!clip || !file) return notFound();
    if (!file.uploaded_at) return conflict("not uploaded yet");
    fakeVideos.views++;
    return HttpResponse.json({
      url: `${STORE}/get/${file.id}?n=${fakeVideos.views}`,
      method: "GET",
      headers: {},
      expires_at: inTenMinutes(),
      content_type: file.content_type,
      trim_start_s: clip.trim_start_s,
      trim_end_s: clip.trim_end_s,
    });
  }),
];
