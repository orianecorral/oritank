# Plan: Exercise Catalog seed pipeline and offline browsing (issue #26)

**Goal:** a shared Exercise Catalog seeded from exercises-dataset (text only) plus oritank's own entries. The phone caches the whole catalog and searches it offline, by name, Alias or Tag.

## Source facts (checked 2026-12-10)

- `hasaneyldrm/exercises-dataset`, pinned at commit `7455efae41b330c265e7cd4b78dfa848e7ce5ebd`. **Data and instruction text are MIT.** The `images/` and `videos/` folders are Gym visual property and are never downloaded or referenced; the `image`, `gif_url`, `media_id` and `attribution` fields are dropped.
- 1,324 records. Fields kept: name, category/body part, equipment, target, muscle group, secondary muscles, and instruction steps in **en and fr only**.
- Data quirks to handle:
  - 6 exact duplicate names;
  - 5 "(side/back pov)" copies;
  - a mojibake `45в°` (should be `45°`);
  - equipment has 28 values.

## Steps (each: failing test first, then code)

1. **Seed builder** (`backend/scripts/build_catalog.py` → `backend/src/oritank/catalog/seed/catalog.json`, committed). It downloads the pinned `data/exercises.json` and writes the processed seed:
   - **Cleans names:** trims, fixes the mojibake, lowercases.
   - **Folds copies:** "(… pov)" copies and same-name duplicates fold into one entry. The lowest dataset id wins; the others are kept as `folded_ids`.
   - **Load kind** comes from equipment:
     - `body weight` → bodyweight only, or weighted bodyweight when the name says "weighted";
     - `weighted` → weighted bodyweight;
     - `assisted` or `band`/`resistance band` with "assisted" in the name → assisted;
     - plank, hang or lever holds → timed;
     - every other implement → external.
   - **Load step:** barbell/ez/olympic/trap/smith 2.5; weighted bodyweight 1.25; dumbbell/kettlebell 2; cable/leverage/sled machine 5; others 1.
   - **Tags** come from body part: chest, shoulders, upper arms, lower arms, back and neck → Upper; upper and lower legs → Lower; back → Back; waist → Core; cardio → Cardio. Pull-up and chin-up names → Pull ups; muscle-up names → MU.
   - **Attribution** block: dataset name, URL, commit, MIT notice.

   Tests: a tiny invented fixture input → the exact expected output (folding, mojibake, every load-kind rule, tags, en/fr steps, media fields gone).
2. **oritank's own entries** (`catalog/seed/oritank_entries.json`, hand-written). The Competition Lifts are Muscle-up, Weighted pull-up, Weighted chin-up, Weighted dip and Squat; the missing movements are pause squat (a Variation of Squat), box squat (Variation of Squat), hip thrust, push press, negative pull-up, dead hang, hollow rock, dragon flag and Nordic curl.
   - Each has a hand-set load kind, load step, Tags, a French name Alias and short en/fr steps written by us.
   - The absorbed dataset entries (`weighted pull-up`, `muscle up`, `barbell full squat`, `weighted tricep dips`) become Aliases of the matching own entry and are hidden as separate Exercises.
   - Generic Aliases: pullup/pull up, traction(s), chin up/chinup, dips, squat/back squat, muscle up/mu, and so on.

   Tests: absorbed ids are hidden; every own entry has a load kind, load step, Tags and fr/en text.
3. **Schema** (Alembic migration):
   - `exercises`: deterministic UUID, source, source_ref, name, parent_id, load_kind, load_step, body_part, equipment, target, muscles JSON, steps JSON {en, fr}, is_competition_lift, hidden, catalog_version;
   - `exercise_tags`;
   - `exercise_aliases`: alias and normalised alias, with the normalised alias unique per scope.

   Tests: the migration drift check stays empty; an upgrade/downgrade round trip works.
4. **`oritank seed-catalog` command.** An idempotent upsert by deterministic id. Rows that disappear from the seed are set `hidden`, never deleted, because sets may point at them. It records the seed version (a content hash). Tests: running it twice changes nothing; changing a name updates it; a removed entry is hidden, not deleted.
5. **Catalog API.** `GET /api/catalog` (signed-in) returns `{version, exercises:[…], attribution}` with an `ETag` equal to the version; a matching `If-None-Match` returns 304. Tests: auth is required, the shape is right, 304 works, hidden rows are excluded.
6. **Phone cache.**
   - Dexie `version(2)` adds `catalogExercises` (indexed by name, Tags and Aliases) and a stored catalog version.
   - `useCatalogSync()` fetches with `If-None-Match` on app open and replaces the cache when the version changes.

   Tests: the first load fills the cache; a 304 keeps it; a new version replaces it; offline uses the cache.
7. **Exercises tab.**
   - Search is accent- and case-insensitive, over names and Aliases, with French Aliases matching. It is ranked: exact, then starts-with, then contains.
   - Tag filter chips.
   - A result list showing name, Tags and load kind. Tapping a result is a no-op until the Exercise Sheet issue.

   Tests:
   - "tractions" finds Weighted pull-up's French Alias;
   - "squat" ranks Squat first;
   - the Tag filter narrows the list;
   - it works with the network off (component test plus a Playwright offline check).
8. **README** notes: how to rebuild the seed, and the attribution requirement.

## Hard-to-reverse decisions (confirm before building)

- **C1. One `exercises` table for shared and personal Exercises.** Shared rows have no owner; the custom Exercises in the next issue will be rows owned by an Athlete. Logged sets then point at a single table. The alternative, two tables, would force every set to reference "one of two places". This amends the backend README's rule that shared tables have no `athlete_id`: `exercises` is the one table that is shared *or* owned per row.
- **C2. Deterministic IDs** for seeded Exercises: a UUID derived from `exds:<dataset id>` or `oritank:<slug>`. Rebuilding the seed never changes an Exercise's identity, so logged history stays attached.
- **C3. The processed seed is committed** as JSON, built from a pinned upstream commit, so builds are reproducible and offline. Upgrading the dataset is a deliberate PR.
- **C4. The phone downloads the whole catalog** (estimated a few MB of text, gzipped smaller) with ETag caching and searches locally, rather than calling a server search API. This matches the decision that the catalog works offline.
