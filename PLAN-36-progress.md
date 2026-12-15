# Plan: Progress views (issue #36)

**Goal:** the phone shows Progress from its own Dexie data, offline: a Progress tab (Competition Lift cards, a Total card, weekly hard sets per Tag, a bodyweight line), a Progress section on each Exercise Sheet (e1RM curve, 1–10 rep-max table, past sets), and a summary after a Workout (new Training PRs, e1RM change, sets done vs prescribed).

Spec: issue #23 "Progress", decision ticket #19. Every figure comes from the shared e1RM engine `lib/training-math.ts` (`e1rm`, `personalRecords`) through `workouts/groups.toLoggedSets`, so the figures match the engine's test vectors by construction; the tests also replay vectors from `shared/training-math/vectors.json` through the Progress functions.

## Design

**No backend change, no migration, no Dexie version.** Everything is read from the stores that already sync: `workouts`, `workoutBlocks`, `workoutSets`, `weighIns`, `referenceMaxes`, `prescriptions`, and the cached catalog.

**Module `frontend/src/progress/`**
- `logic.ts`: pure functions, no I/O.
  - `RANGES` (`3m`, `6m` default, `1y`, `all`) and `rangeStart(range, now)`.
  - `nearestWeighIn(weighIns, date)`: the Weigh-in nearest in time to a date (ties to the earlier one), for load ÷ bodyweight.
  - `relativeLoad(load, bodyweight)`: the "×0.69 BW" figure; null without a bodyweight.
  - `history(...)`: one Exercise's done sets across merged ids, each with its Workout date, as engine sets (pairs folded, Drop Sets counted on step 0 by the engine). A weighted or assisted set ticked with no bodyweight takes the nearest Weigh-in; without any, it is left out of e1RM instead of throwing.
  - `e1rmCurve(...)`: the best e1RM per Workout, total mass and shown load, each point flagged when it set a new best (a PR mark).
  - `repMaxTable(...)`: rows 1–10, Training rep max (from `personalRecords`) and Competition rep max (Good Lifts; only row 1 can fill).
  - `currentE1rm(...)`: see decision Q2.
  - `exerciseCard(...)`: Training PR, Competition PR, current e1RM, Reference Max, a 6-month sparkline.
  - `hardSetsByWeek(...)`: per ISO week (Monday, local time) and per Exercise Tag, the count of done working, AMRAP and Drop Sets (one per Drop Set, not per step; a left/right pair is one set). Warm-ups, Uncounted Sets and missed EMOM minutes don't count. A set counts once for each Tag its Exercise carries.
  - `bodyweightLine(weighIns, range)`.
  - `estimatedTotal(...)` and `bestRealTotal(...)`: see decision Q3.
  - `workoutSummary(...)`: new Training PRs (records whose set belongs to this Workout and that beat everything before it), per Exercise the best e1RM before vs in this Workout, and per Prescription the sets done vs prescribed (reusing `programs/logic.compare`).
- `repo.ts`: reads the live rows from Dexie into one `ProgressData` snapshot.
- `hooks.ts`: TanStack queries under `LOG_KEY`, so every logging write refreshes Progress; `networkMode: "always"`.
- `charts.tsx`: small SVG charts (see Q1): `Sparkline`, `LineChart` with PR markers, `WeeklyBars`.
- `ProgressTab.tsx` at `/progress` (replaces the Placeholder), `ExerciseProgress.tsx` (a section of the Exercise Sheet), `WorkoutSummary.tsx` (see Q4), `RangePicker.tsx`.
- All text through i18next, fr and en.

**Competitions (#39, built in parallel).** On main there are no Attempts yet. `repo.ts` has one seam, `competitionAttempts(db)`, returning engine sets with `set_type: "attempt"` grouped by Competition; it returns none until #39 wires it. Competition PR, the Competition column of the rep-max table and the real Total then fill with no other change.

## Steps (test-first; each ends green and committed)

1. `logic.ts` ranges, nearest Weigh-in, relative load. *Test:* `progress/logic.test.ts` date edges, ties, no Weigh-in.
2. `history` and `e1rmCurve`, `repMaxTable`, `currentE1rm`. *Test:* replays engine vectors; merged ids; Uncounted, warm-up, Drop Set later steps out; missing bodyweight filled or skipped; PR flags.
3. `hardSetsByWeek`, `bodyweightLine`, `exerciseCard`, Totals. *Test:* week boundaries, tags, exclusions; Totals with and without attempts.
4. `workoutSummary`. *Test:* new PRs only when beaten, tie not a PR, e1RM delta, first time trained, prescribed vs done.
5. `repo.ts` + `hooks.ts`. *Test:* `progress/repo.test.ts` on fake-indexeddb: tombstones out, open sets out.
6. `charts.tsx`. *Test:* renders points, markers, empty state, accessible labels.
7. `ProgressTab`. *Test:* cards for Competition Lifts, range switch, empty state, works with the network off (MSW refuses every request).
8. `ExerciseProgress` in the Exercise Sheet. *Test:* curve toggle total ⇄ added, rep-max table, Uncounted greyed in the past sets.
9. `WorkoutSummary`. *Test:* shows after Finish with PRs, e1RM change, sets vs prescribed.
10. Playwright: a phone-only spec logs a Workout offline, finishes it, sees the summary and the Progress tab.
11. Docs: `frontend/README.md` Progress section.

## Hard-to-reverse decisions (asked)

- Q1 chart rendering, Q2 what "current e1RM" means, Q3 the estimated Total's lifts before Rulesets land, Q4 where the after-Workout summary lives. Answers recorded below.

## Decisions

- **D1 charts:** hand-rolled SVG components in `progress/charts.tsx`; no new dependency.
- **D2 current e1RM:** the all-time best e1RM (the Training PR e1RM, Good Lifts included), whatever range is picked.
- **D3 Total lifts:** a seam, `federationLifts`, that #39 wires to its Ruleset data. Until then the estimated Total sums every Competition Lift with an e1RM and says no federation is set; nothing is hard-coded.
- **D4 summary:** a card at the top of a finished Workout's page; reopening a past Workout shows it again.
