# Plan: Programs, editor, today's Session, logging from a Session (issue #33)

**Goal:** build a Program on the phone (Weeks → Sessions → Prescriptions, Reference Maxes, an optional Attempt Plan), make one active, and log it Session by Session offline: starting today's Session pre-fills the targets and shows target vs actual. Loads are never adjusted automatically.

Spec: #23 "Programs", "Logging model", "Offline and sync". Out of scope: Program Import/Export (spreadsheets), running Supersets/EMOM/Drop Sets in the Workout screen (#30: the Prescription fields are modelled now), 

## Data model (same snake_case fields on the server and in Dexie)

Every row: client UUID `id`, `created_at`, `updated_at`, `deleted_at` (SyncMixin) and `athlete_id` (OwnedMixin).

**`programs`**: `name`, `active` (bool; at most one live active Program per Athlete), `note`, `competition_name`, `competition_date` (nullable: the optional Competition target).

**`program_weeks`**: `program_id`, `position` (week number − 1), `phase` (nullable free text: build, peak, taper…).

**`program_sessions`**: `week_id`, `position` (order within the Week = day number − 1), `weekday` (nullable 0–6, Monday = 0), `name` (nullable label).

**`prescriptions`**: `session_id`, `position`, `exercise_id` (stored through `personal.resolve`), `sets`, `reps_min`, `reps_max` (null max = exact reps; both null with `amrap`), `amrap`, `per_side`, `percent_min` / `percent_max` (% Reference Max), `rpe_min` / `rpe_max`, `load_kg` (explicit kg; overrides the %), `emom_minutes` (nullable), `superset_group` (nullable short label, e.g. "A"), `note`.

