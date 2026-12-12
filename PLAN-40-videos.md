# PLAN — #40 Lift Videos: attach, trim, queue, private storage

**Goal:** the Athlete attaches up to 2 trimmed Lift Videos to each logged set, the phone uploads
the originals from a queue on Wi-Fi only (with an **Upload now** override) straight to private
storage, and the videos play back only through short-lived links the server signs after an
ownership check.

## Model (decisions V1–V5 below)

- **`video_files`**: one uploaded original. Owned + synced + pulled. `content_type`, `size_bytes`,
  `recorded_at` (the file's time, used to suggest a set), `uploaded_at` (null until the server
  has checked the object). The object key is **derived on the server**:
  `athletes/<athlete uuid>/videos/<file uuid>`, never taken from the client (no path traversal).
- **`lift_videos`**: one clip of a file attached to one set. Owned + synced + pulled.
  `file_id`, `set_id` (a `workout_sets` row; an Attempt will be a set of a Competition Workout),
  `trim_start_s`, `trim_end_s` (≤ 60 s apart), `angle` (side/front/back/other, default side),
  `rep_calls` (optional JSON list of `{rep, call: rep|no_rep, rule}`).
  Exercise, load, reps, date and "is an Attempt" are read from the set at query time, so a
  corrected typo on the set is not frozen into a stale copy.
- At most **2 live clips per set** (409 on a third). Trim is metadata; the original is never
  re-encoded. Parts of one original can go to different sets and share one upload.

## Storage

`oritank.videos.storage.VideoStorage` (protocol): `upload_url(key, content_type, size)`,
`view_url(key)`, `head(key)`, `read_head(key, n)`, `delete(key)`.
- `S3Storage` (botocore, any S3-compatible store; R2 in production): presigned PUT with
  `Content-Type` and `Content-Length` signed, presigned GET. Credentials only from env
  (`ORITANK_S3_*`). The bucket stays private; R2 needs a CORS rule for PUT/GET from the app origin
  (documented, not code).
- `LocalStorage` (dev and tests): files under `ORITANK_VIDEO_LOCAL_DIR`, URLs point at
  `/api/video-blobs/<key>?op=&exp=&sig=` with an HMAC signature (`ORITANK_VIDEO_SIGNING_KEY`);
  the route checks the signature, expiry, op, key shape, content type and size cap.

## API (`api/videos.py`)

- `PUT`/`DELETE /api/video-files/{id}`, `PUT`/`DELETE /api/lift-videos/{id}`: the usual sync rules
  (`oritank.workouts.sync`). Content type allow-list (mp4, quicktime, webm), size 1 B–500 MiB,
  trim 0 ≤ start < end, end − start ≤ 60 s, angle enum, rep_calls bounded.
- `POST /api/video-files/{id}/upload-url` → `{url, method, headers, expires_at}`; 409 once uploaded.
- `POST /api/video-files/{id}/complete` → HEAD the object: size and type must match the row and the
  first bytes must look like MP4/QuickTime (`ftyp`) or WebM (EBML); otherwise the object is
  deleted and 422. Sets `uploaded_at`.
- `GET /api/lift-videos/{id}/view` → `{url, expires_at, trim_start_s, trim_end_s}`; 404 for another
  Athlete's clip, a tombstoned one, or a file not uploaded yet (409).
- Deletes cascade: deleting a set, block or Workout tombstones its clips; deleting a clip or set
  tombstones a file left with no live clip and deletes its object (after commit, best effort).
  `oritank purge-videos` deletes the objects of tombstoned files that are still stored (retry path).
- Both tables appended at the END of `SYNCED` (`video_files` then `lift_videos`), migration
  `0008_lift_videos` (revises `0007_programs`) with `track_ddl`.

## Phone (`src/videos/`)

- Dexie `version(6)`: `videoFiles`, `liftVideos` (synced), `videoBlobs` (local originals waiting
  to upload: id → Blob, attempts, last error).
- `repo.ts`: the only writer (attach, edit angle/calls, delete; outbox in the same transaction;
  deleting a set/Workout through `workouts/repo` tombstones its clips).
- `logic.ts`: `suggestSet(sets, recordedAt)` (closest ✓ time), trim validation and the 60 s split,
  `canUploadNow(connection, override)` (Wi-Fi/ethernet yes, cellular no, unknown: yes on a desktop
  pointer, no on touch).
- `queue.ts`: runs on app open / `online` / after attach, one file at a time: make sure the
  `video_files` row is pushed, get an upload URL, PUT with XHR progress, `complete`, then delete
  the local Blob. Retries with backoff; survives restarts because the queue is Dexie.
- UI: 🎥 button on each set row (empty / filled; tap plays, long list → attach), attach sheet
  (file picker `accept="video/*"`, suggested set, trim start/end on a `<video>`, angle chips,
  optional rep calls, first-use filming tip), player (signed URL, `#t=start,end`, refetch on
  error), the header sync icon counts queued videos, "uploading n/m", and **Upload now**.
- All text in `fr.json` / `en.json`.

## Steps (each: failing test first, then code, commit when green)

1. [x] Settings + storage protocol, `LocalStorage` (sign/verify, key shape) — `test_video_storage.py`.
2. [x] `S3Storage` presign + head/delete via botocore Stubber — `test_video_storage.py`.
3. [x] Models + migration `0008_lift_videos` + sync registry — `test_videos_db.py`, sync pull test.
4. [x] PUT/DELETE routes, validation, 2-per-set cap, cross-athlete 404 — `test_videos_api.py`.
5. [x] upload-url / complete / view, local blob route — `test_videos_api.py`.
6. [x] Cascades from set/block/Workout delete, object deletion, `purge-videos` — `test_videos_api.py`.
7. [x] Dexie v6, types, registry entries — `db/local.test.ts`, `sync.test.ts`.
8. [x] `videos/logic.ts` — `logic.test.ts`.
9. [x] `videos/repo.ts` + set/Workout delete cascade on the phone — `repo.test.ts`.
10. [x] `videos/queue.ts` (Wi-Fi rule, override, retries, restart, local delete) — `queue.test.ts`.
11. [ ] UI: 🎥 button, attach sheet, player, queue status — component tests.
12. [ ] Security pass, coverage pass, READMEs, PR.

## Hard-to-reverse decisions (asked)

- **V1 storage:** S3-compatible interface (R2 in prod) + local-disk backend for dev/tests.
- **V2 model:** one upload per original (`video_files`) + clips with trim metadata, no re-encode.
- **V3 upload:** single presigned PUT ≤ 500 MiB, signed type and length, whole-file retry, server
  check on complete.
- **V4 link lifetimes:** view 10 min (player refetches on expiry), upload 1 h.
- **V5 (not asked, follows the spec):** a clip links to a `workout_sets` row.
