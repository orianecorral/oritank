# Plan: Exports, Program template, Journal and Records, blank template (issue #35)

**Goal:** get data out as spreadsheets. A Program exports in the standard oritank template, and
re-importing that file (#34) gives the same Program. Training data exports as a `Journal` +
`Records` workbook. A blank template with a `Règles` sheet and one invented example Week is
downloadable, with a ready-made instruction to paste to Claude.

Spec: #23 "Programs → Export", template contract #16, the #34 importer and grammar.

## The template the export writes (the round-trip contract)

The importer (#34) reads it back. The export writes only what the importer reads:

- `Programme`: `Nom`, `Compétition`, `Date de compétition` (a date cell), `Note`, a blank row,
  then a `Semaine | Phase` table (only Weeks with a phase).
- `Semaine N`, one per Week (N = position + 1): header
  `Semaine | Jour | Upper/Lower/Pullups | Exercice | Séries x Rep | Charge | RPE`, one row per
  Prescription in Session order, then Prescription order.
  - `Jour`: `Lundi · Name` (weekday and name), `Lundi` (weekday only), `Name` (name only), or
    `Jour N` (neither; N = position + 1).
  - `Upper/Lower/Pullups`: the Exercise's first Tag (the import only adds Tags, never removes).
  - `Exercice`: the Athlete's display name, then `(superset X)` when grouped, then `(note)`.
    Parentheses inside a name or a note are written as brackets, which the matcher ignores
    the same way.
  - `Séries x Rep`: `S x R`, `S x R-R`, `S x R+` (AMRAP with a minimum), `S x AMRAP`,
    `S séries` (no reps), then ` par côté`, then ` @ P%` / ` @ P-P%`. EMOM:
    `Emom N'` with the same optional ` x R…`, ` par côté` and ` @ …`.
  - `Charge`: kg as a number, negative for an assisted Exercise (assistance).
  - `RPE`: `N` or `N-N`.
  - A Session with no Prescription is one row with `Semaine` and `Jour` only. A Week with no
    Session is one row with `Semaine` only.
- `Compète` (only with Attempt Plans): `Mouvement | Opener | 2e essai | 3e essai | Règle`.
- `Règles`: what each column and spelling means (read-only; the importer skips it).

### Importer and grammar changes this needs (all additive)

1. `(superset X)`: an explicit group label (1–8 characters). Rows with the same label in a
   Session form one group and keep the label, wherever they sit; a bare `(superset)` keeps
   the #34 rule (consecutive run, next free letter, a lone one is an orphan).
2. `S x R+` and `S x R-R+`: AMRAP with a minimum. `S séries` / `S sets`: sets with no reps.
3. EMOM accepts a rep range, `+`, and the same ` @ P%` / ` @ RPE` as the standard form.
4. `Jour` cell: `Lundi · Name` gives both; `Jour N` / `Day N` gives no name (the screen
   already titles a Session "Jour N"). Sessions are keyed by the cell as written, so `Jour 1`
   and `Jour 2` stay two Sessions.
5. A row with only `Semaine` makes the Week and no Session.

Known limits, written in the `Règles` sheet and the README: an EMOM's sets come from its
minutes; two Sessions of one Week with the same written day merge; a name whose match key is
ambiguous goes to the review screen as with any import.

## Training data workbook

- `Journal`: one row per ticked set of a live Workout, oldest first, in logbook order:
  `Date | Exercice | Série | Côté | kg | Reps | Durée (s) | RPE | Type | Non comptée | Vidéo`.
  Date in the Athlete's timezone; Exercise through merges (the kept Exercise's display name);
  kg as stored (added kg / assistance); Type in French (échauffement, travail, AMRAP, dégressive);
  Vidéo `oui` when the set has a live Lift Video.
- `Records`: one row per Exercise with a counted set or a Reference Max:
  `Exercice | Max de référence | e1RM | Date e1RM | 1 rep … 10 reps`, through
  `training_math.personal_records` with the phone's rules (a set needing a bodyweight without
  one takes the nearest Weigh-in, else is left out). Competition PRs join with #39.

## Safety

- Every route is scoped to the signed-in Athlete; another Athlete's Program is a 404
  (cross-athlete tests for the Program export and the training export).
- **No formula injection:** every text cell is written as a string (`data_type = "s"`, never a
  formula) with Excel's quote prefix, so `=`, `+`, `-`, `@` stay text even when the cell is
  edited; the round trip reads the text back unchanged.
- Bounded: the training export streams nothing unbounded (one Athlete's rows).

## Steps (failing test first, then code; commit when green)

1. [x] Grammar and importer additions 1–5 (pytest, the #34 tests still green).
2. [x] `oritank.programs.exporter`: Program → template workbook; the round trip test
   (export → `read_workbook` → same Program, matches exact) over many Prescription forms.
3. [x] Blank template: same writer, `Règles` sheet, invented example Week; it imports cleanly.
4. [x] Training workbook: Journal and Records from stored rows.
5. [x] Routes: `GET /api/programs/{id}/export`, `GET /api/programs/template`,
   `GET /api/exports/training`; auth, cross-athlete 404, content type and filename.
6. [x] Formula-injection tests (names, notes, rules, phases, Program name).
7. [ ] Phone: download helper (sync first, then fetch the blob), buttons on the Program editor,
   the Program list (blank template + copy the Claude instruction) and Settings (training data);
   fr/en text; component tests with MSW.
8. [ ] Playwright: export a Program, re-import it, same Program (against a real backend).
9. [ ] Security pass, coverage pass, READMEs, PR.

## Decisions (accepted by the user, 2026-12-15)

- **E1 The .xlsx files are built on the server** with openpyxl: Program export, training data
  and the blank template. The phone syncs first, then downloads; exports need a connection.
- **E2 The grammar is extended** (additions 1–5 above), so the round trip is exact.
- **E3 A text cell is stored as text with Excel's quote prefix**: shown as written, never a
  formula, re-imported unchanged.
- **E4 The server builds the blank template** with the export's writer; the Claude instruction
  is fr/en text in the app with a Copy button next to the template download.