**`reference_maxes`**: `exercise_id` (resolved), `max_kg` (in the Exercise's load semantics: added kg for weighted bodyweight), unique per (Athlete, Exercise). See decision D3.

**`attempt_plans`**: `program_id`, `exercise_id`, `position`, `opener_kg`, `second_kg`, `third_kg` (nullable), `rules` (text).

**`workouts`** gains `session_id` (nullable FK `program_sessions.id`); **`workout_blocks`** gains `prescription_id` (nullable FK `prescriptions.id`). See decision D4.

Migration `0007_programs` (revises #31's `0006_sync`; every table joins the sync pull). Dexie `version(5)`: `programs: "id"`, `programWeeks: "id, program_id"`, `programSessions: "id, week_id"`, `prescriptions: "id, session_id, exercise_id"`, `referenceMaxes: "id, exercise_id"`, `attemptPlans: "id, program_id"`, and `workouts` re-indexed with `session_id`. `SCHEMA_VERSION` = 5. Program writes queue their rows in #31's outbox; the Program stores come first in `sync/registry.ts`.

## Pure rules (`frontend/src/programs/logic.ts`, mirrored in Python where the server needs them)

- `targetLoad(prescription, kind, referenceMax, bodyweight, loadStep)`: explicit `load_kg` wins; otherwise `% × total mass` (Reference Max + bodyweight for weighted bodyweight, bodyweight − assistance for assisted, the bar otherwise) shown back as added kg, rounded to the load step. Null when an input is missing (no Reference Max, or no Weigh-in for a bodyweight lift).
- `suggestReferenceMax(exercise, sets)`: the best e1RM from `training-math` `personalRecords`, as added kg. Only a suggestion; the athlete accepts it.
- `sessionStatus(session, workout)`: `done` (linked Workout has every prescribed set ticked as written), `modified` (linked Workout differs: fewer/extra sets, other reps or load, extra Exercises), `missed` (not logged while a later Session is), `upcoming`.
- `todaysSession(program)`: see D4.
- `compare(prescription, sets)`: prescribed vs done per Prescription.

## Server API (`backend/src/oritank/api/programs.py`)

- `PUT`/`DELETE /api/programs|program-weeks|program-sessions|prescriptions|attempt-plans/{uuid}`: idempotent upserts, latest edit wins, tombstones cascade down (Program → Weeks → Sessions → Prescriptions; Program → Attempt Plans). Reuse `oritank.workouts.sync`.
- `PUT /api/reference-maxes/{uuid}`, `DELETE`, `GET /api/reference-maxes`.
- `GET /api/programs` (list), `GET /api/programs/{id}` (Weeks, Sessions, Prescriptions and Attempt Plans nested).
- Making a Program active clears `active` on the Athlete's other Programs (server and phone).
- `PUT /api/workouts` accepts `session_id`, `PUT /api/workout-blocks` accepts `prescription_id`; both must be the Athlete's own (404 otherwise).
- Validation: sets 1–99, reps 0–999 with min ≤ max, % 1–150 with min ≤ max, RPE 6–10 half steps, load 0–1000, EMOM 1–120 min, weekday 0–6, short texts bounded; every parent and Exercise the Athlete's own or visible.

## Phone

- `programs/repo.ts`: the **only** module that writes Program rows to Dexie (so #31's outbox wraps it): create/rename/activate/delete Program, add/duplicate/delete/reorder Week, set phase, add/delete/reorder Session, add/edit/delete/reorder Prescription, set Reference Max, Attempt Plan rows, `startSession` (creates the Workout linked to the Session with one block per Prescription and its sets pre-filled with the targets).
- `programs/hooks.ts`: reads (`networkMode: "always"`), `useProgramWrite`.
- Screens: `/program` (the active Program: today's Session card with "Start", the Weeks with each Session's status), `/program/list` (all Programs, new, activate), `/program/:id/edit` (the editor), `/program/:id/sessions/:sessionId` (prescribed vs done), Reference Max section in the editor with the e1RM suggestion.
- Workout screen: a block with a `prescription_id` shows a "Target" line (sets × reps @ load / RPE / %) and target vs actual per set.
- Schemas: the current Program's Exercise Schema images are warmed into the image cache (`schemaImageCache`) when the Program tab opens online.

## Steps (failing test first, then code; commit when green)

1. [x] Models + migration `0007_programs`; drift check and round trip.
2. [x] Program/Week/Session/Prescription/Attempt Plan API: upsert, latest edit wins, cascade, nested GET, validation, one active Program, cross-athlete 404 on every table.
3. [x] Reference Max API (+ unique per Exercise, resolve on merge) and the Workout/block links.
4. [x] Dexie v4 + `programs/repo.ts` (fake-indexeddb tests).
5. [x] `programs/logic.ts`: target load, suggestion, statuses, today's Session, comparison (unit tests).
6. [x] Program tab, Program list, editor (component tests).
7. [x] Start today's Session → Workout pre-filled; target vs actual in the Workout screen; Session view (component tests).
8. [x] Schema warm-up for the current Program.
9. [x] Playwright `e2e/program.spec.ts` (Pixel 7, offline): build a Program, start today's Session, log it, see it done and the next one become today's.
10. [x] Security pass, coverage pass, READMEs, GLOSSARY if a term moves, PR.

## Decisions (accepted by the user, 2026-12-11)

- **D1 Schema: separate synced tables** (above), each row synced like #29's.
- **D2 Intensity: independent nullable columns** (% range, RPE range, explicit kg) that can coexist. Explicit kg wins over %. % applies to total mass and is shown as added kg, rounded to the load step.
- **D3 Reference Max: athlete-wide** per Exercise, stored as the athlete types it (added kg for weighted bodyweight) and combined with the latest Weigh-in at display time; suggested from best e1RM, never set automatically.
- **D4 Workout ↔ Session: FKs,** `workouts.session_id` + `workout_blocks.prescription_id`; today's Session = the first Session after the last logged one; skipped earlier ones show missed and can still be logged.
- **Reference Max uniqueness:** one live row per (Athlete, Exercise). A PUT with a new id for an Exercise that already has one follows latest-edit-wins: a newer body tombstones the old row, an older one is ignored and the stored row returned.
