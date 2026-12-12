/**
 * Program Import (#34): the draft `POST /api/programs/import` returns for the review screen.
 * The server reads the .xlsx and stores nothing; the phone creates the Program rows once the
 * Athlete has reviewed the draft (decision I1), through `repo.importProgram`.
 */
import { api } from "../api/client";
import type { MatchResult } from "../catalog/personal";
import type { CatalogExercise } from "../catalog/types";
import type { Prescription } from "./types";

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** One Prescription to be, with where it was read. `exercise` is the written name. */
export type DraftRow = Pick<
  Prescription,
  | "sets"
  | "reps_min"
  | "reps_max"
  | "amrap"
  | "per_side"
  | "percent_min"
  | "percent_max"
  | "rpe_min"
  | "rpe_max"
  | "load_kg"
  | "emom_minutes"
  | "superset_group"
  | "note"
> & { sheet: string; row: number; exercise: string; tag: string | null };

export type DraftSession = {
  /** The day as written ("Jour 2"), or null when it is a weekday name. */
  label: string | null;
  weekday: number | null;
  /** The day's own label on a row without an Exercise, such as "Repos". */
  rest: string | null;
  rows: DraftRow[];
};

export type DraftWeek = { number: number; phase: string | null; sessions: DraftSession[] };

export type DraftAttempt = {
  sheet: string;
  row: number;
  exercise: string;
  opener_kg: number | null;
  second_kg: number | null;
  third_kg: number | null;
  rules: string | null;
};

export type IssueCode =
  | "unparsed_prescription"
  | "missing_prescription"
  | "unparsed_load"
  | "unparsed_rpe"
  | "rpe_conflict"
  | "orphan_superset"
  | "missing_exercise"
  | "missing_week"
  | "formula"
  | "ignored_cell"
  | "ignored_sheet"
  | "no_weeks";

export type ImportIssue = {
  code: IssueCode;
  sheet: string | null;
  row: number | null;
  column: string | null;
  text: string | null;
};

export type ImportDraft = {
  program: { name: string; note: string | null; competition_name: string | null; competition_date: string | null };
  weeks: DraftWeek[];
  attempts: DraftAttempt[];
  issues: ImportIssue[];
  matches: MatchResult[];
};

/** Why the server would not read a file at all. */
export type RefusalCode = "not_xlsx" | "too_large" | "xml_entities";

/** Send the file; the server answers with the draft. */
export function uploadWorkbook(file: File): Promise<ImportDraft> {
  const query = new URLSearchParams({ filename: file.name.slice(0, 200) });
  return api.upload<ImportDraft>(`/programs/import?${query.toString()}`, file, file.type || XLSX_TYPE);
}

/**
 * The Exercise Tags the `Upper/Lower/Pullups` column adds: for each resolved Exercise, the
 * written tags it does not carry yet (compared without case). It only ever adds; an Exercise
 * missing from the cached catalog is skipped, so its tags are never overwritten blindly.
 * Returns the full new tag list per Exercise id (the current id, after a merge).
 */
export function tagsToAdd(
  draft: Pick<ImportDraft, "weeks">,
  resolutions: Readonly<Record<string, string>>,
  catalog: ReadonlyMap<string, Pick<CatalogExercise, "id" | "tags">>,
): Map<string, string[]> {
  const wanted = new Map<string, string[]>();
  for (const row of draft.weeks.flatMap((w) => w.sessions.flatMap((s) => s.rows))) {
    const id = resolutions[row.exercise];
    if (!row.tag || !id) continue;
    const list = wanted.get(id) ?? [];
    list.push(row.tag);
    wanted.set(id, list);
  }
  const out = new Map<string, string[]>();
  for (const [id, tags] of wanted) {
    const exercise = catalog.get(id);
    if (!exercise) continue;
    const next = [...exercise.tags];
    const seen = new Set(next.map((t) => t.toLowerCase()));
    for (const tag of tags) {
      if (seen.has(tag.toLowerCase())) continue;
      seen.add(tag.toLowerCase());
      next.push(tag);
    }
    if (next.length > exercise.tags.length) out.set(exercise.id, next);
  }
  return out;
}
