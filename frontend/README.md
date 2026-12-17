# oritank frontend

React + Vite PWA: TanStack Query, Dexie, React Router, i18next, Tailwind CSS v4, vite-plugin-pwa.

## Setup

Needs Node 22. On a machine without an admin install, unpack the official Node zip anywhere
and put that folder on `PATH`.

```sh
npm install
npm run dev          # http://localhost:5173, proxies /api to the backend on 127.0.0.1:8000
```

Run the backend next to it (see `../backend/README.md`) with `ORITANK_COOKIE_SECURE=false`
for plain-HTTP development.

## Scripts

| Script | What it does |
| --- | --- |
| `npm test` | Vitest unit and component tests (jsdom, MSW fake backend, fake-indexeddb) |
| `npm run lint` | ESLint, including the no-hard-coded-text rule |
| `npm run typecheck` | TypeScript, strict |
| `npm run build` | Production build with the service worker and manifest |
| `npm run e2e` | Playwright on a Pixel 7 viewport against the built app |

`npm run e2e` checks the manifest, the icons and offline start. The sign-in, offline-catalog, offline-Workout, Program, Program Import, Program Export, Hevy import, Competition and sync tests also
run (one at a time: they share the account) when a backend is up (with `oritank seed-catalog` done) on 127.0.0.1:8000 and `E2E_EMAIL` / `E2E_PASSWORD` name an account made with
`oritank create-account`.

## Rules

- **No hard-coded UI text.** Every string goes through `t()` with keys in `src/i18n/fr.json`
  and `en.json`; a test keeps the two in step and the lint rule fails on literal JSX text.
- **Same origin.** The API lives under `/api` on the same origin. Never add CORS or absolute
  API URLs.
- **Local database.** `src/db/local.ts` is the phone's Dexie database. Never edit a shipped
  `version(n)`; add `version(n + 1)` and bump `SCHEMA_VERSION`. Rows use the server's UUIDs.
- **The service worker caches the app shell and Exercise Schema images, never `/api`.** The
  image cache (`src/catalog/schemaImageCache.ts`) is cache-first, images only, for
  `https://wger.de` and `https://upload.wikimedia.org` only, bounded by entry count, age and
  purge-on-quota. Videos are never cached: offline, the Exercise Sheet says they need a connection. Data offline is the sync
  layer's job: the Exercise Catalog lives in Dexie (`catalogExercises`) and is revalidated
  with `If-None-Match` on app open. The last confirmed Account is remembered there too, so a
  signed-in phone opens offline; only a 401 or signing out forgets it (and the cached catalog).
- **Schema media are checked again on the phone.** `src/catalog/media.ts` drops any item whose
  URLs are off the https host allow-list or whose licence or author is missing, before it is
  rendered or linked. Every item shown displays its licence, author and source.
