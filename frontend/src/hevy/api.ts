/**
 * Hevy history import (#37): the phone side of `POST /api/hevy/preview` and `/api/hevy/import`.
 *
 * The file is the Athlete's Hevy workouts in Hevy's API shape, as their Claude Hevy connector
 * returns them. The server reads it, stores nothing but the resulting Workouts (decision H1),
 * and the phone gets those through the sync pull.
 */
import { ApiError, api } from "../api/client";
import type { MatchResult } from "../catalog/personal";
import type { LoadKind } from "../catalog/types";

/** The server's cap is 10 MiB for the whole body; the file must leave room for the rest. */
export const MAX_FILE_BYTES = 9.5 * 1024 * 1024;

export type ReportCode =
  | "routines"
  | "duplicate_workout"
  | "empty_workout"
  | "cardio_set"
  | "empty_set"
  | "out_of_range"
  | "rpe_dropped"
  | "unknown_set_type"
  | "drop_too_long"
  | "note_truncated";

export const REPORT_CODES: readonly ReportCode[] = [
  "routines",
  "duplicate_workout",
  "empty_workout",
  "cardio_set",
  "empty_set",
  "out_of_range",
  "rpe_dropped",
  "unknown_set_type",
  "drop_too_long",
  "note_truncated",
];

/** One kind of thing not imported (or changed), for one workout and exercise. */
export type ReportItem = {
  code: ReportCode;
  workout: string | null;
  /** The workout's local day, YYYY-MM-DD. */
  date: string | null;
  exercise: string | null;
  count: number;
};

export type HevyExercise = {
  title: string;
  hevy_type: string | null;
  suggested_load_kind: LoadKind | null;
  sets: number;
  workouts: number;
};

export type ImportedWeighIn = { bodyweight_kg: number; measured_on: string };

export type HevyPreview = {
  workouts: number;
  new: number;
  already_imported: number;
  first_date: string | null;
  last_date: string | null;
  exercises: HevyExercise[];
  matches: MatchResult[];
  report: ReportItem[];
  weigh_in: ImportedWeighIn | null;
};

export type HevyImportResult = {
  imported: number;
  already_imported: number;
  sets: number;
  report: ReportItem[];
  weigh_in: ImportedWeighIn | null;
};

export type RefusalCode =
  | "not_json"
  | "too_large"
  | "invalid_export"
  | "no_workouts"
  | "unresolved_exercise"
  | "bodyweight_required"
  | "too_many_exercises"
  | "busy";

const REFUSALS: readonly RefusalCode[] = [
  "not_json",
  "too_large",
  "invalid_export",
  "no_workouts",
  "unresolved_exercise",
  "bodyweight_required",
  "too_many_exercises",
  "busy",
];

/** A file the phone refuses before sending it. */
export class HevyFileError extends Error {
  readonly code: "not_json" | "too_large";

  constructor(code: "not_json" | "too_large") {
    super(code);
    this.code = code;
  }
}

/** Read the picked file as JSON. Its content is checked again, strictly, by the server. */
export async function readExport(file: Blob): Promise<unknown> {
  if (file.size > MAX_FILE_BYTES) throw new HevyFileError("too_large");
  try {
    return JSON.parse(await file.text()) as unknown;
  } catch {
    throw new HevyFileError("not_json");
  }
}

export const previewHevy = (data: unknown) => api.post<HevyPreview>("/hevy/preview", { export: data });

export const importHevy = (data: unknown, resolutions: Readonly<Record<string, string>>, bodyweightKg: number | null) =>
  api.post<HevyImportResult>("/hevy/import", { export: data, resolutions, bodyweight_kg: bodyweightKg });

/** Why a file or an import was refused, as a translation key suffix. */
export function refusalOf(error: unknown): RefusalCode | "other" {
  if (error instanceof HevyFileError) return error.code;
  const code = error instanceof ApiError ? (error.detail as { code?: unknown } | null)?.code : undefined;
  return REFUSALS.find((r) => r === code) ?? "other";
}

/** One resolved Exercise on the load kind step, with every Hevy title that named it. */
export type LoadKindRow = {
  exerciseId: string;
  titles: string[];
  current: LoadKind | null;
  /** What Hevy's exercise type points to, when it says and differs from `current`. */
  hint: LoadKind | null;
  /** What the step starts on: the current load kind, else Hevy's, else external. */
  initial: LoadKind;
};

/**
 * The load kind step: one row per resolved Exercise. A Hevy weight's meaning (bar kg, added
 * kg, assistance) comes from this load kind, so the Athlete checks it before importing.
 */
export function loadKindRows(
  exercises: readonly HevyExercise[],
  resolutions: Readonly<Record<string, string>>,
  catalog: ReadonlyMap<string, { load_kind: LoadKind }>,
): LoadKindRow[] {
  const rows = new Map<string, LoadKindRow>();
  for (const info of exercises) {
    const id = resolutions[info.title];
    if (!id) continue;
    const current = catalog.get(id)?.load_kind ?? null;
    const row = rows.get(id) ?? { exerciseId: id, titles: [], current, hint: null, initial: current ?? "external" };
    row.titles.push(info.title);
    if (row.hint === null && info.suggested_load_kind && info.suggested_load_kind !== current) {
      row.hint = info.suggested_load_kind;
      if (current === null) row.initial = info.suggested_load_kind;
    }
    rows.set(id, row);
  }
  return [...rows.values()];
}

/** The load kinds the Athlete changed: Exercise id → new load kind (a private Override). */
export function loadKindChanges(
  rows: readonly LoadKindRow[],
  chosen: Readonly<Record<string, LoadKind>>,
): Map<string, LoadKind> {
  const out = new Map<string, LoadKind>();
  for (const row of rows) {
    const kind = chosen[row.exerciseId];
    if (kind && kind !== row.current) out.set(row.exerciseId, kind);
  }
  return out;
}
