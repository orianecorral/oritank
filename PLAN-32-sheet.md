# Plan: Exercise Sheet with openly licensed media (issue #32)

**Goal:** tapping an Exercise opens its Exercise Sheet: the Exercise Schema with its licence, author and source, primary and secondary muscles, steps, common mistakes, and a Ruleset slot for Competition Lifts. The media comes from a hand-checked mapping that a pipeline resolves against wger and Wikimedia Commons, keeping only open licences.

## Source facts (fetched 2026-12-10, not from memory)

- **wger `/api/v2/license/`** lists 5 licences: 1 CC-BY-SA 3, 2 CC-BY-SA 4, 3 CC0 (url `http://creativecommons.org/publicdomain/zero/1.0/`), 4 CC-BY 4 and 5 ODbL. The pipeline identifies a licence by its **URL**, not by the numeric id.
- **wger `/api/v2/exerciseimage/`** has 402 items, with fields `id, exercise, image, thumbnails{small,medium}, style, license, license_author, license_author_url, license_object_url, license_derivative_source_url, author_history, is_ai_generated`.
  - By licence: 308 CC BY-SA 4, 88 CC BY-SA 3, 6 CC0.
  - 104 have an **empty `license_author`**, and 6 credit `yuhonas/free-exercise-db`.
- **wger `/api/v2/video/`** has 178 items, all CC BY-SA 4 and 1920×1080 H.264 (4–30 MB). Fields: `id, exercise, video, size, width, height, license, license_author…`. Every file is on `https://wger.de/media/…`.
- **Coverage:**
  - Pull-ups 475: image 323 and video 244.
  - Chin Up 152: Everkinetic drawings 73 and 75, CC BY-SA 3.
  - Dips 194: image 211, videos 64, 239 and 240.
  - Squats 615: videos 145, 146, 147 and 177.
  - Front squat 257 has drawings and videos.
  - Muscle up, front lever and paused squat have **no** media.
- **Commons** (`imageinfo` + `extmetadata`):
  - `Agachamento.gif` (squat) is CC BY-SA 4.0, by PDI Student.
  - `Muscle-up.gif` and `Weighted, wide-grip pullup video.gif` are **Public domain** (`License: pd`), not CC0, by Extremistpullup.

## Design

- **Hand-checked mapping:** `backend/src/oritank/catalog/seed/media_map.json`. It is keyed by the catalog key (`oritank:<slug>` or `exds:<dataset id>`, the same keys the deterministic ids come from). Each entry is an ordered list of `{"wger_video": id}`, `{"wger_image": id}` or `{"commons": "File:…"}`, plus a `checked` note.
- **Pipeline:**
  - The pure function `oritank.catalog.media.resolve_media(...)` takes the mapping plus the wger licences, images and videos and the Commons pages, and returns the resolved media seed.
  - `scripts/build_media.py` fetches those (paged, over https) and writes `seed/media.json`, which is committed.
  - **It refuses to write anything** if any mapped item:
    - has a licence other than CC BY-SA 3.0/4.0 or CC0 1.0;
    - credits free-exercise-db (author or author history);
    - has no author;
    - has a URL that is not https on an allow-listed host (`wger.de`, `upload.wikimedia.org`);
    - is missing from the API.
- **Resolved item:**
  - `kind` image|video
  - `url`
  - `thumb_url` (wger thumbnails)
  - `licence` (SPDX-like code, e.g. `CC-BY-SA-4.0`)
  - `licence_url` (https)
  - `author`
  - `source_url` (the wger exercise page or the Commons file page)
  - `provider` wger|commons
