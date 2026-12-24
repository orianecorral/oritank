import type { CatalogExercise } from "../catalog/types";

/** What the Athlete's gym has, kept on this phone. */
export type PlateSet = { bar: number; plates: number[] };

export const ALL_PLATES: readonly number[] = [25, 20, 15, 10, 5, 2.5, 2, 1.25, 1, 0.5, 0.25];
export const BARS: readonly number[] = [20, 15, 10];
export const DEFAULT_PLATES: PlateSet = { bar: 20, plates: [25, 20, 15, 10, 5, 2.5, 1.25] };

const UNIT = 0.25;
const MAX_KG = 500;

/**
 * The fewest plates that make `kg`, heaviest first, and what is missing when the plates of the gym
 * cannot make it exactly. Exact rather than greedy: 30 kg out of 20s and 15s is 15 + 15.
 */
export function platesFor(kg: number, available: readonly number[]): { plates: number[]; missing: number } {
  if (!(kg > 0) || kg > MAX_KG) return { plates: [], missing: Math.max(0, kg) || 0 };
  const goal = Math.floor(kg / UNIT + 1e-6);
  const sizes = [...available].sort((a, b) => b - a).map((p) => Math.round(p / UNIT));
  const count = new Array<number>(goal + 1).fill(Infinity);
  const via = new Array<number>(goal + 1).fill(0);
  count[0] = 0;
  for (let sum = 1; sum <= goal; sum++) {
    for (const size of sizes) {
      if (size > sum || count[sum - size]! + 1 >= count[sum]!) continue;
      count[sum] = count[sum - size]! + 1;
      via[sum] = size;
    }
  }
  let sum = goal;
  while (count[sum] === Infinity) sum--;
  const missing = Math.round((kg - sum * UNIT) * 100) / 100;
  const plates: number[] = [];
  for (; sum > 0; sum -= via[sum]!) plates.push(via[sum]! * UNIT);
  return { plates: plates.sort((a, b) => b - a), missing };
}

export type Loading = { on: "bar" | "belt"; plates: number[]; missing: number };

const BARBELLS = new Set(["barbell", "olympic barbell"]);

/** Whether the load is a barbell's, bar included. */
export function usesBar(exercise: CatalogExercise | undefined, parent: CatalogExercise | undefined): boolean {
  const equipment = exercise?.equipment ?? parent?.equipment;
  return exercise?.load_kind === "external" && !!equipment && BARBELLS.has(equipment);
}

/**
 * The plates to put on for a load: per side of a barbell, or on the belt. Null where plates say
 * nothing (dumbbells, machines, no load) or when the load is lighter than the bar.
 */
export function loadingFor(
  exercise: CatalogExercise | undefined,
  parent: CatalogExercise | undefined,
  loadKg: number | null,
  { bar, plates }: PlateSet,
): Loading | null {
  if (!exercise || loadKg === null || loadKg <= 0) return null;
  if (exercise.load_kind === "weighted_bodyweight") return { on: "belt", ...platesFor(loadKg, plates) };
  if (!usesBar(exercise, parent) || loadKg < bar) return null;
  const side = platesFor((loadKg - bar) / 2, plates);
  return { on: "bar", plates: side.plates, missing: side.missing };
}
