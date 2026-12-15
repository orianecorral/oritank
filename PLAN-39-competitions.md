# Plan: Competitions, Attempts, Attempt Plans and Ruleset criteria (issue #39)

**Goal:** log a Competition (a Workout with a name, a date, a federation and a weigh-in bodyweight) as Attempts (1st–3rd, Good Lift / No Lift) per Competition Lift, offline. Show the targeting Program's Attempt Plan while logging. Good Lifts update Competition PRs and e1RM, and the Total is shown. Each Competition Lift's Exercise Sheet shows both federations' Ruleset criteria, read from one data file.

Spec: #23 "Competitions and Rulesets", "Logging model" (structure, PRs and e1RM), "Offline and sync". Out of scope: the criteria text itself (**#38, the user's**: the file ships with empty, clearly marked entries), the Progress tab cards (#36 builds them on the pure functions below), Verdicts (v2), live judging.

## What already exists

- `training-math` (TS and Python) already models an Attempt as a `LoggedSet` with `set_type: "attempt"` and `attempt_result: "good" | "no"`: a Good Lift feeds the Competition PR and the best e1RM, never a Training PR. The shared vectors cover it.
- `attempt_plans` (#33): `program_id`, `exercise_id`, `position`, `opener_kg`, `second_kg`, `third_kg`, `rules`; `programs.competition_name` / `competition_date`.
- The Exercise Sheet has a `ruleset-criteria` slot with a "pending" text (#32).
- Lift Videos attach to `workout_sets` (#40).

## Data model (proposed, see decisions)

**`workouts`** gains nullable Competition columns; a Workout with `ruleset` set is a Competition:
`ruleset` (`"final_rep"` | `"fnsl"`, checked against the Ruleset file), `competition_name` (≤120), `competition_date` (date), `weigh_in_kg` (0 < x ≤ 500), `program_id` (nullable FK `programs.id`: the Program whose Attempt Plan is shown; must be the Athlete's own, a tombstoned one is accepted like `session_id`). All four of `ruleset`, name, date and weigh-in are required together (422 otherwise).

**`workout_sets`** gains `attempt_result` (`"good"` | `"no"` | null). An **Attempt** is a set with `set_type` `"attempt"`, `position` 0–2 (1st–3rd), `reps` 1, `bodyweight_kg` = the Competition's weigh-in. Rules (422): `attempt_result` only on an attempt; an attempt is never a Drop Set step, side or EMOM minute, and only in a Competition's lone Exercise block at position ≤ 2.

A Competition is one lone `exercise` block per Competition Lift, in the Ruleset's lift order, each with 3 Attempt rows created up front.

Migration `0010_competitions` (adds columns only; both tables are already in the pull). Dexie `version(8)`: `workouts` index gains `program_id`; upgrade sets the new fields to null. `SCHEMA_VERSION` = 8. No new synced table, so `SYNCED` and `sync/registry.ts` are unchanged.

## Rulesets data file: `shared/rulesets/rulesets.json`

```json
{
  "version": 1,
  "rulesets": [
    { "id": "final_rep", "name": "Final Rep", "lifts": [
      { "key": "muscle_up", "exercises": ["oritank:muscle-up"], "criteria": [] },
      { "key": "pull", "exercises": ["oritank:weighted-pull-up", "oritank:weighted-chin-up"], "criteria": [] },
      { "key": "dip", "exercises": ["oritank:weighted-dip"], "criteria": [] },
      { "key": "squat", "exercises": ["oritank:squat"], "criteria": [] } ] },
    { "id": "fnsl", "name": "FNSL", "lifts": [ …same four… ] }
  ],
  "_todo_38": "criteria are filled by #38, in oritank's own words: [{\"fr\": \"…\", \"en\": \"…\"}]"
}
```

- Exercises are named by seed key and turned into the seed's deterministic UUIDs (a backend test checks every key exists and is a Competition Lift; the phone resolves keys with the same uuid5).
- A lift slot may hold several Exercises (pull-up **or** chin-up for "Pull").
- `criteria` is a list of `{fr, en}` items. Empty → the Sheet shows "criteria to come" for that federation. **No criteria text is written in this PR.**
- The phone bundles the file (works offline); the server keeps the federation ids as an allow-list, tested against the file.

## Pure rules

`frontend/src/competitions/logic.ts`, with `competition_total` mirrored in `training_math.py` and added to `shared/training-math/vectors.json`:

- `rulesetLift(ruleset, exerciseId)`: which slot an Exercise fills (after merge resolution).
- `competitionTotal(ruleset, attempts)`: per slot the heaviest Good Lift; `total_kg` = their sum **only when every slot has one** (a bomb-out has no Total), plus the per-slot bests.
- `attemptPlanFor(plans, exerciseId)`: the Attempt Plan row for that lift, if any.
- `competitionPrs(before, after)`: the Competition PRs this Competition set (via `personalRecords` over history).
- Nothing applies an Attempt Plan's rules, and nothing marks an Attempt on its own.

## Server API

- `PUT /api/workouts/{id}` accepts the Competition fields (validation above, unknown ruleset 422, `program_id` 404 if not the Athlete's).
- `PUT /api/workout-sets/{id}` accepts `set_type: "attempt"` and `attempt_result`, with the rules above.
- `GET /api/workouts[/{id}]` returns the new fields.

## Phone

- `competitions/rulesets.ts`: loads the bundled file, resolves Exercise keys to ids.
- `workouts/repo.ts` (still the only writer of Workout rows): `startCompetition(db, {name, date, ruleset, weighInKg, programId}, now)` creates the Workout, a Weigh-in dated the meet day, one block per lift (the first Exercise of each slot; "Pull" can be switched to chin-up while no Attempt is ticked), 3 Attempts each with the planned load pre-filled when an Attempt Plan exists (editable, like a Session's targets). `setAttemptResult(db, setId, result, now)` sets Good/No Lift and ticks it (`done_at`, bodyweight = weigh-in). Every write goes through the outbox.
- `/workout/new-competition` form (name, date, federation, weigh-in, Program with a Competition target pre-selected when the active one has it), linked from the Workout tab.
- `WorkoutPage` renders a Competition with `CompetitionNode`s instead of the set table: per lift, the Attempt Plan (opener / 2nd / 3rd and the rules text), 3 Attempt rows (kg field, Good Lift / No Lift toggles), the lift's best Good Lift, and a Total card (with "new Competition PR" marks).
- The Workout list labels Competitions with their name and federation.
- `ExerciseSheet`: for a Competition Lift, one section per federation listing its criteria, or the placeholder text when the list is empty.
- All text in `fr.json` / `en.json`.

## Steps (failing test first, then code; commit when green)

1. [x] Rulesets file + `oritank.rulesets.RULESETS` (the federation allow-list); a test keeps it in step with the file and checks every key is a seeded Competition Lift. No `GET /api/rulesets`: the desktop runs the same PWA with the bundled file.
2. [x] Model columns + migration `0010_competitions`; drift check and round trip.
3. [x] Workout and set API: Competition fields, attempts, validation, cross-athlete `program_id` 404.
4. [x] `competition_total` in both training-math twins + shared vectors.
5. [x] Dexie v8, `competitions/rulesets.ts`, `competitions/logic.ts` (unit tests).
6. [x] Competition writes in `workouts/repo.ts`: start, judge, switch the pull Exercise, earlier Competition bests (fake-indexeddb tests in `competitions/repo.test.ts`, outbox entries).
7. [x] New Competition form, Competition view in the Workout screen, Workout list label (component tests).
8. [x] Exercise Sheet criteria sections (component tests).
9. [x] Playwright `e2e/competition.spec.ts` (offline): log a Competition, see the Total and PRs.
10. [ ] Security pass (cross-athlete 404s, validation), coverage pass, READMEs, PR.

## Decisions (accepted by the user, 2026-12-15, all as recommended)

- **C1 Storage:** a Competition is a Workout with Competition columns; an Attempt is a `workout_sets` row (`set_type` "attempt" + `attempt_result`). Alternative: separate `competitions` / `attempts` tables.
- **C2 PRs:** Good Lifts feed the Competition PR and e1RM, never Training PRs; No Lifts count for nothing (already in training-math).
- **C3 Rulesets:** a committed JSON file in `shared/rulesets/`, bundled on the phone and read by the server. Alternative: seeded `rulesets` DB table.
- **C4 Attempt Plan link:** `workouts.program_id` names the Program; the plan is shown and pre-fills loads, the rules are only displayed.
- Not asked (follow from the existing design): Attempts are logged offline like any set; the Total needs a Good Lift on every lift; the weigh-in also becomes a Weigh-in row.
