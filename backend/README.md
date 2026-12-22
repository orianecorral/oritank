# oritank backend

FastAPI + SQLAlchemy 2 + Alembic + PostgreSQL. Python 3.12, managed with [uv](https://docs.astral.sh/uv/).

## Run the tests

```sh
uv sync
uv run pytest
```

No database setup is needed: when `TEST_DATABASE_URL` is unset, the tests start an embedded
Postgres with [pgserver](https://pypi.org/project/pgserver/) (no Docker, no admin rights).
CI sets `TEST_DATABASE_URL` to a Postgres service instead.

## Run the API locally

```sh
uv run oritank dev-db            # starts an embedded Postgres in .devdb/ and prints its URL
# put the printed ORITANK_DATABASE_URL=... line in backend/.env
uv run oritank migrate           # tables and the shared Exercise Catalog, as each deployment does
uv run oritank create-account --email you@example.com
ORITANK_COOKIE_SECURE=false uv run uvicorn oritank.main:app --reload   # API under http://127.0.0.1:8000/api
```

The first Account is created with `oritank create-account` and is the owner's: from Settings it invites
others, who each create their own. "Essayer sans compte" on the login page opens a guest Account on
invented training ([demo.py](src/oritank/demo.py)), erased after a day or on leaving.

## Settings

Environment variables, prefixed `ORITANK_` (or a `.env` file):

| Variable | Default | |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql+psycopg://postgres@127.0.0.1:5432/oritank` | |
| `SESSION_DAYS` | `90` | sliding expiry of a signed-in device |
| `COOKIE_SECURE` | `true` | set `false` only for plain-HTTP local development |
| `LOGIN_MAX_FAILURES` / `LOGIN_WINDOW_MINUTES` | `10` / `15` | per-email sign-in lockout |
| `PUBLIC_URL` | empty | the app's address, used in reset links |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | empty, `465` | where password reset e-mails go out; without them (or `PUBLIC_URL`) resets answer 503 |
| `RESET_MINUTES` / `RESET_MAX_PER_HOUR` | `30` / `3` | lifetime of a reset link, and how many an Account may ask for |
| `VIDEO_STORAGE` | `local` | `local` (disk, dev and tests) or `s3` (private S3-compatible bucket, R2 in production) |
| `VIDEO_LOCAL_DIR` | `.videos` | where the local store keeps Lift Videos |
| `VIDEO_SIGNING_KEY` | empty | signs the local store's links; empty means a random key per process |
| `VIDEO_VIEW_SECONDS` / `VIDEO_UPLOAD_SECONDS` | `600` / `3600` | lifetime of a view link and an upload link |
| `S3_ENDPOINT_URL`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` | empty, `auto` | the bucket, with `VIDEO_STORAGE=s3`; credentials only from the environment |

## Data conventions

- **Account ≠ Athlete.** The Account is the login; the Athlete holds the training. v1 has one
  Athlete per Account, but nothing assumes there is only one Account.
- **Owned tables** mix in `SyncMixin` (UUID id the phone can generate, `created_at`,
  `updated_at`, `deleted_at` tombstone) and `OwnedMixin` (`athlete_id`). Read them only through
  `oritank.ownership.scoped` / `get_owned`, which filter by the signed-in Athlete and hide
  tombstones. Another Athlete's row is a 404, never a 403. **Every owned table needs a
  cross-athlete test.**
- **Shared tables** (Rulesets, media mapping) have no `athlete_id` and are read-only for
  athletes. Personal changes to shared rows go in owned override tables.
- **`exercises` is the one table that is shared *or* owned per row** (decision C1): the seeded
  catalog has `athlete_id` NULL, an Athlete's custom Exercises carry their `athlete_id`, so
  logged sets always point at one table. `oritank.catalog.queries.visible_exercises` is the
  read filter. `exercise_aliases` follows the same rule (shared or learned per Athlete).
- **The personal layer** (`oritank.catalog.personal`, issue #27). Edits of a shared Exercise go
  to the owned `exercise_overrides` (one row per Athlete and Exercise, NULL = shared value); an
  Athlete's own Exercises are edited in place. An own Variation lists the fields it still takes
  from its parent in `exercises.inherits`. `effective_catalog()` applies all of it and is what
  `GET /api/catalog` serves; anything that reads the catalog for an Athlete uses it.
- **Merge into…** writes a flat redirect row in the owned `exercise_merges`; sets and Aliases keep
  their ids. **Every write that takes an exercise id stores `personal.resolve(...)`, and every
  history or PR query selects sets with `exercise_id IN personal.history_ids(...)`**, so sets
  logged before the merge, or queued offline under the old id, count for the kept Exercise.
- **The Alias matcher** (`oritank.catalog.matcher`) is the one way an import turns a written
  name into an Exercise. Feed it `personal.match_entries()` (or call `POST /api/exercises/match`).
  Only an `exact` result may be applied without asking; `candidates` go to the review screen,
  and confirming one calls `POST /api/exercises/aliases`.
- The catalog ETag covers overrides, merges, Athlete Aliases and a response `FORMAT`; bump
  `FORMAT` in `api/catalog.py` whenever an Exercise's JSON shape changes.
- Seeded Exercises have deterministic UUIDs (v5 of `exds:<dataset id>` or `oritank:<slug>`).
  Reseeding never deletes: a row dropped from the seed is set `hidden`, because sets may
  point at it.
- Loads are always stored in kg.

## Logging API (Workouts, blocks, sets, Weigh-ins)

The phone writes to Dexie first; these per-row routes are what sync (#31) sends.

- `PUT /api/workouts|workout-blocks|workout-sets|weigh-ins/{uuid}` is an idempotent upsert
  by the client's UUID. The body carries the client's `updated_at`: **the latest edit wins
  per row**; an older (or equal) one is ignored and the stored row comes back with 200. A
  future `updated_at` is clamped to the server's now, so a fast phone clock cannot win forever.
- `DELETE` sets the tombstone and cascades (a Workout's blocks and sets, a block's sets).
  Deletes stick: a PUT to a tombstoned row is a 404, a repeated DELETE is a 204.
- `GET /api/workouts` (newest first, `?limit=`), `GET /api/workouts/{id}` (blocks and sets
  nested), `GET /api/weigh-ins` (newest first).
- Every parent must be the Athlete's own and every Exercise visible to them
  (`visible_exercises`), or it is a 404. A set's `exercise_id` must be its block's.
- A unilateral set is two `workout_sets` rows at the same `position`, `side` left and right.
  `training_math.pair_sides` folds a pair into its weaker side before PRs and e1RM.
- `bodyweight_kg` on a set is a snapshot of the latest Weigh-in taken at the ✓, for weighted
  bodyweight and assisted Exercises; later Weigh-ins never change it.
- A block is always one Exercise. A Superset or an EMOM (#30) is a group of blocks sharing a
  `group_id`, `kind` "superset" or "emom"; an EMOM block also carries `emom_minutes` (1–120).
  A lone block has `kind` "exercise" and no group. Minute *m* of an EMOM of *k* blocks is block
  `(m − 1) mod k`, set `position` `(m − 1) // k`; every minute's rows exist from the start.
- A Drop Set is one row per load step at the same `position` and `side`: `set_type` "drop",
  `drop_step` 0–19. Only step 0 counts for PRs and e1RM. An EMOM minute is done (`done_at`),
  `missed`, or blank (neither); a row cannot be both done and missed.
- The shared rules live in `oritank.workouts.sync`; reuse them for new synced tables.

## Sync pull (`GET /api/sync/changes`, issue #31)

The phone pushes rows through the routes above and pulls what changed elsewhere (the desktop,
another device, a set whose Exercise the server resolved after a merge) through one route.

- Each pulled table carries `sync_xid`: a Postgres trigger stamps every insert and update
  (tombstones included) with the writing transaction's id. Code never sets it.
- The cursor is opaque. The final one (`s.<xid>`) holds the pull's snapshot `xmin`, so the next
  pull asks for `sync_xid >= xmin` and a row that committed late is never skipped. Rows may come
  twice; the phone applies them idempotently. No client clock is involved.
- No cursor means a full pull of live rows. With a cursor, tombstones come too.
- Paged by `(sync_xid, id)` over the tables in registry order, at most `limit` rows a page
  (default 1000, max 5000). Keep calling with the returned cursor while `more` is true.
- Only the signed-in Athlete's rows, whatever the cursor says. A malformed cursor is a 422.
- **A new synced table** (for example a Program table) joins in three places: `PulledMixin` on its
  model, one `SyncedTable(...)` entry in `oritank.api.sync.SYNCED` (parents before children), and
  `oritank.changes.track_ddl("<table>")` in its migration (`untrack_ddl` to downgrade). Its
  PUT/DELETE routes reuse `oritank.workouts.sync`.
- The catalog's personal tables (overrides, merges, custom Exercises, Aliases) are not in the
  pull: they stay online-only writes and reach the phone through the catalog ETag.
- Tests for the pull use their own database (`tests/test_sync_api.py`), where every request
  commits, because the usual fixture runs a whole test in one transaction (one xid).
## Programs API (Programs, Weeks, Sessions, Prescriptions, Reference Maxes)

Planned training (`oritank.programs`, `api/programs.py`) follows the logging rules above:
per-row idempotent PUT by client UUID where the latest edit wins, tombstoning DELETE.

- `PUT`/`DELETE /api/programs|program-weeks|program-sessions|prescriptions|attempt-plans/{uuid}`.
  Deletes cascade down: Program → Weeks → Sessions → Prescriptions, and Program → Attempt Plans.
- `GET /api/programs` (newest first) and `GET /api/programs/{id}` (Weeks, Sessions,
  Prescriptions and Attempt Plans nested, in `position` order).
- **One active Program:** a PUT with `active: true` clears `active` on the Athlete's other
  Programs whose last edit is older than it.
- **Intensity columns are independent** (decision D2): `percent_min/max`, `rpe_min/max` and
  `load_kg`; an explicit kg wins over the % on the phone. A range's top needs its bottom and
  may not be below it (422).
- **Reference Maxes** (`PUT`/`DELETE /api/reference-maxes/{uuid}`, `GET /api/reference-maxes`):
  one live row per Athlete and Exercise, in the Exercise's load semantics (added kg for weighted
  bodyweight). A PUT with a new id for an Exercise that already has one follows
  latest-edit-wins: a newer body tombstones the old row, an older one gets the stored row back.
  The GET resolves merges and keeps the newest row per kept Exercise. The server never sets
  a Reference Max or any load on its own.
- Prescriptions, Attempt Plans and Reference Maxes store `personal.resolve(...)` of their
  Exercise, which must be visible to the Athlete.
- `workouts.session_id` and `workout_blocks.prescription_id` link a Workout to the Session it
  follows. Both must be the Athlete's own row (404 otherwise); a tombstoned one is accepted,
  so a Workout queued offline still syncs after its Session was deleted elsewhere.
- **Competitions (#39, decisions C1–C4).** A Competition is a Workout with `ruleset`
  (`"final_rep"` or `"fnsl"`, the allow-list `oritank.rulesets.RULESETS`, kept in step with
  `shared/rulesets/rulesets.json` by a test), `competition_name` (≤ 120), `competition_date`
  and `weigh_in_kg`: all four or none (422). `program_id` names the Program whose Attempt Plan
  it shows, only on a Competition, and follows the `session_id` rules (own row or 404,
  tombstoned accepted). An Attempt is a set with `set_type` "attempt", `position` 0–2, one
  rep, no side, step or missed minute, judged by `attempt_result` "good" / "no" (null until
  judged; only an Attempt is judged). Attempts live only in a Competition's lone Exercise
  block. `training_math.competition_total` sums each lift slot's best Good Lift, and only
  when every slot has one. The Ruleset criteria lists stay empty until #38 fills them.
- A 422 lists where and why, never the input (a non-finite number cannot be encoded).
- All six tables are in the sync pull (`PulledMixin`, `track_ddl` in `0007_programs`). They are
  appended to `SYNCED` after the logging tables, so a page cursor taken before this migration
  still names the same table.

## Program Import (#34)

`POST /api/programs/import?filename=…` takes the raw .xlsx as the body (no multipart) and
returns a draft (`program`, `weeks`, `attempts`), every unreadable cell as an `issue` with its
sheet, row and column, and the Alias matcher's result for each distinct Exercise name. It
**writes and stores nothing**; the phone creates the rows. The reader (`oritank.programs.importer`)
classifies sheets by their header row, never by position; the cell grammar is
`oritank.programs.grammar`. Formula cells are flagged, never evaluated (decision I4).

Safety, before openpyxl reads anything: the body is capped at 2 MiB while streaming (413);
the zip is checked for member count, total and per-member uncompressed size and ratio,
encrypted members, and any XML part holding a `DOCTYPE`/`ENTITY` declaration or a NUL byte
(a UTF-16/32 part would hide one); `defusedxml` is installed so openpyxl parses with it;
sheets, rows and columns are bounded. A refused file is a 422 with a `code`
(`not_xlsx`, `too_large`, `xml_entities`), never a 500. Tests build their workbooks with
openpyxl (`tests/import_fixtures.py`) from invented values.

## Exports (#35)

Three downloads, each built on the server with openpyxl for the request and never stored
(decision E1); each answers with `Content-Disposition: attachment` and `Cache-Control: no-store`.

- `GET /api/programs/{id}/export`: one of the Athlete's live Programs in the standard oritank
  template (`oritank.programs.exporter`). Program Import reads it back as the same Program:
  the writer emits only what the importer reads, and `PLAN-35-exports.md` holds the contract.
  The grammar grew for it, additively (decision E2): `(superset X)` labels, `S x R+` (AMRAP
  with a minimum), `S séries` (sets with no reps), EMOM rep ranges and `@`, `Lundi · Name` /
  `Jour N` day cells, and a Week row with no Session. Another Athlete's or a deleted Program
  is a 404.
- `GET /api/programs/template`: the blank template, the same writer over an invented example
  Week, with a `Règles` sheet explaining every column and spelling (decision E4). It imports
  cleanly.
- `GET /api/exports/training` (`oritank.training_export`): a `Journal` sheet (every ticked set,
  oldest first, dated in the Athlete's timezone, Exercises followed through merges, Competition
  Attempts included) and a `Records` sheet (Reference Max, e1RM, best load for 1–10 reps and the
  Competition PR, through `training_math` with the phone's rules).

Safety: every query is scoped to the signed-in Athlete. Text cells are always stored as text,
never formulas, and a text starting with `=`, `+`, `-` or `@` gets Excel's quote prefix, so it
stays text when the cell is edited and is read back unchanged (decision E3). The filename drops
path, control and quote characters.

## Hevy history import (#37)

The Athlete's Hevy workouts come in as one JSON file in Hevy's API shape, saved through their
Claude Hevy connector. oritank never calls Hevy. `oritank.hevy.schema` documents the accepted
shapes: `{"workouts": [...], "exercise_templates": [...]}` (one connector page), a bare list of
workouts, or a list of pages. Unknown keys are ignored; known keys are type-checked (numbers
strictly) and every list and string is bounded.

- `POST /api/hevy/preview` with `{"export": <file>}` **writes nothing**. It returns the counts
  (new and already imported), each new Exercise title with Hevy's type and the load kind it
  suggests, the Alias matcher's result per title, the report of what will not be imported, and
  the import's Weigh-in if one exists.
- `POST /api/hevy/import` with `{"export", "resolutions": {title: exercise_id}, "bodyweight_kg"}`
  writes the new Workouts, blocks, sets and the Weigh-in in one transaction. The phone pulls
  them through sync. Every resolution must be visible to the Athlete (404) and is stored as
  `personal.resolve(...)`.
- **Re-running** (decision H2): every row id is a UUIDv5 of the Athlete and the Hevy workout
  id (`oritank.hevy.writer`). A Workout id that already exists, live or tombstoned, is skipped,
  so a re-run adds nothing and a deleted import stays deleted. Imported rows carry no mark.
- **Mapping** (`oritank.hevy.mapping`, pure): `warmup` → warm-up; `normal` and `failure` →
  working. A run of `dropset` rows plus the set before them is one Drop Set. A `superset_id`
  shared by two or more exercises is one Superset, a round per set position. `weight_kg` is
  kept as `load_kg`; the Exercise's load kind says whether it is bar, added or assistance kg.
  Timed sets keep `duration_s`; distance sets, empty sets, out-of-range sets, routines and
  duplicate workouts are skipped and reported. `done_at` is the workout's end.
- **Notes** (decision H3): the title, description, exercise notes and "to failure" marks are
  the Workout note, in the Athlete's language, cut at 2000 characters (reported).
- **Bodyweight:** asked once. It becomes one Weigh-in dated the earliest imported day (in the
  Athlete's timezone) and the `bodyweight_kg` snapshot of weighted bodyweight and assisted
  sets. A later run reuses it and moves its date back for older workouts.
- **Safety:** JSON only (415), the body capped at 10 MiB while streaming (413), at most 500
  distinct titles, nesting and non-finite numbers refused. A refusal is a 4xx with a `code`
  (`not_json`, `too_large`, `invalid_body`, `invalid_export` with where but never the input,
  `no_workouts`, `too_many_exercises`, `unresolved_exercise`, `bodyweight_required`, `busy`).
  The file lives in memory for the request only. Tests use the invented
  `tests/fixtures/hevy_export.json`: never commit real Hevy data or Hevy library entries.

## Lift Videos (#40)

A Lift Video is a clip of an uploaded original attached to one logged set. `video_files` holds
one original (type, size, recorded time, `uploaded_at` once checked) and `lift_videos` holds a
clip (`file_id`, `set_id`, `trim_start_s`/`trim_end_s` at most 60 s apart, angle, optional rep
calls). Trimming is metadata: the original is uploaded once and never re-encoded. A set holds
at most 2 live clips. Both tables sync like the logging rows.

- `POST /api/video-files/{id}/upload-url` signs a single PUT (type and length signed, at most
  500 MiB, 1 hour). The object key is `athletes/<athlete>/videos/<file>`, built on the server.
- `POST /api/video-files/{id}/complete` HEADs the object: size and type must match the row and
  the first bytes must be an MP4/QuickTime `ftyp` box or a WebM EBML header. Otherwise the
  object is deleted and the call is a 422.
- `GET /api/lift-videos/{id}/view` signs a 10-minute GET after the ownership check (404 for
  another Athlete's clip, 409 while the file is not uploaded).
- Deleting a set, block or Workout tombstones its clips; a file left with no live clip is
  tombstoned and its object deleted after commit. `oritank purge-videos` retries the objects of
  deleted files that are still stored.

With `VIDEO_STORAGE=local`, `/api/video-blobs/<key>` plays the bucket's part and checks an HMAC
signature, expiry, operation, key shape, type and size. In production the bucket is a private
Cloudflare R2 bucket: set the `S3_*` variables above, keep public access off, and add a CORS
rule allowing `PUT` and `GET` (with the `Content-Type` header) from the app's origin.

## Exercise Catalog seed

`src/oritank/catalog/seed/catalog.json` is generated and committed. It combines the text of
[exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset) (MIT, pinned to one
commit in `scripts/build_catalog.py`) with oritank's own entries in `oritank_entries.json` and
`generic_aliases.json`. `names_fr.json` gives every Exercise its French name (the first one, shown
to an Athlete whose language is French) and other French spellings, kept as Aliases so imports
recognise them. To rebuild after editing those files or moving the pinned commit:

```sh
uv run python scripts/build_catalog.py
uv run oritank seed-catalog
```

**Attribution is required.** The MIT notice travels in the seed's `attribution` block, is
served by `GET /api/catalog`, and is shown on the Exercises tab. Never drop it. The dataset's
images and GIFs belong to Gym visual and are **not** covered by the MIT licence: the builder
never downloads or references them.

## Exercise Schema media

The Exercise Sheet shows openly licensed demonstration media, **hot-linked** from wger and
Wikimedia Commons. No third-party media file is ever committed.

- `src/oritank/catalog/seed/media_map.json` is the **hand-checked input**: per catalog key
  (`oritank:<slug>` or `exds:<dataset id>`), an ordered list of `{"wger_image": id}`,
  `{"wger_video": id}` or `{"commons": "File:…"}`, and a `checked` note saying who looked at
  what and when. Look at every file (and, for Commons, its file page) before adding it.
- `src/oritank/catalog/seed/media.json` is the **generated output**, committed. Rebuild it,
  review its diff, then reseed:

  ```sh
  uv run python scripts/build_media.py
  uv run oritank seed-catalog      # loads catalog.json, then media.json
  ```

**The rules** (`oritank.catalog.media`), enforced by the builder and again at seed time;
if any item breaks one, nothing is written:

- Licence: CC BY-SA 3.0, CC BY-SA 4.0, CC0 1.0 or public domain only. wger licences are
  matched by URL, Commons by its `License` code. CC BY, ODbL, NC and anything else are rejected.
- Credits: every item needs an author. Anything credited to free-exercise-db, Gym visual or
  exercises-dataset is rejected (author, author history, object or derivative URLs).
- URLs: media are https on exactly `wger.de` or `upload.wikimedia.org` (no port, no userinfo);
  licence and source links may also be on `commons.wikimedia.org` or `creativecommons.org`.
- Every item shown on the phone displays its licence (linked), author and source (linked).

Media rows live in the shared `exercise_media` table; the media version is stored in
`catalog_meta` and is part of the catalog ETag. Common mistakes are our own en/fr text in
`oritank_entries.json` (`mistakes`), required for every Competition Lift.

## Privacy

This repository is public. Never commit rulebooks, the athlete's spreadsheets, personal
training numbers, Hevy data or Lift Videos. Test fixtures use invented values.
