# Gym split spreadsheets: structure and conventions

Research for issue #5. These are the athlete's two training-split workbooks, which Program Generation will take as input.

**Privacy:** the workbooks are personal data and are not in this repo. This note covers layout and notation only. Every example value below is invented. Where a claim points at real cells, it gives the sheet and cell range, not the value.

Sources (read with `openpyxl`: values, formulas, fills, number formats, merged ranges, data validation, conditional formatting, comments):

- **A** = `Gym split.xlsx`
- **B** = `Gym_split_S2-S5.xlsx`

## 1. What the two files are

| | A: `Gym split.xlsx` | B: `Gym_split_S2-S5.xlsx` |
|---|---|---|
| Kind of program | 8-week strength block: squat, bench and deadlift variants, weighted pull-ups, accessories | Streetlifting competition prep: muscle-up, "CU", dips, squat. Weeks 2 to 5, then a meet |
| Sheets | 1 (`Sheet1`) | 5 (`Week 2`, `Week 3`, `Week 4`, `Week 5`, `Compète`) |
| Layout | One long table with all weeks stacked | One sheet per week, plus an attempt-selection sheet |
| Columns | 6 (A to F), with no RPE column | 7 (A to G), with a separate `RPE` column |
| Sessions per week | 5 (`Jour 1` to `Jour 5`) | 6 (`Jour 1` to `Jour 6`) in weeks 2 to 4. Weekday names in week 5 |
| Data rows | A!3:158 (156 rows, Week 1 to Week 8) | Week 2!3:34, Week 3!3:32, Week 4!3:19, Week 5!3:10, Compète!3:6 |

What both files have in common:

- Formulas: none. Data validation: none. Conditional formatting: none. Cell comments: none. Frozen panes: none. Every cell is `General` format.
- The document property `creator` is `openpyxl` in both. They were likely produced by a script or tool rather than typed by hand in Excel. Every value is a literal.
- The language is a mix of French and English, in headers, exercise names and notes.
- Both are **plans**, not logs. Neither has a column for what was actually performed. The only hint of logging is the empty `Validé en S4` column in B!Compète (see section 6).

B's filename (`S2-S5`, with S = *semaine*) and its first sheet (`Week 2`) mean week 1 of that block is not in either file. A and B are separate programs: different lifts, different session counts, and the week numbers do not continue from one file to the other.

## 2. Sheet layout

Each week sheet in A!Sheet1 and in B uses the same skeleton:

- **Row 1** is a title, merged across the table width (A!A1:F1, B!A1:G1). It is bold with a blue fill. In A it is a fixed label. In B it reads `Week N — <date range>`, for example `Week 9 — 3 → 9 mars` (invented). Week 5 reads `Week N — Taper · Compète <day> <date>`. **The title is the only place the files carry dates.** Rows have no date. The date range uses `→` and French month names, with no year.
- **Row 2** is the header row (bold, blue fill):

  | Col | Header | Meaning |
  |---|---|---|
  | A | `Semaine` | Week label, `Week N`. **Repeated on every row**: the file uses long format with no merged group cells |
  | B | `Jour` | Session label. `Jour N`, or a French weekday in B!Week 5 (`Lundi`…`Samedi`) |
  | C | `Upper/Lower/Pullups` | Category or body-part tag for the row (section 4) |
  | D | `Exercice` | Exercise name, with any modifiers inline (section 5) |
  | E | `Séries x Rep` | Prescription string: sets × reps, and often the intensity too (section 3) |
  | F | `Charge` | Load: a number in kg, `PDC`, free text, or blank |
  | G | `RPE` | **B only.** RPE as a string, `7` or `7-8`. Blank on many accessory rows |

- **One row = one exercise prescription in one session.** Sessions are runs of consecutive rows that share a `Jour` value. Exercise order within a session is row order.
- A's used range goes to row 1001 (A1:F1001), but rows after 158 are empty. An importer should stop at the first fully empty row.

Column order is the same in both files, but B adds column G. **Find columns by header text, not by position.**

## 3. Prescription notation (`Séries x Rep`, column E)

This is a free-text string, and it is where most of the parsing work is. The forms below all appear (the values are invented):

