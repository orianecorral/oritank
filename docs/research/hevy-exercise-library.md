# Can Hevy's exercise library be added to the Exercise Catalog, and what would it add?

Research for [#17](https://github.com/orianecorral/oritank/issues/17). Researched 2026-12-10. Builds on [hevy-export.md](https://github.com/orianecorral/oritank/blob/research/hevy-export/docs/research/hevy-export.md) (branch `research/hevy-export`).

## Answer in brief

- **Terms: no permission to copy the library into another app.** Hevy's app terms list "databases" as Hevy's property and forbid users to "copy, distribute or commercially exploit the Services" without authorisation [S2 §16]. The developer terms do not cover a personal API key at all [S1 §1]. Where they do apply, they reserve Hevy's rights and say access "does not … extend the permitted uses" [S1 §11]. Nothing grants a licence to reuse exercise templates. Hevy is a Spanish company, so the EU database right also applies: it covers extracting "a substantial part" of a database, or systematically extracting small parts [S3 Art. 7].
- **Individual exercise names are another matter.** A title like "Bench Press (Barbell)" or "Pull Up (Weighted)" is a generic factual label. A short descriptive name is very unlikely to be a protected work, and the same names already appear in exercises-dataset. What *is* protected is the curated collection (all templates with their muscle and equipment tagging) and the thumbnails. **The thumbnails are Gym visual media**: their filenames carry Gym visual catalogue numbers, the same ids exercises-dataset uses, and [#13](https://github.com/orianecorral/oritank/issues/13) found that media needs a paid licence.
- **Library shape:** each template has `id` (8 hex characters), `title`, `type`, `primary_muscle_group`, `secondary_muscle_groups[]`, `equipment`, `is_custom` and `thumbnail_url`. I reached **267 distinct library templates** with 75 searches. The connector returns at most 5 results per query, so this is a sample, not the full count (see §2).
- **Overlap with exercises-dataset (sample of 267):** **29%** match a dataset name after normalisation. **61%** (163) match by name *or* by sharing the same Gym visual media id. After hand review, about 60% are the same movement as a dataset entry. Most matches need a Hevy-specific alias: "Lat Pulldown (Cable)" vs "cable bar lateral pulldown", "Bicycle Crunch" vs "air bike".
- **What Hevy would add for streetlifting is small.** exercises-dataset is already *stronger* on calisthenics skills: planche variants, back lever, archer pull-up, flag, skin the cat, weighted muscle-up and weighted straight-bar dip are in the dataset but not in Hevy. Hevy-only entries worth having are mostly generic powerlifting and accessory variations: Pause Squat, Box Squat, Hip Thrust (Barbell), Negative Pull Up, Dead Hang, Hollow Rock, Dragon Flag, Nordic Hamstring Curl and Hanging Knee Raise.
- **Recommendation:** do **not** import the Hevy library and do not commit Hevy titles in bulk. Instead: (1) match Hevy workouts to the catalog **at import time**, using the athlete's own workout data (`exercise_template_id` + `title`), and store the resulting mapping in the athlete's data, not in the public catalog; (2) add a short, hand-written alias list only for the movements the athlete actually logs; (3) add the few missing generic movements (pause squat, box squat, …) as **oritank-authored** catalog entries, with our own muscles and steps, not copied from Hevy.

## 1. What the terms say

### 1.1 Hevy API Developer Terms [S1]

The text was read from the developers.hevy.com JS bundle (the page is a single-page app).

- **Scope, §1:** "These Terms do not apply to personal API keys that only access data in the account that generated them." So the athlete's personal key, or the Claude connector acting for her account, is governed by the app terms (§1.2), not by these.
- **Hevy Data, §2:** "'Hevy Data' means data obtained through the API or received from Hevy for an Integration, including account, workout and routine data and any copies or transformations that can identify, link to or reconstruct the source data." Exercise templates come from `GET /v1/exercise_templates`, so for an OAuth integration they are Hevy Data.
- **Licence, §3:** "a limited, non-exclusive, non-transferable and non-sublicensable licence … to access the API and use its documentation within the authorised scope." It grants access, not a right to republish.
- **Eligible uses, §5:** "The API allows authorised users to interact with their own Hevy Data." "Workout import into another tracker and continuous sync that mirrors Hevy workouts or routines go through the standard review process and are generally less likely to receive Approval."
- **Prohibited, §6(a):** "enable workout import into another tracker or continuous sync as a core feature of a replacement tracker that mirrors Hevy workouts or routines, unless its Approval expressly covers that use". **§6(b):** "disclose Hevy Data outside the authorised use".
- **IP, §11:** "Hevy and its licensors retain their rights in the API, documentation and marks. … Access to users' data or content does not transfer ownership or extend the permitted uses."
- The app-creation form has a required checkbox: "I am not building a clone of Hevy or a competing product". oritank is a training tracker, so an OAuth integration for other users would be hard to get approved anyway.

The developer terms say nothing specific about exercise templates. Nowhere do they grant a right to copy the library into another product.

### 1.2 Hevy Terms and Conditions (app and website), effective 30 November 2026 [S2]

- **§16, Intellectual property:** "The software, design, interfaces, **databases**, trademarks, logos, graphics and original content forming part of Hevy belong to Hevy or its licensors and are protected by intellectual and industrial property law. … Hevy grants the user a limited, personal, non-exclusive, non-transferable and non-sublicensable right to use the Services for personal purposes. Unless permitted by law or expressly authorised by Hevy, users may not: a. copy, distribute or commercially exploit the Services; b. modify or create derivative works of the Services; …"
- **§16, User Content:** "The user retains the intellectual property rights they hold in photographs, comments, routines, workouts and other material uploaded or created through Hevy". The athlete's workouts, and her custom exercises, are hers.
- **§17, Rules of use:** "The user must also not use the Services for commercial purposes, including charging third parties for access to Hevy features, routines or data, without Hevy's prior written authorisation." And: "Users must not use bots, scripts or other automated means without Hevy's authorisation …" This sentence sits under "Spam and automation", and the API itself is an authorised automated channel.

### 1.3 EU database right (sui generis) [S3]

Hevy Studios, S.L. is Spanish and its terms choose Spanish law [S1 §15]. Directive 96/9/EC Art. 7(1) gives a database maker who made a "substantial investment in either the obtaining, verification or presentation of the contents" the right "to prevent extraction and/or re-utilization of the whole or of a substantial part" of the database. Art. 7(5) also forbids "repeated and systematic extraction … of insubstantial parts" when it conflicts with normal exploitation. Bulk-copying Hevy's templates (titles + type + muscles + equipment) into a public catalog is the textbook case. One title used as an alias is not.

### 1.4 Names vs the curated database

| Element | Protectable? | Reasoning |
|---|---|---|
| A single title ("Squat (Barbell)", "Chin Up (Weighted)") | Very unlikely | Short, generic, descriptive name of a movement. The same names appear in many apps and in exercises-dataset (MIT). |
| The whole set of titles with type, muscle and equipment tags | Yes: database right, plus §16 contract terms | This is Hevy's curation and investment. Copying it wholesale is the act Art. 7 and §16 target. |
| `type` semantics (`bodyweight_weighted` etc.) | Not the idea | How weighted and assisted loads work is a fact about training, and oritank needs it anyway. Model it in oritank's own terms. |
| Thumbnails | Yes, and not Hevy's to give | They are Gym visual media (§2.3), already ruled out in #13. |
| Hevy template ids (`1B2B1E7C`) | Not creative, but Hevy Data | Fine to keep in the athlete's own imported data as a foreign key. Do not publish a full id table. |

This is a reading of primary texts, not legal advice. The athlete or a lawyer should confirm it before oritank opens to other athletes.

## 2. Library shape (via the athlete's Claude Hevy connector)

Tool: `search_hevy_exercises(queries[])`, read-only. Each query returns **at most 5** templates. The results include the user's **custom** exercises (`is_custom: true`, UUID id). I excluded these, did not record them, and read no workouts.

- **Searches run:** 75 terms (pull up, chin up, dip, muscle up, squat, front/back lever, planche, row, press, curl, handstand, l-sit, weighted, pause, scapular, dead hang, hollow, Romanian, Bulgarian, …).
- **Distinct library templates reached: 267.** This is a lower bound. The full count is `page_count` × 100 from `GET /v1/exercise_templates?pageSize=100` with a Pro API key [S4], which I did not call. The public website's exercise pages give no total [S5].
- **Fields:** `id` (8 uppercase hex, e.g. `1B2B1E7C`; one seen with a non-hex `G`), `title`, `type`, `primary_muscle_group`, `secondary_muscle_groups[]`, `equipment`, `is_custom`, `thumbnail_url` (S3 URL, or `null`, e.g. "Snowboarding").
- **Title convention:** `Movement (Equipment or Modifier)`: "Bench Press (Barbell)", "Pull Up (Weighted)", "Chest Dip (Assisted)", "Squat (Bodyweight)". Grip variants use a dash: "Bench Press - Close Grip (Barbell)".

### 2.1 `type` values seen (n = 267)

| type | count | examples |
|---|---|---|
| `weight_reps` | 160 | Squat (Barbell), Bench Press (Barbell) |
| `reps_only` | 65 | Pull Up, Muscle Up, Chest Dip |
| `duration` | 17 | Front Lever Hold, L-Sit Hold, Dead Hang, Plank |
| `bodyweight_weighted` | 10 | Pull Up (Weighted), Chin Up (Weighted), Chest Dip (Weighted), Negative Pull Up |
| `distance_duration` | 6 | Running, Rowing Machine |
| `bodyweight_assisted` | 5 | Pull Up (Assisted), Pull Up (Band), Chest Dip (Assisted) |
| `short_distance_weight` | 3 | Farmers Walk, Suitcase Carry (Dumbbell) |
| `steps_duration` | 1 | Stair Machine (Steps) |

`duration`, `distance_duration`, `short_distance_weight` and `steps_duration` add to the four values noted in hevy-export.md §4. The read-side `type` still doesn't match the create-side `CustomExerciseType` enum [S4].

### 2.2 Equipment and muscles seen

- **equipment** (all 9 values of the documented enum [S4]): machine 75, none 64, barbell 56, dumbbell 38, other 11, resistance_band 10, kettlebell 5, suspension 4, plate 4. Hevy tags **pull-up, chin-up, chest dip and muscle-up as `machine`**, so its equipment field is unreliable for calisthenics.
- **primary_muscle_group** (17 of 20 enum values seen): quadriceps 35, chest 29, full_body 29, abdominals 24, lats 20, shoulders 20, upper_back 18, glutes 18, biceps 17, triceps 15, cardio 12, hamstrings 10, calves 6, forearms 5, lower_back 4, traps 4, other 1. Muscle Up and Front Lever are `full_body` with no secondaries.

### 2.3 The thumbnails are Gym visual media

Every thumbnail filename starts with a Gym visual catalogue number plus a 4-digit suffix. For example, `06521201-Pull-up_Back_thumbnail@3x.jpg` is Gym visual **0652**, which is exercises-dataset id `0652` "pull-up". Likewise `00251201-Barbell-Bench-Press` = `0025` "barbell bench press" and `13261201-Chin-Up` = `1326` "chin-up". So Hevy licenses the same Gym visual library that exercises-dataset's media comes from. For oritank this means two things:
- Hevy thumbnails are excluded for the same reason as in #13.
- The media id is a strong **join key**: 156 of the 267 Hevy templates share a Gym visual number with an exercises-dataset entry.

## 3. Overlap with exercises-dataset

Method (script run locally, not committed):
- **Name matching.** Both names were normalised: lowercased, hyphens and punctuation removed, plural `s` stripped, words sorted. The Hevy "(Equipment)" suffix was turned into the dataset's prefix style (Machine → lever, Smith Machine → smith, Cable → cable, Weighted → weighted, …). "Pull Up (Weighted)" thus matches "weighted pull-up".
- **Media matching.** Gym visual number from the thumbnail = dataset `id`.

| Measure (n = 267 sampled templates) | Count | % |
|---|---|---|
| Normalised name match | 77 | 29% |
| Same Gym visual media id | 156 | 58% |
| Name **or** media match | 163 | **61%** |

Caveats:
- A media match is not always the same movement. Hevy reuses a stand-in image in about 10 cases: "Pilates" → jackknife sit-up, "21s Bicep Curl" → barbell curl, "Clean and Jerk" → clean and press, "Toes to Bar" → hanging straight leg hip raise, "Reverse Grip Lat Pulldown (Cable)" → a seated high row.
- A few true matches are caught by neither method: "Front Lever Hold" ↔ "front lever", "Pull Up (Band)" ↔ "band assisted pull-up", "L-Sit Hold" ↔ "l-sit on floor".
- Net, **about 60% of Hevy's library describes a movement already in the catalog**, but **only about half of those match by name**. The rest need an alias: "Bicycle Crunch" ↔ "air bike", "Skullcrusher (Barbell)" ↔ "barbell lying triceps extension skull crusher", "Lat Pulldown (Machine)" ↔ "lever front pulldown".

### 3.1 Streetlifting and calisthenics

| Movement | Hevy | exercises-dataset |
|---|---|---|
| Pull-up / weighted / assisted / band | Pull Up, Pull Up (Weighted), Pull Up (Assisted), Pull Up (Band) | pull-up, weighted pull-up, assisted pull-up, band assisted pull-up |
| Chin-up / weighted | Chin Up, Chin Up (Weighted) | chin-up, weighted close grip chin-up on dip cage |
| Dip / weighted | Chest Dip, Chest Dip (Weighted), Triceps Dip (Weighted), Ring Dips | chest dip, weighted tricep dips, ring dips, **weighted straight bar dip**, chest dip on straight bar |
| Muscle-up | Muscle Up (`reps_only`); **no weighted muscle-up** | muscle up, kipping muscle up, **weighted muscle up**, weighted muscle up (on bar) |
| Back squat | Squat (Barbell), Pause Squat (Barbell), Box Squat (Barbell) | barbell full squat; **no pause or box squat** |
| Front lever | Front Lever Hold (`duration`), Front Lever Raise | front lever, front lever reps |
| Planche, back lever, archer, flag, skin the cat | **none** (searches return unrelated results) | frog/lean/straddle/full planche, back lever, archer pull up, flag, skin the cat |
| L-sit, handstand | L-Sit Hold, Handstand Hold, Handstand Push Up | l-sit on floor, handstand, handstand push-up |

**Hevy-only, relevant to the athlete:** Pause Squat (Barbell), Box Squat (Barbell), Negative Pull Up (typed `bodyweight_weighted`), Kipping Pull Up, Scapular Pull Ups (the dataset has "scapular pull-up", an alias), Dead Hang, Hollow Rock, Dragon Flag, Nordic Hamstrings Curls, Hanging Knee Raise (the dataset has only assisted and oblique versions), Hip Thrust (Barbell), Overhead Press (Barbell) (the dataset has seated and wide or close military presses, but no plain standing barbell press), and Push Press (the dataset has only dumbbell and kettlebell versions).

**Dataset-only, relevant:** weighted muscle-up, weighted straight-bar dip, the planche progressions, back lever, archer pull-up and push-up, flag, skin the cat. The athlete already keeps a *custom* weighted muscle-up in Hevy. I saw it in search results but did not record it, and an import must map it.

## 4. Recommendation

| Option | Terms risk | Value | Verdict |
|---|---|---|---|
| A. Import the whole Hevy library as catalog entries | High: §16 "databases" + "copy … the Services"; EU database right on a substantial extraction; it would also need the Gym-visual thumbnails or none | Low: about 60% duplicates. Hevy is weaker on calisthenics skills, and its muscle and equipment tags are coarse (pull-up = `machine`) | **No** |
| B. Commit Hevy titles in bulk as aliases on catalog entries | Medium: a systematic copy of every title is still extraction of the title list, in a public repo | Medium: it helps matching only for exercises the athlete has never logged | **No, not in bulk** |
| C. Map at import time from the athlete's own workouts | Low: personal key / connector on her own account [S1 §1]; her workouts are her User Content [S2 §16]; the titles arrive inside her own data | High: it covers exactly the exercises she uses, custom ones included | **Yes, primary** |
| D. A short hand-written alias list for common movements | Low: a few dozen generic names, written by us | Medium: it seeds automatic matching for C | **Yes, small** |
| E. New oritank-authored entries for missing generic movements | None: names are generic; muscles and steps are written by us | Medium: pause squat and box squat are streetlifting accessories | **Yes, for the few listed in §3.1** |

How C would work for the Hevy import (#4):
1. Read the athlete's workouts. Each exercise carries `exercise_template_id` and `title`.
2. Resolve each distinct template id to a catalog Exercise, in this order:
   - (a) the alias list from D;
   - (b) normalised name matching as in §3;
   - (c) the Gym visual number, if oritank ever stores it from exercises-dataset (no thumbnail fetch is needed: the number is in the `thumbnail_url` from the API);
   - (d) the athlete confirms or picks by hand. Custom Hevy exercises always go to (d), or become oritank Custom Exercises or Variations.
3. Store the `hevy_template_id → catalog id` map with the athlete's data, not in the repo. Keep the `type` (`bodyweight_weighted` vs `weight_reps`) on the mapping. It decides whether `weight_kg` is added load or total load (hevy-export.md §5).

A Hevy title should be added to a catalog entry's public alias list only when it is a plain generic name ("Pull Up (Weighted)", "Squat (Barbell)"), and only for movements the athlete uses. Do not script a copy of Hevy's list.

## Sources

- **[S1]** Hevy API Developer Terms of Service, https://developers.hevy.com/terms. Fetched 2026-12-10. The page is a single-page app; the text was read from its bundle `/assets/index-ClJrjjta.js`, clauses 1, 2, 3, 5, 6, 11 and 15, together with the app-creation form labels in the same bundle.
- **[S2]** Hevy Terms and Conditions, effective 30 November 2026, https://www.hevyapp.com/legal/terms-and-conditions/ (`/terms` redirects to the same text). §16 Intellectual property and User Content, §17 Rules of use. Fetched 2026-12-10.
- **[S3]** Directive 96/9/EC of the European Parliament and of the Council on the legal protection of databases, Art. 7: https://eur-lex.europa.eu/eli/dir/1996/9/oj
- **[S4]** Hevy Public API OpenAPI spec, https://api.hevyapp.com/docs.json: `ExerciseTemplate`, `GET /v1/exercise_templates` (pageSize ≤ 100, `page_count`), equipment and `MuscleGroup` enums, `CustomExerciseType`. As cited in hevy-export.md [S1].
- **[S5]** Hevy website exercise archive, https://www.hevyapp.com/exercises/. Fetched 2026-12-10; it shows no total count.
- **[S6]** exercises-dataset (hasaneyldrm/exercises-dataset), `data/exercises.json`: 1,324 entries, ids `0001`–`5201`, media attributed "© Gym visual". Local copy as used in #8.
- **Observed:** `search_hevy_exercises` via the athlete's claude.ai Hevy connector, 75 queries on 2026-12-10. Only library templates (`is_custom: false`) were recorded, as counts, enum values, ids of the form shown and short example titles. No workout data was read. The library itself is not committed.
