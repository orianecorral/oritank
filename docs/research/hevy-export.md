# What workout history can be exported from Hevy, and how?

Research for [#4](https://github.com/orianecorral/oritank/issues/4). Researched 2026-12-10.

## Answer in brief

- **Use the public API, not the CSV export.** The API is documented field by field in an OpenAPI spec. The in-app CSV export exists, but Hevy does not document its columns. [S1][S4]
- **Auth:** a personal API key sent in the `api-key` header. The key needs **Hevy Pro**. OAuth (bearer token) also exists, but it is for third-party apps that other users connect to. [S1][S2][S5]
- **Rate limits:** 1,000 requests per 5 minutes per IP. Writes also have per-account limits. Over the limit you get HTTP 429 with an empty body and no `Retry-After`. Reads are capped at 10 workouts per page, so even a few thousand workouts take only a few hundred GETs. [S1][S3]
- **What you get:** exercises in order, sets in order, set type, `weight_kg`, `reps`, `rpe`, distance, duration, superset grouping, per-exercise notes, a workout description, the exercise template's type, muscles, equipment and custom flag, plus routines and body measurements.
- **Main gaps:** a workout carries no bodyweight; `weight_kg` means different things depending on exercise type; pinned notes have no documented read endpoint; there is no per-set timing, rest or completion data; there is no local timezone.

## 1. Two export paths

| | Public API | In-app CSV export |
|---|---|---|
| Where | `https://api.hevyapp.com/v1/...` [S1] | Profile > Settings > Export & Import Data > Export Data > "Export Workouts" / "Export Measurements" [S4] |
| Format | JSON, schema published as OpenAPI 3.0 at `https://api.hevyapp.com/docs.json` (same file at `https://developers.hevy.com/openapi.json`) [S1] | "A format that can be opened in spreadsheet programs… you may need to import or open the file as a CSV" [S4] |
| Field documentation | Full schema with types and enums [S1] | **None.** Hevy's help articles list no columns [S4][S6] |
| Pro required | Yes, for a personal API key [S2][S5] | Not stated in the help article [S4] |
| Incremental sync | Yes: `GET /v1/workouts/events?since=` [S1] | No, it is a full dump every time |
| Scriptable | Yes | No, it is generated on the phone and saved or shared by hand [S4] |

The workout export and the measurement export are separate files [S4]. **I have not verified the CSV column set** against a real export. Third-party pages describe it, but they are secondary sources, so I left them out. If the CSV matters, export one by hand and read its header row.

Hevy can import only from Strong CSVs, not from its own export [S6]. That says nothing about oritank, but it does mean the export is meant as a one-way copy.

## 2. Authentication and Pro

- The security schemes are `apiKey` (header `api-key`) and `oauth` (HTTP bearer) [S1].
- Personal key: "For your own scripts and tools, with Hevy Pro." You create it at developers.hevy.com > API key. "The API key and webhooks need Hevy Pro." [S2] The help center agrees: "API access is currently only available to Hevy Pro users." [S5]
- OAuth apps: these are for products other Hevy users connect to. One works for up to 10 accounts before Hevy reviews it. Hevy Pro is required to *create* an integration, but its *users* do not need Pro [S2, Developer terms §4].
- `GET /v1/user/info` returns `is_pro: boolean`, `weight_unit` (`kg`|`lbs`) and `distance_unit` (`kilometers`|`miles`) [S1]. Weights are always stored and returned in kg, whatever the display unit.
- The help center calls the API "still experimental, so features may change over time" [S5]. The spec's version is `0.0.1` [S1].

## 3. Rate limits [S3]

| Endpoint | Limit | Counted per |
|---|---|---|
| Every request | 1,000 per 5 minutes | IP address |
| `POST /v1/workouts` | 1,000 per 24 h | Hevy account |
| `POST /v1/routines` | 40 per 5 min | account |
| `PUT /v1/routines/{id}` | 20 per 5 min | account |
| `POST /v1/routine_folders` | 20 per 5 min | account |
| `POST /v1/pinned_notes` | 100 per 5 min | account |
| Image uploads (workout and body measurement combined) | 100 per 24 h | account |

The windows are fixed and start at your first request. A request over the limit gets **429 with an empty body and no `Retry-After`**. Account limits are shared between the personal key and every connected app [S3].

Pagination [S1]: `GET /v1/workouts`, `/routines`, `/routine_folders`, `/body_measurements` and `/workouts/events` all take `page` (1-based) and `pageSize` (**max 10**). `GET /v1/exercise_templates` allows `pageSize` up to 100. Responses carry `page` and `page_count`. `GET /v1/workouts/count` returns the total.

## 4. Data available

### Workout (`GET /v1/workouts`, `GET /v1/workouts/{id}`) [S1]

| Field | Type | Notes |
|---|---|---|
| `id` | string (UUID) | |
| `title` | string | |
| `description` | string, nullable | workout-level note |
| `routine_id` | string, nullable | the routine it was started from |
| `start_time`, `end_time` | ISO 8601 string | the live response used a `+00:00` offset, not `Z` (see §6) |
| `created_at`, `updated_at` | ISO 8601 string | |
| `media[]` | `{type: image\|video, url, thumbnail_url?}` | up to 3 per workout |
| `exercises[]` | Exercise | ordered by `index` |

### Exercise (inside a workout) [S1]

| Field | Type | Notes |
|---|---|---|
| `index` | number | order in the workout |
| `title` | string | display name at the time it was fetched, e.g. "Squat (Barbell)" |
| `notes` | string, nullable | workout-specific exercise note |
| `exercise_template_id` | string | library ids are 8 hex characters; custom ones are UUIDs (seen live) |
| `superset_id` | number, nullable | exercises sharing a value form one superset; `null` means none |
| `sets[]` | Set | |

### Set [S1]

| Field | Type | Notes |
|---|---|---|
| `index` | number | order within the exercise |
| `type` | string | `normal` \| `warmup` \| `dropset` \| `failure` |
| `weight_kg` | number, nullable | meaning depends on exercise type (see §5) |
| `reps` | number, nullable | |
| `distance_meters` | number, nullable | |
| `duration_seconds` | number, nullable | |
| `rpe` | number, nullable | on write the enum is `6, 7, 7.5, 8, 8.5, 9, 9.5, 10`, so there is no RPE below 6 and no quarter steps |
| `custom_metric` | number, nullable | only stair-machine floors or steps |

### Exercise template (`GET /v1/exercise_templates[/{id}]`) [S1]

`id`, `title`, `type` (string), `primary_muscle_group`, `secondary_muscle_groups[]`, `equipment`, `is_custom` (boolean), `thumbnail_url`.

- `equipment` enum: `none, barbell, dumbbell, kettlebell, machine, plate, resistance_band, suspension, other`.
- `MuscleGroup` enum: `abdominals, shoulders, biceps, triceps, forearms, quadriceps, hamstrings, calves, glutes, abductors, adductors, lats, upper_back, traps, lower_back, chest, cardio, neck, full_body, other`.
- The `type` values I saw in live library responses: `weight_reps`, `reps_only`, `bodyweight_weighted`, `bodyweight_assisted`. The spec's `CustomExerciseType` enum (used when *creating* a custom exercise) instead lists `weight_reps, reps_only, bodyweight_reps, bodyweight_assisted_reps, duration, weight_duration, distance_duration, short_distance_weight`. **The read-side `type` is an undocumented free string that does not match the create-side enum.** An importer should store it as-is and not reject unknown values.
- Free accounts are limited to 7 custom exercises [S1][S7].

### Exercise history (`GET /v1/exercise_history/{templateId}?start_date&end_date`) [S1]

This returns flat per-set rows: `workout_id`, `workout_title`, `workout_start_time`, `workout_end_time`, `exercise_template_id`, `weight_kg`, `reps`, `distance_meters`, `duration_seconds`, `rpe`, `custom_metric`, `set_type`. It is handy for per-lift charts. It has no notes, superset, or set index, so it is no substitute for `/workouts` in an import.

### Routines and folders [S1]

`Routine`: `id`, `title`, `folder_id`, `created_at`, `updated_at`, `exercises[]`. A routine exercise carries `index`, `title`, `rest_seconds`, `notes`, `exercise_template_id`, `superset_id` and `sets[]`. Each routine set carries `index`, `type`, `weight_kg`, `reps`, `rep_range{start,end}`, `distance_meters`, `duration_seconds` and `custom_metric`. **Routine sets have no RPE target.** `RoutineFolder`: `id`, `index`, `title`, `created_at`, `updated_at`. Free accounts are limited to 4 routines [S1].

### Body measurements (`GET /v1/body_measurements[/{date}]`) [S1]

Keyed by `date` (YYYY-MM-DD, at most one entry per day). Fields: `weight_kg`, `lean_mass_kg`, `fat_percent`, a set of circumferences (`neck_cm`, `chest_cm`, `waist`, …) and `picture_url`.

### Change feed (`GET /v1/workouts/events?since=`) [S1]

Events run newest-first and are either `{type: "updated", workout}` or `{type: "deleted", id, deleted_at}`. This is the documented way to keep a local copy in sync after a one-time import. Webhooks fire on workout save and need Pro for a personal key [S2].

## 5. Weighted and assisted calisthenics

This matters for streetlifting: weighted pull-ups, dips and muscle-ups.

- A set's `weight_kg` is **only the number the athlete typed**. Its meaning comes from the exercise template's `type` [S8][S9][S10]:
  - `bodyweight_weighted` (e.g. library "Pull Up (Weighted)", "Chest Dip (Weighted)"): `weight_kg` is the **added** load. The app computes effective load as bodyweight + added [S8][S9].
  - `bodyweight_assisted` (e.g. "Pull Up (Assisted)", "Pull Up (Band)"): `weight_kg` is the **assistance**. Effective load is bodyweight − assistance [S8][S10].
  - `reps_only` (e.g. library "Pull Up", "Muscle Up"): no weight.
  - Custom exercises can use any type. A weighted calisthenics movement saved as a custom `weight_reps` exercise is indistinguishable in the data from an external-load lift.
- **A workout carries no bodyweight.** Hevy takes it from the most recent Measurements entry [S8]. To rebuild absolute load (system mass), join each workout to `/v1/body_measurements` by date, using the latest entry on or before the workout. Hevy adds bodyweight to volume only for library exercises that use 100% of bodyweight (pull-up, chin-up, dips, handstand push-up). It never does so for custom exercises [S8][S9].
- The library has no weighted muscle-up of type `bodyweight_weighted`. In the searches I ran, "Muscle Up" in the library is `reps_only`.

## 6. Gaps a one-time import would lose or have to infer

1. **Bodyweight at session time.** It has to be joined from body measurements, which may be sparse or missing (§5).
2. **Load semantics.** These depend on `exercise_templates.type`, which is an undocumented free string, and on how the athlete set up any custom exercises.
3. **Pinned exercise notes** (cues that persist across sessions [S11]). The rate-limit page lists `POST /v1/pinned_notes` [S3] and the developer terms mention pinned notes, but **the OpenAPI spec has no GET for them** [S1]. Workout and routine exercise notes do come through.
4. **No per-set detail beyond the fields above.** There are no set timestamps, no rest actually taken (rest exists only as a routine target), and no completed/skipped flag. RPE is coarse (6–10 in 0.5 steps) and often null.
5. **No timezone.** Times come in UTC with an offset (the live response used `+00:00`; spec examples use `Z`). The athlete's local day boundary has to be assumed.
6. **No heart rate, wearable, Apple Health or Health Connect data**, and nothing social [S5][S2].
7. **Deleted workouts** are visible only through the events feed (`deleted`), and the API cannot delete anything itself [S5].
8. **The exercise `title` in a workout** reflects the current template name. History does not preserve renames. Use `exercise_template_id` as the stable key.
9. **CSV export:** the column set is undocumented and unverified, and it has no incremental mode.

## 7. Hevy MCP connector (observed)

The athlete's claude.ai Hevy connector (`get_user_workouts`, `search_hevy_exercises`, …) returned the same field names and nesting as the OpenAPI `Workout`/`Exercise`/`Set`/`ExerciseTemplate` schemas above. Its page size is also capped at 10. I inspected only shapes; no workout data is recorded here. The connector is useful for ad-hoc look-ups, but a repeatable import should call the public API directly.

## Sources

- **[S1]** Hevy Public API OpenAPI spec, fetched 2026-12-10: https://api.hevyapp.com/docs.json (reference UI: https://developers.hevy.com/docs; `api.hevyapp.com/docs` now 301-redirects there)
- **[S2]** Hevy Developers site: Overview, Authentication, Developer terms (§4, §7): https://developers.hevy.com/ , https://developers.hevy.com/authentication , https://developers.hevy.com/terms (single-page app; text read from its JS bundle)
- **[S3]** Hevy Developers: Rate limits: https://developers.hevy.com/rate-limits
- **[S4]** Hevy Help Center, "Exporting Your Data from Hevy" (updated 2026-11-15): https://help.hevyapp.com/hc/en-us/articles/43708290987415
- **[S5]** Hevy Help Center, "How to Access and Use the Hevy API" (updated 2026-12-01): https://help.hevyapp.com/hc/en-us/articles/44834585028375
- **[S6]** Hevy Help Center, "How to Import Strong App CSV Files and Export Your Data in Hevy": https://help.hevyapp.com/hc/en-us/articles/38001424401943 ; "Importing Strong Data into Hevy": https://help.hevyapp.com/hc/en-us/articles/35687878672663
- **[S7]** Hevy Help Center, "How to Create, Edit, and Duplicate Custom Exercises": https://help.hevyapp.com/hc/en-us/articles/34264544382615
- **[S8]** Hevy Help Center, "Bodyweight Exercises in Hevy: Bodyweight vs Assisted vs Weighted": https://help.hevyapp.com/hc/en-us/articles/44098622782487
- **[S9]** Hevy Help Center, "Weighted Bodyweight Exercises: Is Bodyweight Included in Volume?": https://help.hevyapp.com/hc/en-us/articles/38387131819799
- **[S10]** Hevy Help Center, "Assisted Bodyweight Exercises": https://help.hevyapp.com/hc/en-us/articles/34380762441111
- **[S11]** Hevy Help Center, "How do the exercise notes (routine and workout notes) work?": https://help.hevyapp.com/hc/en-us/articles/36011779117591
- **Observed:** the live response shape from the athlete's Hevy connector (`get_user_workouts`, `search_hevy_exercises`) on 2026-12-10, with field names and types only.