| Form | Example (invented) | Meaning | Where |
|---|---|---|---|
| Sets × reps | `3 x 9` | 3 sets of 9 | A, B |
| Sets × rep range | `3 x 9-11` | 3 sets of 9 to 11 reps | A |
| Percentage of 1RM | `4 x 4 @ 73% 1RM` | Load given as a percentage of one-rep max | A, B (squat only) |
| Percentage range | `5 x 2 @ 81-84% 1RM` | Load within a percentage band | A |
| Percentage without `1RM` | `3 x 5 @ 66-71%` | Same as above, with the suffix left off | A |
| `à` instead of `@` | `1 x 1 à 101-104% 1RM` | French "at". Same meaning | A (one row) |
| RPE inside the string | `4 x 6 @ RPE 8` / `@ RPE 6-7.` / `@ RPE 8-9` | RPE target, no % | A only. B moves RPE to column G |
| AMRAP | `3 x AMRAP` / `3 x AMRAP (1 rep avant échec)` | As many reps as possible, sometimes with a reps-in-reserve note in parentheses | A |
| Per-side | `3 x 11-13 par jambe` | Reps per leg | A |
| EMOM | `Emom 7'` | Every minute on the minute for N minutes (`'` means minutes). **Reps per minute and set count are not given** | B (`MU pdc`) |
| Band assistance | `-20kg 2x4` | Band-assisted: assistance written as a negative load, then sets×reps **with no spaces**. Column F is blank | B (`MU … élastique`) |
| Empty | (blank) | Rest day or meet day | B!Week 5 |

Spacing and punctuation vary. An importer must tolerate:

- Spaces around `x`: always `S x R` with spaces, except in the band-assist form `SxR`.
- A leading space (`' 4 x 3 @ …'`), a trailing tab (`'… 12-15\t'`), and a trailing period (`'@ RPE 7-8.'`, `'… 1RM.'`).
- Decimal percentages written with a dot (`77.5%`).
- The B!Compète notes use a **decimal comma** (`1,25`). The numeric cells use real numbers.

Neither file has notation for tempo in this column, rest periods, drop sets, clusters, or per-set loads that differ. Tempo goes in the exercise name (section 5).

A grammar that covers every row observed:

```
prescription := ws* ( emom | assisted | standard )? ws* "."? ws*
standard     := INT ws* "x" ws* reps ( ws* ("@" | "à") ws* intensity )? ( ws* "par jambe" )?
reps         := INT ( "-" INT )? | "AMRAP" ( ws* "(" text ")" )?
intensity    := NUM ( "-" NUM )? "%" ( ws* "1RM" )? | "RPE" ws* NUM ( "-" NUM )?
emom         := "Emom" ws* INT "'"
assisted     := "-" NUM "kg" ws* INT "x" INT
```

## 4. Category column (`Upper/Lower/Pullups`, column C)

The header suggests three values. The files actually use these:

- A: `Lower`, `Upper`, `Back`, `Pull ups`
- B: `MU`, `Upper`, `Lower`, `Back`, `Pull ups`, plus the non-training values `Repos` (rest), `Optionnel` (optional), `Compète` (meet) in B!Week 5

Things to know about this column:

- It is **per row, not per session**. One `Jour` often mixes categories (for example a `Lower` block followed by an `Upper` block). It works more like a movement tag than a session type.
- **The same exercise gets different tags in different weeks of A.** The weighted pull-up and bodyweight pull-up rows switch between `Back` and `Pull ups`. In week 1, the deadlift-day rows are tagged `Lower`, and from week 2 they are tagged `Back` (A!C9:C11 against A!C27:C29). Do not use this column to identify an exercise.
- In B, `CU` and `Lat pulldown` are tagged `Back`, and dips are tagged `Upper`.

## 5. Exercise naming (column D)

- Names are free text, in French or English. No canonical ID exists. The same lift is written several ways:
  - Within B: `Squat` / `Back Squat` / `Squat pause` / `Squat volume`; `Lat pulldown` / `Lat Pulldown`; `MU elastique` / `MU deadstop élastique`; `Dips Lestes` (no accent) against `MU lesté` (accented).
  - Between files: A uses `Tractions lestées` and `Pull-Ups (poids corporel)`, B uses `PU`.
- Whitespace is messy. Names have trailing tabs (`'Back Squat\t'`), trailing spaces (`'Pause Squats (3 secondes en bas) '`) and leading tabs (`'\tGoblet Squat'`). **Strip `\t` as well as spaces.**
- Abbreviations (all in B):

  | Abbreviation | Meaning |
  |---|---|
  | `MU` | Muscle-up |
  | `PU` | Pull-up |
  | `CU` | **Not defined in the files.** Its place in the 4-lift meet table alongside MU, Dips and Squat suggests a weighted pull variant (likely chin-up). Needs confirmation from the athlete |
  | `pdc` / `PDC` | *poids de corps*: bodyweight |
  | `lesté` / `Lestes` / `lestées` | Weighted (load is added to bodyweight) |
  | `élastique` / `elastique` | Band-assisted |
  | `DB` | Dumbbell |
  | `RDL` | Romanian deadlift |
  | `Ez curl` | EZ-bar curl |