- **Storage:**
  - Migration `0004_exercise_media` (rev `0004_media`, revises `0003_workouts` after the rebase onto #29) adds the shared table `exercise_media` and `exercises.mistakes` JSONB.
  - `oritank seed-catalog` also loads `media.json` (idempotent, replace per exercise), re-checking the allow-list and licence.
  - The media version goes into `catalog_meta` and into the catalog ETag.
- **API:** each exercise in `GET /api/catalog` gains `media: [...]` and `mistakes: {en, fr}`.
- **Phone:**
  - No Dexie index changes, so no `version(3)`; the new fields ride along on `catalogExercises` rows, and the ETag change refreshes old caches.
  - `schemaFor(exercise, byId)` returns the Exercise's own media, else its parent's, else none.
  - `isAllowedMediaUrl` repeats the https host allow-list before anything is rendered.
- **UI:**
  - `/exercises/:id` → `ExerciseSheet`.
  - Exercises rows become links.
  - The exported `SchemaThumb({exerciseId})` is for the Workout block, which #29 or whichever branch merges second wires in.
  - Every media item shows its licence (linked), author and source (linked).
  - Competition Lifts show an empty Ruleset criteria slot (the text is #38).
- **Common mistakes:** our own en/fr text, a `mistakes` field in `oritank_entries.json` flowing through `build_seed`. It starts with the 5 Competition Lifts.

## Steps (each: failing test first, then code, commit when green)

1. [x] **`catalog/media.py` licence + URL rules.** Tests with invented fixtures:
   - CC BY 4, ODbL and an unknown licence are rejected;
   - CC0 is accepted, with its http licence URL normalised to https;
   - a free-exercise-db author (also only in `author_history`) is rejected;
   - an empty author is rejected;
   - an http or off-list host is rejected;
   - a missing id is reported;
   - all errors are reported together;
   - Commons `License` codes are mapped and HTML Artist text is stripped.
2. [x] **`scripts/build_media.py`** (thin network wrapper, `# pragma: no cover` on the fetch) + **`media_map.json`** + generated **`media.json`**. Test: the committed `media.json` re-validates, and every key in `media_map.json` exists in `catalog.json`.
3. [x] **Mistakes text** in `oritank_entries.json` → `build_seed` passes `mistakes` through (only when present). Test: the fixture's own entry carries mistakes; every Competition Lift in the committed seed has en and fr mistakes.
4. [x] **Migration 0003 + models.** Test: the drift check stays empty and the upgrade/downgrade round trip works.
5. [x] **Seeding media + mistakes.** Tests:
   - it is idempotent;
   - a changed item is replaced;
   - an unknown exercise key fails;
   - a bad URL or licence in `media.json` fails at seed time;
   - the media version is in meta.
6. [x] **API.** Tests: `media` and `mistakes` are in the response, in order; the ETag changes when the media version changes.
7. [x] **Frontend `media.ts`.** Tests:
   - the allow-list (https only, exact hosts, no userinfo tricks);
   - `schemaFor`: own media, then the parent's, then none;
   - unsafe items are dropped.
8. [x] **`ExerciseSheet` + route.** Tests:
   - it renders muscles, steps and mistakes in fr/en;
   - a video or image shows the licence, author and source;
   - a Variation shows its parent's Schema;
   - no media means no Schema section;
   - a Competition Lift shows the Ruleset slot;
   - an unknown id shows "not found";
   - it works offline from Dexie.
9. [x] **`SchemaThumb`** + Exercises rows → links. Tests: the thumb links to the Sheet and renders nothing without media; tapping a row navigates.
10. [x] **Offline media**, according to the answer to decision M1.
11. [x] **READMEs:** how to rebuild `media.json`, and the licence rules.

## Decisions (answered by the user, 2026-12-11)

- **M1. Hot-link, and cache images.** Media load from `wger.de` and `upload.wikimedia.org` only: an https allow-list enforced on the server (pipeline and seeding) and in the client. The service worker caches images cache-first for those two hosts with bounded entries and age (`request.destination === "image"` only, so videos never enter it). wger sends no CORS headers, so cached images are opaque responses whose size cannot be read: the bound is the entry count, a max age, and purge-on-quota. Videos (4–30 MB) stream online only; offline the Sheet says the video needs a connection. No third-party media file is committed.
- **M2. Mapping files** as planned: `catalog/seed/media_map.json` (hand-checked input) → `media.json` (resolved output), both committed, keyed by catalog key.
- **M3. Storage** as planned: shared `exercise_media` table + `exercises.mistakes` JSONB in migration `0004_exercise_media` (rev `0004_media`, revises `0003_workouts`).
- **M4. Public domain is allowed** alongside CC BY-SA 3.0/4.0 and CC0 1.0 (code `PD`, licence link to Commons' public-domain help page). Each Commons file is still checked by hand, with licence, author and source shown. Everything else is rejected by the pipeline, with tests.

## Notes from the build (fetched 2026-12-11)

- wger licence URLs carry `deed.en` and CC0's is `http://`; the pipeline normalises scheme, `deed.*` and trailing slash before matching.
- Commons `imageinfo` URLs carry `utm_*` query strings; the pipeline drops query and fragment.
- wger media have no CORS headers; `upload.wikimedia.org` sends `access-control-allow-origin: *`.
- Visually checked: wger image 323 (pull-up), 73 (chin-up hang), 211 (dips) match their Exercises.
- `Agachamento.gif` is 7 MB; it stays, but the wger squat video follows it.
