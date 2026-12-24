/** Warm-up sets offered before an Exercise. Only a starting point: the Athlete edits, then adds them. */
import type { LoadKind } from "../catalog/types";
import type { WorkoutSet } from "./types";

export type WarmupRow = { load_kg: number | null; reps: number | null };
export type WarmupOffer = { rows: WarmupRow[]; from: "last" | "load" | null };

type Input = {
  kind: LoadKind;
  /** The first working load of the day, when known. */
  load: number | null;
  /** The Exercise's load step. */
  step: number;
  /** The empty bar, for a barbell Exercise. */
  bar: number | null;
  /** The Exercise's sets last time. */
  last: readonly WorkoutSet[];
};

const BAR_RAMP = [[0.5, 5], [0.7, 3], [0.85, 1]] as const;
/** Added kg: the first set is with bodyweight alone. */
const BELT_RAMP = [[0, 5], [0.5, 3], [0.8, 1]] as const;

/**
 * Last time's warm-ups if there were any, those as heavy as today's load left out; else a ramp up
 * to the working load, rounded down to the step.
 */
export function offerWarmups({ kind, load, step, bar, last }: Input): WarmupOffer {
  const before = last
    .filter((s) => s.set_type === "warmup")
    .map((s) => ({ load_kg: s.load_kg, reps: s.reps }))
    .filter((r) => kind === "assisted" || load === null || (r.load_kg ?? 0) < load);
  if (before.length > 0) return { rows: before, from: "last" };
  const ramps = kind === "external" ? BAR_RAMP : kind === "weighted_bodyweight" ? BELT_RAMP : null;
  if (ramps === null || load === null || load <= 0) return { rows: [{ load_kg: null, reps: 5 }], from: null };
  const down = (kg: number) => Math.round(Math.floor(kg / step + 1e-6) * step * 100) / 100;
  const ramp: WarmupRow[] = ramps.map(([share, reps]) => ({ load_kg: down(load * share), reps }));
  if (bar !== null) ramp.unshift({ load_kg: bar, reps: 8 });
  const rows = ramp.filter(({ load_kg }, i) => {
    const kg = load_kg as number;
    const lightest = bar ?? (kind === "external" ? step : 0);
    return kg < load && kg >= lightest && (i === 0 || kg > Math.max(-1, ...ramp.slice(0, i).map((r) => r.load_kg as number)));
  });
  return rows.length > 0 ? { rows, from: "load" } : { rows: [{ load_kg: null, reps: 5 }], from: null };
}