- Modifiers sit inside the name, in parentheses or as extra words. **They carry meaning the other columns do not**:

  | Modifier | Meaning |
  |---|---|
  | `(superset)` | Superset. See below |
  | `(single)` | Single-rep sets |
  | `(opener)` | Rehearsal of the meet opener (B!Week 4) |
  | `(focus technique)` | Technique-focused sets |
  | `(3 secondes en bas)` | Pause length at the bottom |
  | `(3-1-0)`, or `Tempo 3-1-0` with no parentheses | Tempo (eccentric-pause-concentric) |
  | `(poids corporel)` | Bodyweight |
  | `Pause`, `Tempo`, `Deficit`, `Volume`, `deadstop`, `Block Pulls` | Variant words in the name |

- **Supersets** are only marked by the `(superset)` suffix on consecutive rows (B!Week 2 rows 8 to 9, the same in Week 3). There is no group ID. Pairing has to be inferred by adjacency. In B!Week 4 only one of the two superset rows remains, but it still has the suffix, which leaves an orphan superset member.

## 6. Load (`Charge`, column F), RPE (column G) and the meet sheet

**Load (`Charge`):**

- Column F is a number in kg (int or float, `General` format), blank, `PDC` (bodyweight), or free text such as `4 ou 5` ("4 or 5", either load).
- For weighted bodyweight movements (`lesté`, `Tractions lestées`, `Dips Lestes`), the number is the **added** load, not the total.
- Loads use fractional plate steps (quarter-kilo steps such as x.25 and x.75 appear), not only 2.5 kg multiples.
- **Load is not derived from the percentage.** No formula links them, and the 1RM is not stored anywhere. In A, the same lift at different `%` on the same day can have the same `Charge`, and the same `%` in different weeks can have different `Charge` values. Treat `Charge` as an independent coach-entered value, and `%` as an intent annotation that may disagree with it.
- Accessory rows in A usually have no `Charge` (A has 91 of 156 rows filled). B fills it on most rows.

**RPE (column G, B only):**

- Strings, never numbers: `7`, `7-8`, `8-9`. Blank on most accessories.
- A puts RPE inside column E instead (`@ RPE 8`). An importer has to look in both places.

**`Compète` sheet (B):** a meet attempt-selection table, not a week.

- Columns: `Mouvement` (A), `Opener` (B), `2e essai` (C), `3e essai` (D), `Validé en S4` (E), blank (F), `Règle` (G).
- One row per competition lift.
- Attempt cells are kg numbers, except that a third attempt can be text such as `<N> ou rien` ("N or nothing").
- `Validé en S4` ("validated in week 4") has a header but **every cell is empty**. It looks like a place to record whether the week-4 opener rehearsal confirmed the attempt.
- `Règle` holds free-text French decision rules that tie attempts to training outcomes. The kinds of rule are:
  - Weekly increment caps conditional on clean singles
  - "Attempt X only if attempt Y was at RPE ≤ N in week 4"
  - "Consolidation, never a max"
  - "3rd attempt chosen from bar speed on the 2nd"

  These are progression or autoregulation rules in prose. A machine cannot read them without an NLP or manual step.

## 7. How weeks, blocks and progression appear

**Week and session encoding:**

- A: `Semaine` = `Week 1`…`Week 8` and `Jour` = `Jour 1`…`Jour 5` on every row, all in one sheet.
- B: one sheet per week. The week appears three times: in the sheet name, in the title row, and in column A. `Jour 1`…`Jour 6` in weeks 2 to 4, then weekday names in week 5. Rest days appear as rows only in week 5. In weeks 2 to 4, rest days are implicit (missing days).
- Blocks and mesocycles are **never labeled**. They can only be inferred:
  - A looks like two 4-week halves. The session template is the same throughout, but accessory slots are swapped at week 5 (for example, one lower-body accessory replaced by two others) and at week 6 (one deadlift variant replaced by block pulls). Week 8 ends with a near-max or above-max single (`1 x 1 à >100% 1RM`), which reads as a test or peak week.
  - B is a peaking block: build (weeks 2 to 3), then a reduced week with `(opener)` rehearsals (week 4), then a taper with a meet day (week 5, whose title says "Taper").

**Progression patterns.** None of these are written as rules in A or in B!Week 2 to Week 5. They can only be read off by comparing weeks:

