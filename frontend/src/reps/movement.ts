import type { CatalogExercise } from "../catalog/types";
import { RULESETS } from "../competitions/rulesets";
import { MOVEMENTS, type Movement } from "./types";

const LIFTS = new Map(
  RULESETS.flatMap((r) => r.lifts).flatMap((l) => l.exerciseIds.map((id) => [id, MOVEMENTS.find((m) => m === l.key)] as const)),
);

/** Names of other Exercises with the same movement, and of those that only sound like it. */
const NAMES: readonly (readonly [RegExp, Movement])[] = [
  [/muscle[ -]?ups?\b|\bmu\b/i, "muscle_up"],
  [/(pull|chin)[ -]?ups?\b|\btractions?\b|\bcu\b/i, "pull"],
  [/\bdips?\b/i, "dip"],
  [/\bsquats?\b/i, "squat"],
];
const NOT = /bench|banc|floor|split|single|one[ -]?(leg|arm)|pistol|hack|lying|jerk|sissy|\brow\b|calf|scapular|pulldown|jump|plyo|turkish/i;

/** How to read a video of this Exercise; null when it is none of the four lifts. */
export function movementOf(exercise: CatalogExercise | undefined, lookup: ReadonlyMap<string, CatalogExercise>): Movement | null {
  const names: string[] = [];
  for (let e = exercise, n = 0; e && n < 5; e = lookup.get(e.parent_id ?? ""), n++) {
    const lift = LIFTS.get(e.id);
    if (lift) return lift;
    names.push(e.name);
  }
  const name = names.find((n) => !NOT.test(n) && NAMES.some(([words]) => words.test(n)));
  return name === undefined || NOT.test(names[0] ?? "") ? null : NAMES.find(([words]) => words.test(name))![1];
}
