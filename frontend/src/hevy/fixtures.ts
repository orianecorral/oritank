import type { HevyImportResult, HevyPreview } from "./api";

/** Invented Hevy import answers for tests: no real workout, exercise or bodyweight. */
export function hevyPreview(extra: Partial<HevyPreview> = {}): HevyPreview {
  return {
    workouts: 2,
    new: 2,
    already_imported: 0,
    first_date: "2026-01-05",
    last_date: "2026-03-30",
    exercises: [
      { title: "Test Squat", hevy_type: "weight_reps", suggested_load_kind: "external", sets: 4, workouts: 1 },
      {
        title: "Weighted Test Pull",
        hevy_type: "bodyweight_weighted",
        suggested_load_kind: "weighted_bodyweight",
        sets: 3,
        workouts: 1,
      },
    ],
    matches: [
      { name: "Test Squat", exact: { exercise_id: "sq", name: "Squat", score: 1 }, candidates: [] },
      {
        name: "Weighted Test Pull",
        exact: null,
        candidates: [{ exercise_id: "sj", name: "jump squat", score: 0.4 }],
      },
    ],
    report: [
      { code: "routines", workout: null, date: null, exercise: null, count: 1 },
      { code: "cardio_set", workout: "Mixed test day", date: "2026-03-30", exercise: "Test Run", count: 2 },
    ],
    weigh_in: null,
    ...extra,
  };
}

export function hevyResult(extra: Partial<HevyImportResult> = {}): HevyImportResult {
  return {
    imported: 2,
    already_imported: 0,
    sets: 7,
    report: hevyPreview().report,
    weigh_in: { bodyweight_kg: 77.5, measured_on: "2026-01-05" },
    ...extra,
  };
}
