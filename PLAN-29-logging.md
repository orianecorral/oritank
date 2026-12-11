# Plan: Log a Workout, layout D timeline and logbook (issue #29)

**Goal:** log a whole Workout on the phone, offline, as a vertical timeline of Exercise blocks whose open block is a logbook table. Everything is written to Dexie first. The server gets the same rows through a sync-friendly API that #31 will drive.

Spec: #23 "Logging model" and "Logging screen". Prototype: layout D on `prototype/logging-screen`.

## In scope / out of scope

- **In scope:**
  - Exercise blocks.
  - Set types warm-up, working and AMRAP.
  - RPE from 6 to 10 in half steps.
  - Uncounted flag.
  - Reps per side.
  - The ✓ time.
  - All five load kinds.
  - Weigh-ins and the 7-day nudge.
  - The "last time" hint.
  - Empty Workouts, with Exercises added mid-Workout.
  - Editing and deleting past Workouts.
- **Out of scope:**
  - Supersets, EMOMs and Drop Sets. The block `kind` column leaves room for them.
  - Starting from a Session.
  - The sync outbox (#31).
  - The Schema thumbnail (#32): the open block has a `SchemaSlot` placeholder that takes an `exerciseId`.

## Data model (same field names on the server and in Dexie, snake_case like `training-math`)

All rows have a client-generated UUID `id`, plus `created_at`, `updated_at` and `deleted_at` (SyncMixin). Owned rows also have `athlete_id` (OwnedMixin).

**`workouts`**
- `started_at` (timestamptz)
- `finished_at` (nullable)
- `note` (nullable)

**`workout_blocks`**
- `workout_id` (FK)
- `position` (int)
- `kind`: `exercise` for now.
- `exercise_id` (FK to `exercises.id`)
- `per_side` (bool): the toggle; new sets of the block are created as left/right pairs.

**`workout_sets`**
- `block_id` (FK)
- `exercise_id`: a plain FK to `exercises.id`. History queries and the #27 merge use this column.
- `position`
- `set_type`: `warmup` | `working` | `amrap`
- `load_kg`, meaning depends on the load kind:
  - external: bar kg
  - weighted bodyweight: added kg
  - assisted: assistance kg
  - bodyweight: null
  - timed: optional load
- `side`: `left` | `right`, or null for a bilateral set. A unilateral set is **two rows** at the same `position` (see Decisions).
- `reps`, this row's (this side's) reps
- `duration_s`, for timed Exercises
- `rpe`: numeric, from 6 to 10 in steps of 0.5
- `uncounted`
- `done_at`: the ✓ time; null means not done.
- `bodyweight_kg`: a snapshot, only for weighted bodyweight and assisted sets.

**`weigh_ins`**
- `measured_on` (date)
- `bodyweight_kg`

The latest Weigh-in has the highest `measured_on`; on a tie, the latest `created_at` wins.

**Dexie `version(3)`**

| Table | Indexes |
| --- | --- |
| `workouts` | `id, started_at` |
| `workoutBlocks` | `id, workout_id` |
| `workoutSets` | `id, block_id, exercise_id` |
| `weighIns` | `id, measured_on` |

`SCHEMA_VERSION` becomes 3. `forgetAccount` clears these tables too.

## Server API (sync-friendly; #31 adds the outbox)

**Writes**
- `PUT /api/workouts/{id}`, `PUT /api/workout-blocks/{id}`, `PUT /api/workout-sets/{id}` and `PUT /api/weigh-ins/{id}` are idempotent upserts by the client UUID.
- The body carries the client's `updated_at`. **The latest edit wins per row:** an older `updated_at` than the stored one is ignored, and the stored row is returned with 200.
- A tombstoned row stays deleted: a PUT to it returns 404, so deletes stick.

**Deletes**
- `DELETE /api/<same>/{id}` sets `deleted_at`.
- Deleting a Workout tombstones its blocks and sets. Deleting a block tombstones its sets.

**Reads**
- `GET /api/workouts` lists Workouts, newest first.
- `GET /api/workouts/{id}` returns the Workout with its blocks and sets nested.
- `GET /api/weigh-ins` lists Weigh-ins.

**Ownership and validation**
- Every lookup goes through `scoped` / `get_owned`. Another Athlete's row, or a parent that belongs to another Athlete, is a 404.
- The Exercise must be visible to the Athlete (`visible_exercises`), or the request is a 404.
- Values are validated:
  - RPE from 6 to 10 in half steps.
  - Loads of 0 or more, except that external loads cannot be negative.
  - Reps from 0 to 999.
  - `set_type` from the enum, `side` from `left` | `right` | null.
  - A set's `exercise_id` matches its block's Exercise (blocks of kind `exercise`).

## Steps (each: failing test first, then code; commit when green)

1. [x] **Models and migration** `0003_workouts` (down_revision `0002`).
   - Test: the drift check stays empty, and the upgrade/downgrade round trip works.
2. [x] **Weigh-in API**: PUT, DELETE and GET.
   - Tests: upsert, the latest edit wins, a tombstone sticks, validation, and another Athlete's row is a 404.
3. [x] **Workout, block and set API**: PUT, DELETE and GET (nested).
   - Tests: upsert, the latest edit wins, the cascade delete, a parent belonging to another Athlete is a 404, an invisible or other Athlete's custom Exercise is a 404, validation (RPE, `set_type`, `side`), and a cross-athlete test on every table.
4. [x] **Dexie v3 and the `workouts/repo.ts` domain module**:
   - `startWorkout`
   - `addBlock`, which creates 3 empty sets.
   - `addSet`, `updateSet`, `tickSet` (sets `done_at` and the bodyweight snapshot)
   - `deleteSet`, `deleteBlock`, `deleteWorkout` (tombstones)
   - `finishWorkout`
   - `latestWeighIn`, `addWeighIn`
   - `lastTimeHint(exerciseId, setPosition, beforeWorkoutId)`

   Every write bumps `updated_at`.
   - Tests use fake-indexeddb.
5. [x] **Pure helpers** in `workouts/logic.ts`:
   - `pairSides` (TS, in `lib/training-math.ts`) and `pair_sides` (Python, in `training_math.py`): a left/right pair counts as the weaker side for PRs, e1RM and the "last time" hint.
   - load display (added kg and total)
   - the RPE options
   - input parsing (comma decimals)
   - `isBlockDone`, `nextOpenBlock`
   - `weighInIsStale` (more than 7 days)
   - Tests: unit tests.
6. [x] **Workout tab** (`/workout`): the list of past Workouts, a "Start an empty Workout" button, and the Weigh-in card with the nudge.
   - Tests: component tests.
7. [x] **Workout screen** (`/workout/:id`):
   - The timeline of blocks. The open block is a logbook table: Set | Last time | +kg/kg | Reps | RPE | ✓ | Uncounted.
   - Closed blocks show as chips, with Uncounted Sets struck through.
   - Finishing a block opens the next one.
   - The add-Exercise picker uses `buildIndex` / `searchCatalog`.
   - There are "add set" and "delete set" actions, plus the per-side toggle.
   - Finish and delete the Workout.
   - Tests: component tests.
8. [x] **Playwright** `e2e/workout.spec.ts` on the Pixel 7 viewport, with the network off.
   - It signs in, goes offline, enters a Weigh-in, starts a Workout, adds two Exercises, logs sets (ticks, RPE, Uncounted), finishes it, reloads and finds it in the list.
9. [x] **Security pass**, then the **coverage pass**: about 99% backend and 97%+ frontend.
10. [x] **Docs**: update the backend and frontend READMEs and the PR.

## Decisions (accepted by the user, 2026-12-11)

1. **Schema: 3 tables, as planned.** `workouts` → `workout_blocks` (one Exercise each, `kind` leaves room for Supersets and EMOM) → `workout_sets`, each set also keeping a plain `exercise_id` FK. Plus `weigh_ins`. Client UUIDs, SyncMixin tombstones, OwnedMixin.
2. **Bodyweight: snapshot at ✓.** Ticking a weighted-bodyweight or assisted set stores the latest Weigh-in's bodyweight in `bodyweight_kg`. Later Weigh-ins never change past sets.
3. **Per side: one row per side** (changed from the first draft; `reps_left` / `reps_right` were rejected). A unilateral set is two `workout_sets` rows with `side` = `left` and `right` (null for bilateral), each with its own reps, RPE and ✓.
   - **Pairing: the two rows share the block's `position`.** Chosen over a `pair_id` because `position` already orders sets and is needed anyway; a pair is "same `block_id`, same `position`, sides left and right". Nothing new to keep in step, reordering moves both rows by giving them the same position, and deleting a set tombstones both rows at that position. No unique constraint: offline devices may briefly collide, and the client renumbers.
   - **Logbook:** two adjacent lines, `1 L` and `1 R`, as in the prototype's one-line-per-row table: each row keeps its own inputs and ✓, so nothing is hidden.
   - **Weaker side:** for PRs, e1RM and the "last time" hint the pair counts as one set with the weaker side's row (fewest reps; on a tie, the higher RPE). It is Uncounted if either side is, and done only when both are. Pure helpers: `pairSides` in `frontend/src/lib/training-math.ts` and `pair_sides` in `backend/src/oritank/training_math.py`, both unit-tested.
4. **API: per-row PUT upserts.** `PUT /api/workouts|workout-blocks|workout-sets|weigh-ins/{uuid}` is idempotent; the latest `updated_at` wins per row. `DELETE` tombstones, cascading; a tombstoned row stays deleted (a PUT to it is a 404, a repeated DELETE is a 204). GET routes as planned. The sync outbox is #31.

**Parallel work.** #27 adds exercise merges: the "last time" lookup lives in one function (`lastTimeHint`, via `historyExerciseIds`) so it can switch to a resolver. #32 provides the Schema thumbnail: the open block renders a `SchemaSlot exerciseId` placeholder.