- **Main lifts:** intensity rises week to week (higher `%` or RPE) while reps per set fall, a classic linear or step peaking pattern. Example shape (invented): `5 x 6 @ 66%` → `5 x 5 @ 71%` → `4 x 4 @ 76%` → `3 x 3 @ 82%`.
- **Volume ramps** on some secondary slots: the sets count grows by one each week at the same `% × reps`. Shape (invented): `2 x 9 @ 61%` → `3 x 9` → `4 x 9` → `5 x 9`.
- **Accessories** keep the same sets × rep range across weeks, usually with no load. That implies double progression, but the files never say so.
- **Weighted pull-ups (A)** are prescribed by RPE (`4 x 5 @ RPE N`, with N rising over the block). The load still changes in `Charge`.
- **B taper:** the number of sets and exercises shrinks each week, EMOM duration shortens, and RPE targets drop in the taper week.
- **Load holds:** the same `Charge` is kept across weeks while sets, reps or RPE change.

## 8. Inconsistencies an importer must handle

1. Two different layouts: one long sheet, against one sheet per week plus a meet sheet.
2. RPE is inside the prescription string in A and in its own column in B.
3. The category column is unstable for the same exercise across weeks (A).
4. Exercise names vary in spelling, accents, case, language and abbreviation, and nothing links variants of the same lift.
5. Stray whitespace: leading and trailing spaces and **tabs** in names and prescriptions.
6. Trailing periods, an optional `1RM` suffix, and `à` used for `@`.
7. Column F mixes types: numbers, `PDC`, `X ou Y`, and blanks.
8. Load disagrees with `%`, and no 1RM reference exists.
9. A load is written inside column E (`-Nkg SxR`) instead of F.
10. EMOM has no reps or set count.
11. Supersets are marked only by a name suffix, can be orphaned, and have no group ID.
12. Day labels switch from `Jour N` to weekday names. Rest and meet days appear as rows only in B!Week 5.
13. The week number appears up to three times in B (sheet name, title, column A). The copies agree in these files, but an importer should check that they match.
14. No year anywhere. Dates appear only in B's title rows, as French free text.
15. A's used range extends far past the data (empty rows up to 1001).
16. Meet rules are prose with decimal commas, and the `Validé en S4` column is empty.

## 9. What a Program Generation importer needs to parse

Minimum viable parse, per workbook:

1. **Detect the layout.** If a sheet has a `Semaine` header in row 2, it is a week table. If row 2 has `Mouvement` / `Opener`, it is a meet sheet. Iterate over all sheets, not only the first.
2. **Map columns by header** (`Semaine`, `Jour`, `Upper/Lower/Pullups`, `Exercice`, `Séries x Rep`, `Charge`, optional `RPE`). Skip title row 1, but keep its date range text.
3. **Normalize text:** strip spaces and tabs, normalize case and accents to build a matching key for exercise names, and keep the raw name for display.
4. **Group rows** into Week (`Semaine`) → Session (`Jour`, in row order) → prescription rows (in row order).
5. **Parse column E** with the grammar in section 3, producing sets, reps or rep range, AMRAP flag, per-side flag, intensity (a percentage, % range, or RPE/RPE range), EMOM minutes, and assistance load. Leave anything that does not parse as raw text and flag it. Do not drop it.
6. **Parse column F** into one of: kg number, bodyweight (`PDC`), alternatives (`X ou Y`), or none. Mark weighted-bodyweight exercises (`lesté` and its variants) so the load counts as added weight.
7. **Merge RPE** from column G, or from the `@ RPE` part of column E.
8. **Pull out name modifiers:** `(superset)` → pair with the adjacent row; `(opener)`, `(single)`, `(focus technique)`, tempo `N-N-N`, pause seconds.
9. **Exercise identity:** build an alias table (for example `PU` ≈ `Pull-Ups (poids corporel)`, `Squat` ≈ `Back Squat`, `Lestes` ≈ `lesté`). The files cannot settle this on their own, so the alias table needs a human-maintained mapping. Confirm `CU` with the athlete.
10. **Meet sheet:** parse the attempts (numeric or text). Store `Règle` as text, linked to its movement.

Open questions for the athlete or coach. These go to the glossary, since no `GLOSSARY.md` exists yet:

- What does `CU` mean?
- What load does "4 ou 5" refer to?
- Are the `Back` / `Pull ups` tags meaningful, or just noise?
- Is `Charge` the planned load or the load actually used?
- Is there a week 1 for block B?
- What does an EMOM set contain (reps per minute)?