- **Queries that read Dexie use `networkMode: "always"`**, or TanStack Query pauses them offline.
- **Logging lives in `src/workouts/`.** `repo.ts` is the only code that writes Workouts,
  blocks, sets and Weigh-ins to Dexie: every write bumps `updated_at`, deletes are tombstones,
  and screens refresh through `useLogWrite`. `logic.ts` holds the pure rules (parsing comma
  decimals, totals, block order, the 7-day Weigh-in nudge). The "last time" hint goes through
  `historyExerciseIds`, the one place to resolve merged Exercises (#27). The open block
  renders `SchemaSlot` for the Exercise Schema thumbnail (#32). Signing out clears these
  tables with the rest of the Athlete's data.
- **Lift Videos live in `src/videos/` (#40).** `repo.ts` is the only writer of `videoFiles`
  and `liftVideos` (outbox in the same transaction; deleting a set or Workout tombstones its
  clips). The original waits in `videoBlobs` until `queue.ts` uploads it: one file at a time,
  on Wi-Fi or ethernet only unless the Athlete taps **Upload now**, with retries that survive a
  restart. Videos play only through a short-lived link from the server, never from a cache.
  Tests that store Blobs in Dexie import `src/test/nodeBlobs.ts` first.
- **Sync lives in `src/sync/` (#31).** Every logging write queues its rows in the Dexie
  `outbox` (one entry per row, so edits coalesce) in the same transaction. `syncNow()` pushes
  the outbox parents first (PUT the row as it is now, DELETE a tombstone), then pulls
  `GET /api/sync/changes` with the cursor kept in `meta`. Runs never overlap. Sync runs on app
  open, on the `online` event, and after each `useLogWrite` (fire and forget: **logging never
  awaits the network**). Rules: the latest `updated_at` wins per row, a tombstone always wins,
  a 404/422 drops the entry and the next pull brings the server's truth, and a network error,
  5xx or 401 keeps everything for the next run. The header icon counts waiting rows and turns
  into a warning after 24 h. Signing out first tries to send them, then asks before erasing
  what is left. A new synced table joins with one entry in `sync/registry.ts`, a Dexie store of
  the same name, and writes that call `enqueue` inside their transaction.
- **Programs live in `src/programs/`.** `repo.ts` is the only code that writes Programs, Weeks,
  Sessions, Prescriptions, Reference Maxes and Attempt Plans to Dexie (bump `updated_at`,
  tombstone, renumber `position`s), and it queues every row in the outbox in the same
  transaction. The Program tables come first in `sync/registry.ts`, so a Session reaches the
  server before a Workout that follows it. `useProgramWrite` refreshes the screens and syncs. `logic.ts` holds the pure rules: `targetLoad` (explicit kg wins; % of total mass
  shown as added kg, rounded to the load step), the e1RM suggestion, Session statuses
  (done, modified, in progress, missed, upcoming) and today's Session (an open one, else the
  first after the last logged one). `startSession` creates the Workout linked to the Session,
  its sets pre-filled with the targets; nothing ever adjusts a load or a Reference Max on its
  own. The Program tab warms the image cache with the Program's Exercise Schemas while online.
  A Session's Prescriptions sharing a Superset label start as one Superset (or an EMOM when
  any has EMOM minutes).
- **Supersets, EMOMs and Drop Sets (#30).** `workouts/groups.ts` turns blocks into timeline
  items (a lone Exercise, a Superset or an EMOM, by `group_id`), their rounds and minutes, and
  `toLoggedSets` for PRs (ticked only; a Drop Set's first step only). `emom.ts` is the clock as
  pure state (`now − startedAt − pausedMs`, so Pause/Resume is exact); `useEmomClock` renders
  it, beeps at each minute through `device.ts` (Web Audio) and holds the Screen Wake Lock while
  running. Both degrade to nothing where unsupported. The clock state lives in Dexie `meta`
  per device and is never synced, and the clock never marks a minute: only the Athlete does.
- **Progress lives in `src/progress/` (#36) and only reads.** `repo.loadProgress` takes one
  snapshot of the live Dexie rows; `logic.ts` turns it into every figure through the shared
  engine (`lib/training-math` via `toLoggedSets`), so nothing needs the network. Merged
  Exercises' sets count for the kept one; a set with no stored bodyweight takes the nearest
  Weigh-in, and is left out of e1RM when there is none. The current e1RM is the all-time best.
  Hard sets count working, AMRAP and Drop Sets once per Exercise Tag, never warm-ups,
  Uncounted Sets or missed EMOM minutes. Load ÷ bodyweight uses the Weigh-in nearest the set.
  The charts are hand-rolled SVG (`charts.tsx`, no chart library). The Exercise Sheet shows
  `ExerciseProgress`; a finished Workout shows `WorkoutSummary`, and finishing stays on the
  Workout. `progress/competitions.ts` reads each Competition's judged Attempts and lift slots
  from its Ruleset. The estimated Total uses the latest Competition's federation; where a lift
  allows alternatives (pull-up or chin-up), it uses the best available Exercise instead of
  counting both. Without a Competition, the Total shows every Competition Lift and explains that
  no federation is known.
- **Competitions live in `src/competitions/` (#39).** `rulesets.ts` bundles
  `shared/rulesets/rulesets.json` (works offline) and turns each lift's seed keys into Exercise
  ids; a lift slot may allow alternatives (pull-up or chin-up). `logic.ts` holds the pure
  rules: the Total (a Good Lift on every slot, else none), the Attempt Plan for a lift and its
  planned loads, and the Competition PRs a Competition sets. `workouts/repo.ts` stays the only
  writer: `startCompetition` creates the Workout, a Weigh-in on the meet day, one lone block
  per lift with three Attempts pre-filled from the Attempt Plan; `setAttemptResult` judges and
  ticks one; `switchLiftExercise` swaps the pull Exercise while no Attempt is ticked.
  `/workout/new-competition` starts one; the Workout screen then shows `CompetitionLifts`.
  The Exercise Sheet shows each federation's criteria with `RulesetCriteria`, or a "to come"
  line while the list is empty (#38 writes them). Nothing applies a plan's rules or judges an
  Attempt on its own.
- **Program Import** (`/program/import`, #34): `importDraft.ts` uploads the .xlsx and holds the
  draft types; the server reads it and stores nothing. `ProgramImportPage` shows every issue
  by kind with its sheet and row, then `MatchReview` for the names. "Create" first adds the
  file's missing Exercise Tags (`tagsToAdd`, never removing one), then `repo.importProgram`
  writes a new, inactive Program in one transaction, queued for sync like any edit. A failed
  tag write creates nothing, so a retry never duplicates the Program. The e2e spec builds its
  workbook with `e2e/xlsx.ts`: never commit a real spreadsheet.
- **Exports** (`src/exports/`, #35): the server builds every .xlsx. `downloadExport` syncs
  first, so the file holds what the phone shows, then fetches the file and saves it; offline,
  signed out or failed, `ExportButton` says why. The buttons sit on the Program editor (the
  Program), the Program list (the blank template, next to the ready-made instruction to paste
  to Claude, with a Copy button) and Settings (the Journal and Records). The e2e spec exports a
  Program, imports it back and compares the two on the server, then deletes both.
- **Hevy history import** (`/workout/import-hevy`, #37): `hevy/api.ts` reads the picked JSON
  file and calls the preview and import routes; the server writes the Workouts and the phone
  pulls them with `syncNow()`. `HevyImportPage` shows what is new and the report of what is
  skipped, then `MatchReview` for the titles, then each resolved Exercise's load kind with
  Hevy's hint (a change is a private Override through `updateExercise`), then one bodyweight
  unless the import's Weigh-in exists. The e2e spec builds its export in code with invented
  values: never commit a real Hevy export.
- **Dependencies** are pinned exactly and resolved with `before=` in `.npmrc` (packages at
  least two weeks old). Move that date forward deliberately when upgrading. `overrides` in
  `package.json` pins security fixes that are newer than that date.
- **Personal Exercise writes** go through `catalog/personal.ts` (`usePersonalWrite`), which
  resyncs the cached catalog afterwards; screens never patch Dexie rows themselves.
- **Imports show `catalog/MatchReview.tsx`** with the `matchNames()` result and store the ids
  its `onDone` returns. Never apply a close match without it.

## Design

Red, black and white, in [src/index.css](src/index.css): the colour tokens for both themes, the component
classes (`title`, `panel`, `panel-hot`, `panel-invert`, `btn-primary`…) and every animation. The typeface is
Archivo, bundled so that it works offline. All motion is CSS and stops under `prefers-reduced-motion`.
Regenerate the app icons with `scripts/make_icons.py`.
