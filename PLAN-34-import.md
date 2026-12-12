# Plan: Program Import from .xlsx with a review screen (issue #34)

**Goal:** turn a training-split spreadsheet into a Program **exactly as written, with no AI**. The
Athlete picks an .xlsx on the phone. The server reads it into a draft and matches the Exercise
names. The phone shows a review screen with unknown names (#27's `MatchReview`), unparseable
cells, orphan Supersets and ignored cells. Only then does it create the Program as ordinary #33
rows, so the editor opens it and sync sends it. Nothing is dropped silently.

Spec: #23 "Programs → Program Import", template contract #16, grammar from the research note on
`research/gym-split-structure` (#5). Out of scope: Export and the blank template (separate
issue), running Supersets/EMOMs in the Workout screen (#30).

## Layouts (one header-driven reader)

Every sheet is classified by its header row (searched in the first 5 rows), never by position:

- **Week table**: a header row with `Exercice`/`Exercise` and `Séries x Rep`/`Sets x Reps`.
  Columns are found by header text (fr or en): `Semaine|Week`, `Jour|Day`,
  `Upper/Lower/Pullups|Tag`, `Exercice|Exercise`, `Séries x Rep|Sets x Reps`, `Charge|Load`,
  optional `RPE`. Rows group by the `Semaine` value (`Week 3`, `Semaine 3`, `3`), falling back to
  the sheet name's number, then by `Jour` in row order.
  This covers the three layouts: the template (`Semaine N` sheets), layout A (one long sheet with
  every week stacked, RPE inside the prescription) and layout B (`Week N` sheets with a title row 1
  and an `RPE` column).
- **Attempt sheet** (`Compète`): a header row with `Mouvement|Lift` and `Opener`. Attempts are kg
  numbers (decimal comma accepted); text such as `N ou rien` is kept in `rules`.
- **`Programme` sheet** (template): label/value rows (`Nom|Name`, `Compétition|Competition`,
  `Date`, `Fédération|Federation`) and a `Semaine | Phase` table for the Week phase labels.
- **`Règles`** is read-only documentation: skipped. Any other sheet is reported as ignored.

Empty rows are skipped. Title rows above the header are not data.

## Grammar (pure module `oritank.programs.grammar`, unit-tested form by form)

- `S x R`, `S x R-R`, `S x AMRAP` (+ optional note in parentheses), spaces optional around `x`.
- Optional `@ P%`, `@ P-P%` (`1RM` suffix optional, `à` for `@`, decimal dot or comma).
- `@ RPE N` / `@ RPE N-N` inside the cell (layout A); the RPE column wins when both are given
  and they differ (flagged).
- `par jambe` / `par côté` → `per_side`.
- `Emom N'` → `emom_minutes` = N, one set per minute; `Emom N' x R` adds R reps per minute.
- Band form `-Nkg SxR` (layout B) → assistance load N.
- Tolerated: leading/trailing spaces and tabs, a trailing period.
- `Charge`: number (kg, decimal comma), `PDC` (bodyweight: no added load), a negative number
  (band assistance, stored as the positive assistance). Anything else (`4 ou 5`) is flagged and
  kept in the note.
- `RPE` column: `N` or `N-N`, 6 to 10 in half steps.
- Exercise name: parenthesised parts become the note; `(superset)` is a marker. `(opener)`,
  `(single)`, pause (`3 secondes en bas`, `pause 2s`) and tempo (`3-1-0`) are recognised;
  anything else is kept as a note too.
- Supersets: a run of consecutive `(superset)` rows in one Session shares a group label (A, B…);
  a run of one is an **orphan** (flagged, imported without a group). An EMOM Superset alternates
  minutes: each row gets `ceil(N / rows)` sets.
- Every value is checked against the #33 bounds (sets 1–99, reps 0–999, % 1–150, RPE 6–10 half
  steps, load 0–1000, EMOM 1–120); out of range is unparseable.

## Server

`POST /api/programs/import?filename=…` with the raw .xlsx as the body (no multipart dependency).
Returns the draft and the matcher's results for every distinct Exercise name; **writes nothing
and stores nothing.**

```
{ program: {name, note, competition_name, competition_date},
  weeks: [{number, phase, sessions: [{label, weekday, rows: [Row]}]}],
  attempts: [{exercise, opener_kg, second_kg, third_kg, rules, sheet, row}],
  issues: [{code, sheet, row, column, text}],
  matches: [MatchResult] }
Row = {sheet, row, exercise, tag, sets, reps_min, reps_max, amrap, per_side, percent_min,
       percent_max, rpe_min, rpe_max, load_kg, emom_minutes, superset_group, note}
```

Issue codes: `unparsed_prescription`, `unparsed_load`, `unparsed_rpe`, `rpe_conflict`,
`orphan_superset`, `missing_exercise`, `formula`, `ignored_cell`, `ignored_sheet`, `no_weeks`.

**Safety:** body capped (2 MiB) while streaming; the zip is checked before openpyxl opens it
(member count, total uncompressed size, compression ratio); any XML part with a DOCTYPE or ENTITY
declaration is refused; `defusedxml` installed so openpyxl parses with it; formulas are never
evaluated (a formula cell is flagged, not read); sheets, rows and columns read are bounded; the
bytes live only in memory for the request. A bad file is a 422 with a code, never a 500.

## Phone

- `programs/importApi.ts`: upload the file, the draft types.
- `programs/repo.ts` `importProgram(db, draft, resolutions, now)`: one transaction writing the
  Program (inactive), Weeks, Sessions, Prescriptions and Attempt Plans through the existing row
  shapes, each queued in the outbox.
- Tags: for every resolved Exercise, the `Upper/Lower/Pullups` values it is missing are added with
  `PATCH /api/exercises/{id}` (`tags` = current ∪ new); existing tags are never removed.
- `/program/import` screen (`ProgramImportPage`): pick file → upload → review (issues grouped by
  kind with sheet and row, `MatchReview` for names) → "Create Program" → the editor.
- Entry: an "Import" button on the Program list. All text in fr/en i18n.

## Steps (failing test first, then code; commit when green)

1. [x] Grammar module: every form, every tolerance, every bound (pytest).
2. [x] Workbook reader: fixtures for the three layouts generated with openpyxl in the tests
   (invented Exercises and values), the draft, the issues, Programme and Compète sheets.
3. [x] Safety: size cap, zip bomb, entity declarations, formulas, bounds (pytest).
4. [x] API route: auth, 422s, matches included, nothing written.
5. [x] Phone: `importProgram` (fake-indexeddb), tag merge.
6. [x] Phone: `ProgramImportPage` (component tests with MSW).
7. [x] Playwright spec for the import against a real backend.
8. [ ] Security pass, coverage pass, READMEs, PR.

## Decisions (accepted by the user, 2026-12-12)

- **I1 Parsing runs on the server**, in memory, with openpyxl and defusedxml. The route returns a
  draft and the matcher results. It writes nothing and stores nothing; the phone creates the rows.
- **I2 An unreadable cell is kept as a note.** The review screen flags it with its sheet and row.
  The Prescription is still created, with sets = 1 when the sets cannot be read, and the raw
  text goes in its note.
- **I3 The created Program is new and inactive**, and it opens in the editor.
- **I4 Formula cells are flagged, not read.** They are never evaluated, and no cached value is used.
