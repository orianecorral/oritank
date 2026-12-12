import type { DraftRow, ImportDraft } from "./importDraft";

/** Invented import drafts for tests: no real Exercise list, load or log. */
export function draftRow(exercise: string, extra: Partial<DraftRow> = {}): DraftRow {
  return {
    sheet: "Semaine 1",
    row: 2,
    exercise,
    tag: null,
    sets: 3,
    reps_min: 5,
    reps_max: null,
    amrap: false,
    per_side: false,
    percent_min: null,
    percent_max: null,
    rpe_min: null,
    rpe_max: null,
    load_kg: null,
    emom_minutes: null,
    superset_group: null,
    note: null,
    ...extra,
  };
}

export function importDraft(extra: Partial<ImportDraft> = {}): ImportDraft {
  return {
    program: { name: "Bloc test", note: "Fédération : Test", competition_name: "Open test", competition_date: "2027-04-03" },
    weeks: [
      {
        number: 1,
        phase: "Volume",
        sessions: [
          {
            label: "Jour 1",
            weekday: null,
            rest: null,
            rows: [
              draftRow("Squats", { tag: "Lower", percent_min: 70, percent_max: 75 }),
              draftRow("Tractions pause", { row: 3, tag: "Pullups", sets: 4, reps_min: 3, rpe_min: 7, rpe_max: 8, note: "pause 2s" }),
            ],
          },
          { label: "Jour 2", weekday: null, rest: "Repos", rows: [] },
        ],
      },
      {
        number: 2,
        phase: null,
        sessions: [
          {
            label: null,
            weekday: 2,
            rest: null,
            rows: [
              draftRow("Squats", { sheet: "Semaine 2", sets: 1, reps_min: null, note: "Séries x Rep: 4 ou 5" }),
              draftRow("Dips", { sheet: "Semaine 2", row: 3, superset_group: "A", load_kg: 10 }),
              draftRow("Tractions pause", { sheet: "Semaine 2", row: 4, superset_group: "A", emom_minutes: 6 }),
            ],
          },
        ],
      },
    ],
    attempts: [
      { sheet: "Compète", row: 2, exercise: "Squats", opener_kg: 140, second_kg: 147.5, third_kg: null, rules: "152,5 ou rien" },
    ],
    issues: [
      { code: "unparsed_prescription", sheet: "Semaine 2", row: 2, column: "Séries x Rep", text: "4 ou 5" },
      { code: "ignored_sheet", sheet: "Notes", row: null, column: null, text: null },
    ],
    matches: [
      { name: "Squats", exact: { exercise_id: "sq", name: "Squat", score: 1 }, candidates: [] },
      {
        name: "Tractions pause",
        exact: null,
        candidates: [{ exercise_id: "wp", name: "Weighted pull-up", score: 0.8 }],
      },
      { name: "Dips", exact: { exercise_id: "dip", name: "Dip", score: 1 }, candidates: [] },
    ],
    ...extra,
  };
}
