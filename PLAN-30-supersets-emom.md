# Plan: Supersets, Drop Sets and the EMOM timer (issue #30)

**Goal:** the Workout screen runs Supersets (A/B table, coloured rail, rounds, addable mid-Workout), Drop Sets (one set, several load steps) and EMOM blocks (big clock, a beep each minute, exact Pause/Resume, "Minute N done ✓", Screen Wake Lock, done → missed → blank per minute, never logging on its own), from a Prescription or ad hoc. Supersets and Drop Sets feed PRs per the e1RM engine rules.

Spec: #23 "Logging model" (Sets, Structure, PRs and e1RM) and "Logging screen" (Layout, EMOM). Out of scope: Progress screens (they read the same `toLoggedSets` this adds), Program Import (#34).

## Data model (proposed: see the decisions)

**`workout_blocks`** gains:
- `kind` ∈ `exercise | superset | emom` (the column exists; only "exercise" was allowed).
- `group_id` (nullable UUID): the blocks of one Superset or one EMOM share it. Each block is still **one Exercise**, so set validation, "last time", merges and PRs keep working unchanged. A Superset is its group's blocks in `position` order (A, B, C…); round *r* is set position *r* in each.
- `emom_minutes` (nullable int, 1–120) on an EMOM block: the EMOM's length. Every block of an EMOM group carries the same value.

**`workout_sets`** gains:
- `set_type` also allows `drop`.
- `drop_step` (int, default 0): a Drop Set is one row per load step at the same `position` (and `side`), steps 0, 1, 2…; they tick together.
- `missed` (bool, default false): an EMOM minute marked missed. A minute is **done** (`done_at` set), **missed** (`missed`), or **blank** (neither, fillable later).

EMOM minute *m* (1-based) of a group of *k* blocks is block `(m − 1) mod k`, set position `⌊(m − 1) / k⌋`. The rows of every minute are created with the block (blank).

Migration `0008_blocks_drops` revises `0007_programs` (additive columns, server defaults). Dexie `version(6)`: no new store; `.upgrade()` fills `group_id = null`, `emom_minutes = null`, `drop_step = 0`, `missed = false`. `SCHEMA_VERSION` = 6. No new synced table, so neither registry changes.

## Pure rules

- `workouts/logic.ts`
  - `toLoggedSets(sets)`: rows → `training-math` `LoggedSet`s, ticked only, missed and blank left out, `drop_step` carried, `pair_key` = block:position:drop_step. Used by `suggestReferenceMax` and every PR caller.
  - `timelineItems(blocks)`: blocks → timeline items (a single Exercise block, or a group: Superset / EMOM), in order.
  - `supersetRounds(group)`, `emomMinutes(group)`: the rows of each round / minute, and each minute's state.
  - `nextMinuteState`: done → missed → blank → done.
- `workouts/emom.ts`: the clock as pure state: `{ startedAt, pausedAt, pausedMs }`; `elapsedMs(state, now)`, `currentMinute`, `pause`, `resume`. Pause/Resume is exact because time is always `now − startedAt − pausedMs`, never a tick count.
- Python: `training_math` already handles `drop` and `drop_step`; add shared vectors for a Drop Set (only step 0 counts, a later heavier-e1RM step doesn't) and a Superset (each Exercise's sets count for its own PRs), run on both sides.

## Server API (`api/logging.py`)

- `BlockBody`: `kind` ∈ the three kinds; `group_id`; `emom_minutes` 1–120, required for `emom`, forbidden otherwise; `group_id` required for `superset`/`emom`.
- `SetBody`: `set_type` adds `drop`; `drop_step` 0–19 (only on `drop`); `missed` (not with `done_at`). The set's Exercise is its block's for every kind now.
- `GET /api/workouts/{id}` nests the new fields.

## Phone

- `workouts/repo.ts`: `addSuperset(workoutId, exerciseIds)`, `addSupersetRound(groupId)`, `addEmom(workoutId, exerciseIds, minutes)`, `setMinute(groupId, minute, state)` (done stamps `done_at` and the Weigh-in snapshot, missed clears it), `makeDropSet(setId)` / `addDropStep(setId)` / `removeDropStep`, `tickSet` ticks all steps of a Drop Set, `deleteSet` removes all its steps, `deleteGroup`. Every write queues in the outbox in the same transaction.
- `programs/repo.ts` `startSession`: Prescriptions sharing a `superset_group` become one Superset group; ones with `emom_minutes` become an EMOM (sharing a `superset_group` too: alternating Exercises).
- `workouts/SupersetNode.tsx`: one timeline block with a coloured rail; an A/B table per Exercise (letter + name); "Add round"; chips when closed.
- `workouts/EmomNode.tsx`: big clock (mm:ss, minute N / length), Start/Pause/Resume, big "Minute N done ✓" (never automatic), the minute grid (tap cycles done → missed → blank), each minute's load/reps.
- `workouts/useEmomClock.ts`: requestAnimationFrame/interval-driven render of `emom.ts`; beeps at each minute boundary with Web Audio (`audio.ts`: no `AudioContext` → silent); Screen Wake Lock (`wakeLock.ts`: no `navigator.wakeLock` or a rejected request → nothing, re-acquired on `visibilitychange`). The clock state is kept per device in Dexie `meta` (`emom:<groupId>`), not synced.
- Drop Set in the logbook table: the set-type cycle adds "Drop"; a drop set shows its steps as sub-rows (load + reps each) with "+ step".
- "Add Superset" and "Add EMOM" beside the Exercise picker (pick 2+ Exercises; EMOM also asks minutes).
- i18n fr + en for every string.

## Steps (failing test first, then code; commit when green)

1. [x] Shared vectors: Drop Set and Superset PR cases; Python + TS pass.
2. [x] Model + migration `0008`; drift check and round trip.
3. [x] API: kinds, group, EMOM minutes, drop steps, missed; validation; cross-athlete 404s.
4. [x] Dexie v6 + repo: Supersets, EMOM minutes, Drop Sets (fake-indexeddb).
5. [x] Pure logic: `toLoggedSets`, `timelineItems`, rounds, minutes, `emom.ts` clock (fake timers).
6. [x] `startSession` builds Supersets and EMOMs from Prescriptions.
7. [x] Superset block UI + add mid-Workout.
8. [x] Drop Set UI.
9. [x] EMOM block UI: clock, beep (fake AudioContext), Wake Lock (fake), Pause/Resume exact, minute cycling, never auto-logs.
10. [ ] Playwright spec: a Superset and an EMOM on a Pixel 7, offline.
11. [ ] Security pass, coverage pass, READMEs/GLOSSARY, PR.

## Decisions (accepted by the user, 2026-12-12)

- **D1 Superset/EMOM storage: grouped one-Exercise blocks** sharing `group_id`, with `kind` superset/emom.
- **D2 Drop Set storage: one row per step** (`drop_step`, `set_type` drop), ticked together.
- **D3 EMOM minutes: a row per minute, created blank up front**; done = `done_at`, missed = `missed`, blank = neither. Missed and blank never feed PRs.
- **D4 PRs: count as working.** Superset sets and done EMOM minutes count as working sets of their Exercise; a Drop Set counts only its first step.
