import type { CatalogExercise } from "./types";

/** Invented catalog rows for tests. */
export function exercise(id: string, name: string, extra: Partial<CatalogExercise> = {}): CatalogExercise {
  return {
    id,
    name,
    parent_id: null,
    load_kind: "external",
    load_step: 2.5,
    unilateral: false,
    body_part: null,
    equipment: null,
    muscles: {},
    steps: { en: [], fr: [] },
    tags: [],
    aliases: [],
    is_competition_lift: false,
    custom: false,
    overridden: [],
    inherits: [],
    ...extra,
  };
}

export const SQUAT = exercise("sq", "Squat", {
  tags: ["Lower"],
  aliases: ["barbell full squat", "squats"],
  is_competition_lift: true,
});
export const FRONT_SQUAT = exercise("fs", "barbell front squat", { tags: ["Lower"] });
export const SQUAT_JUMP = exercise("sj", "jump squat", { tags: ["Lower"], load_kind: "bodyweight" });
export const WEIGHTED_PULL = exercise("wp", "Weighted pull-up", {
  tags: ["Back", "Pull ups", "Upper"],
  aliases: ["tractions lestées", "weighted pullup"],
  load_kind: "weighted_bodyweight",
  is_competition_lift: true,
});
export const CURL = exercise("cu", "dumbbell curl", { tags: ["Upper"], aliases: ["curl haltère"] });

export const CATALOG = [SQUAT, FRONT_SQUAT, SQUAT_JUMP, WEIGHTED_PULL, CURL];
