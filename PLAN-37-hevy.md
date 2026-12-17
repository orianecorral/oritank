# Plan: Hevy history import from the connector's JSON (issue #37)

**Goal:** the Athlete picks a JSON file of their Hevy workouts (Hevy's API shape, produced through
their Claude Hevy connector). oritank reads it, shows a review screen (Exercise names through the
Alias matcher and `MatchReview`, the load kind per Exercise, one bodyweight, and a report of what
is skipped), then turns every Hevy workout into ordinary Workouts, blocks and sets. Running the
same file again adds nothing.

Spec: #23 "Hevy history import"; research on `research/hevy-export` (#4) and
`research/hevy-exercise-library` (#17). Out of scope: routines (reported, never imported), calling
the Hevy API or connector from oritank, body measurements.

## Input (documented in the importer and the backend README)

Any of these, UTF-8 JSON:

- `{"workouts": [Workout, …], "exercise_templates": [Template, …]?}` (one connector page has
  this shape too; `page`/`page_count` are ignored);
- `[Workout, …]`;
- `[{"workouts": […]}, …]`: several connector pages saved one after the other.

`Workout` = `{id, title, description?, start_time, end_time?, routine_id?, exercises: [Exercise]}`;
`Exercise` = `{index?, title, notes?, exercise_template_id?, superset_id?, sets: [Set]}`;
`Set` = `{index?, type, weight_kg?, reps?, distance_meters?, duration_seconds?, rpe?}`;
`Template` = `{id, title?, type}` (optional: it only suggests a load kind).
Unknown keys are ignored (Hevy adds fields); known keys are type- and bound-checked. A top-level
`routines` key is not imported: it is counted in the report.

## Mapping

| Hevy | oritank |
| --- | --- |
| workout `id` | deterministic Workout id (decision H2) |
| `start_time` / `end_time` (UTC) | `started_at` / `finished_at`; local dates in the Athlete's timezone (Europe/Paris) |
| `title`, `description`, exercise `notes`, `failure` sets | the Workout note (decision H3) |
| exercise | one block, its Exercise from the matcher (decision H4) |
| shared `superset_id` (2+ exercises) | blocks of kind `superset` sharing a `group_id`; round r = set position r |
| `warmup` / `normal` / `failure` | `warmup` / `working` / `working` + note |
| a run of `dropset` rows + the set before them | one Drop Set: `set_type` drop, `drop_step` 0, 1, 2… at one position |
| `weight_kg` | `load_kg`: bar kg, added kg (weighted bodyweight) or assistance kg (assisted) |
| `duration_seconds` | `duration_s` (timed sets are imported as timed) |
| `rpe` 6–10 in half steps | `rpe`; anything else is dropped and reported |
| — | `done_at` = the workout's end (else start); `uncounted` false; never a Competition |
| one bodyweight asked at import | one Weigh-in dated the earliest imported day, and `bodyweight_kg` on weighted/assisted sets |

**Skipped and reported:** routines, sets with a distance (cardio), sets with no reps, duration or
load, a Drop Set past step 19, out-of-range values, a workout with nothing left to import. Every
report line says which workout (date + title) and which exercise.

## Server

- `POST /api/hevy/preview`: body `{"export": <the file>}`. Validates, matches every distinct
  Exercise title, and returns: counts (workouts, new, already imported), per-title Exercise info
  (sets, Hevy type, suggested load kind), `matches`, the report, and the existing imported
  Weigh-in if any. **Writes and stores nothing.**
- `POST /api/hevy/import`: body `{"export": …, "resolutions": {title: exercise_id},
  "bodyweight_kg": n | null}`. Every resolved id must be visible to the Athlete (404 otherwise) and
  is stored as `personal.resolve(...)`. Writes the new Workouts, blocks, sets and the Weigh-in in
  one transaction, skipping any Workout id that already exists (live or tombstoned). Returns the
  report and the counts. The phone then pulls the rows through sync.
- Module `oritank.hevy`: `schema.py` (pydantic, strict), `mapping.py` (pure: export → planned
  rows + report), `writer.py` (deterministic ids, existing-id check, inserts).
- **Safety:** body capped at 10 MiB while streaming (413), JSON only (415), strict schema with
  bounds on every list and string (422 with a `code`, never the input), nothing stored but the
  resulting rows, every query scoped to the signed-in Athlete.

## Phone

- `src/hevy/importApi.ts`: read the file, `preview`, `importHistory`, the types.
- `/workouts/import-hevy` (`HevyImportPage`): pick file → preview (counts and the report) →
  `MatchReview` → load kinds (each resolved Exercise's load kind with Hevy's hint; a change is a
  private Override through `updateExercise`) → bodyweight (asked unless an imported Weigh-in
  exists, needed only when a weighted or assisted set is imported) → Import → `syncNow()` →
  summary with the report.
- Entry: an "Import from Hevy" link on the Workout tab. All text in fr/en i18n.

## Steps (failing test first, then code; commit when green)

1. [x] Schema: the three input shapes, unknown keys ignored, bounds and type errors (pytest).
2. [x] Mapping: set types, Drop Sets, Supersets, timed, cardio and routines skipped, RPE, notes,
   Paris dates (pytest, invented fixture `tests/fixtures/hevy_export.json`).
3. [x] Writer + routes: preview writes nothing, import writes rows, re-run adds nothing, a
   tombstoned imported Workout stays deleted, cross-athlete 404, size and type refusals.
4. [x] Phone: `importApi` (MSW), `HevyImportPage` (component tests), i18n.
5. [x] Playwright spec against a real backend.
6. [x] Security pass, coverage pass, READMEs, PR.

## Decisions (accepted by the user, 2026-12-15)

- **H1 Where it runs:** the server reads and validates the file; a preview stores nothing; the
  import call writes every row in one transaction and the phone pulls them through sync.
- **H2 Re-running:** ids derived from the Athlete and the Hevy workout id (UUIDv5); an id that
  already exists is skipped, so a deleted imported Workout stays deleted. No new column.
- **H3 Notes:** title, description, exercise notes and "to failure" marks go into the Workout note
  (max 2000 characters; a cut is reported). No new column.
- **H4 Exercises:** matcher + `MatchReview`; confirmed spellings become private Aliases; a load
  kind fixed on the review screen is a private Override of the Exercise.
