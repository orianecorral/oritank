# Plan: Personal Exercises and the Alias matcher (issue #27)

**Goal:** each Athlete gets a private layer over the shared Exercise Catalog: overrides, custom Exercises, Variations, Merge into… and learned Aliases. It also gets one matcher that every import uses to turn a written name into an Exercise.

## Model

- **`exercise_overrides`** (owned, `SyncMixin` + `OwnedMixin`). It has one row per (Athlete, shared Exercise), and every field is nullable, with NULL meaning "use the shared value":
  - `name`, `load_kind`, `load_step`, `unilateral`;
  - `tags` (JSONB list).

  Shared rows are never written. An Athlete's own Exercises are edited in place and never get an override row.
- **`exercises.unilateral`** is a new boolean, default false. Custom Exercises use `source = "custom"` and carry `athlete_id`. This is the same table (decision C1).
- **`exercises.inherits`** is a new JSONB list. On a custom Variation it starts as `["load_kind", "load_step", "tags", "media"]`. When the catalog is read, an inherited field takes the parent's *effective* value: its override, if there is one, otherwise the parent's own value. Editing a field drops it from `inherits`, so a Variation follows its parent "until changed". `media` is only a flag for the Exercise Sheet (#32): a Variation without its own Schema already falls back to its parent's.
- **`exercise_merges`** (owned). It records `from_exercise_id → into_exercise_id` per Athlete and is unique on (athlete, from). It is always kept flat: merging B into C re-points every A → B row to A → C.
- **Athlete Aliases** use the existing `exercise_aliases` with `athlete_id` set. They are created:
  - when a display name is set (rename or custom Exercise);
  - when an import spelling is confirmed;
  - at merge time, from the merged Exercise's name and Aliases.

## Resolution: `oritank.catalog.personal`

- `effective_catalog(db, athlete)`: the visible Exercises with overrides and inheritance applied. It leaves out merged-away rows, and it returns the shared catalog name as an extra Alias so English search keeps working after a rename.
- `resolve(db, athlete, exercise_id)`: follows the merge redirect. Every write that takes an exercise id (sets in #29, Prescriptions, Alias confirmation) stores the resolved id.
- `history_ids(db, athlete, exercise_id)`: returns `{id} ∪ {every from merged into id}`. History and PR queries filter sets with `exercise_id IN history_ids(...)`, so sets logged before the merge (or queued offline with the old id) count for the kept Exercise. **How #29 plugs in:** its "sets of an Exercise" query uses `history_ids`. If #29 lands first, I rebase and add a test with real sets. If this lands first, #29 has to call it, and the PR body says so.

## Matcher: `oritank.catalog.matcher` (one module, every import)

- `match_key(text)`:
  - drop parenthesised notes;
  - `normalise_name` (lowercase, accents, punctuation);
  - singularise each word: `ies → y`, strip a final `s` or `x` on words of 4+ letters, except words ending in `ss`, `us` or `is`.

  The rule is symmetric, so "Tractions lestées (pause 2s)" and "traction lestee" give the same key.
- `match(names, candidates)` returns, for each name, either:
  - `exact`: one Exercise, when the key equals exactly one Exercise's key (its name or one of its Aliases). Athlete Aliases beat shared ones. Several Exercises on the same key is not an exact match; it goes to review;
  - or `candidates`: the top 3 close matches. The score is the best of difflib ratio and token overlap over names and Aliases, with a prefilter so a 1,300-row catalog stays fast.

  A close match is never applied.
- The matcher's input is the effective catalog, so renames, custom Exercises and merges all count.

## API: `backend/src/oritank/api/exercises.py`, all signed-in

| Route | Does |
| --- | --- |
| `POST /api/exercises` | Creates a custom Exercise. Only `name` is required; optional: `parent_id` (a Variation), `tags`, `load_kind`, `load_step`, `unilateral`. Its name becomes an Athlete Alias. |
| `PATCH /api/exercises/{id}` | On a shared row, writes the override; on an own row, edits it. A new name becomes an Athlete Alias. `null` resets an override field. |
| `POST /api/exercises/{id}/merge` `{into_id}` | Merge into…. Refused for: itself, an Exercise already merged away, or anything not visible to the Athlete (404). |
| `POST /api/exercises/match` `{names: [...]}` | Runs the matcher against the effective catalog. |
| `POST /api/exercises/aliases` `{exercise_id, alias}` | Confirms an import spelling. Upserts the Athlete Alias, so the next import is exact. |

`GET /api/catalog` serves the effective catalog. Its ETag fingerprint also covers overrides and merges (count + latest `updated_at`).

## Frontend

- `catalog/personal.ts`: API calls. After a write, the catalog is synced again.
- `catalog/ExerciseEditPage.tsx` (`/exercises/new`, `/exercises/:id/edit`):
  - name, Tags, load kind, load step, unilateral;
  - "Variation of…" (catalog search picker);
  - "Merge into…" (picker + confirm).
- `ExercisesPage`: a "New Exercise" button and a small "Edit" link per row. Tapping the row itself stays free for the Exercise Sheet (#32).
- `catalog/MatchReview.tsx`: the reusable review screen. For each unmatched name it offers the top 3, New Exercise, or Variation of…. Confirming a pick creates an Alias. Nothing is preselected or applied silently. Imports (#30/#31) render it with the `/match` result.
- No Dexie schema change: the new fields ride on `catalogExercises` rows.

## Steps (failing test first, commit when green)

1. [x] Migration `0005_personal_exercises.py` (rev `0005_personal`, down `0004_media` after rebasing onto #29 and #32), with the models. *Test:* the drift check is empty; upgrade/downgrade round trip.
2. [x] `matcher.match_key` plus test vectors: French and English, plurals, accents, notes, punctuation.
3. [x] `matcher.match`: exact (Athlete over shared), ambiguous → review, top 3 ordering, never auto on a close match.
4. [x] `personal.effective_catalog`:
   - an override changes only that Athlete;
   - reset to NULL;
   - Variation inheritance follows the parent's override until the field is changed.
5. [x] Custom Exercise and PATCH API, with display-name Aliases. *Tests:* validation; Athlete B gets a 404 on Athlete A's custom Exercise; B's catalog is unchanged by A's rename (acceptance 1).
6. [x] Merge: redirect, flattening, Alias move, re-parent own Variations, hidden from the catalog, `history_ids`/`resolve`. Acceptance 2, with PRs computed by `training_math.personal_records` over sets selected through `history_ids`. Cross-athlete: merging into another Athlete's Exercise is a 404.
7. [x] `/match` and `/aliases` API; the catalog ETag changes on override, merge and alias.
8. [x] Frontend API layer + edit page + New Exercise.
9. [x] `MatchReview` component.
10. [x] READMEs and GLOSSARY (Merge, override).

## Decisions (accepted by the user, 2026-12-11)

- **P1. Overrides:** an owned `exercise_overrides` table, one row per (Athlete, shared Exercise), nullable fields (NULL = use the shared value). Shared rows are never written.
- **P2. Merge:** a private `exercise_merges` redirect table (from → into, per Athlete, kept flat). History and PR queries select sets through `history_ids()`, so the merge works whichever of #27/#29 lands first, sets queued offline with the old id still count, and an unmerge stays possible later (tombstone the redirect row). Own Variations are **not** re-parented on disk: the effective catalog resolves `parent_id` through the redirect, which keeps an unmerge possible. Sets don't exist on main yet (#29 adds `workout_sets`): the resolver is unit-tested, and "a merge moves sets and PRs" is tested through it with a test-only set table.
- **P3. Matcher:** one Python module plus `POST /api/exercises/match`. The reusable review component takes that result as props: pick a match / New Exercise / Variation of…; confirming creates an Athlete Alias. A close match is never applied silently. No TS twin.
- **P4. Variations:** live inheritance (`inherits` list). A Variation shows the parent's current effective load kind, load step and Tags (and media, #32) until that field is edited on the Variation; editing detaches only that field. Setting a field back to `null` on an own Variation re-attaches it.
