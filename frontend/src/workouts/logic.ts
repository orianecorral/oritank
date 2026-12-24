import type { LoadKind } from "../catalog/types";
import type { WorkoutSet } from "./types";

/** RPE is optional, 6 to 10 in half steps. */
export const RPE_OPTIONS: readonly number[] = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];

export const MAX_LOAD_KG = 1000;
export const MAX_BODYWEIGHT_KG = 500;
/** The app nudges for a Weigh-in when the latest one is older than this. */
export const WEIGH_IN_STALE_DAYS = 7;

const DECIMAL = /^\d+(?:[.,]\d+)?$/;

/**
 * A kg or seconds field: "12,5" and "12.5" both read 12.5. Empty is null (no value);
 * anything else, or more than the largest load, is undefined (invalid).
 */
export function parseDecimal(text: string, max = MAX_LOAD_KG): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  if (!DECIMAL.test(trimmed)) return undefined;
  const value = Number(trimmed.replace(",", "."));
  return value <= max ? value : undefined;
}

/** A reps field: a whole number from 0 to 999, null when empty, undefined when invalid. */
export function parseReps(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  if (!/^\d{1,3}$/.test(trimmed)) return undefined;
  return Number(trimmed);
}

/**
 * The mass actually moved: bodyweight plus added kg, minus assistance, or the bar.
 * Null when it depends on a bodyweight that is not known.
 */
export function totalMass(kind: LoadKind, loadKg: number | null, bodyweightKg: number | null): number | null {
  const load = loadKg ?? 0;
  switch (kind) {
    case "weighted_bodyweight":
      return bodyweightKg === null ? null : bodyweightKg + load;
    case "assisted":
      return bodyweightKg === null ? null : bodyweightKg - load;
    case "bodyweight":
      return bodyweightKg;
    default:
      return loadKg;
  }
}

/** Load kinds whose ticked sets snapshot the latest Weigh-in, and show added kg and total. */
export function needsBodyweight(kind: LoadKind): boolean {
  return kind === "weighted_bodyweight" || kind === "assisted";
}

/** A block is done once it has sets and every one is ticked. */
export function isBlockDone(sets: readonly WorkoutSet[]): boolean {
  return sets.length > 0 && sets.every((s) => s.done_at !== null);
}

/** The block that opens next: the first one, in order, that is not done. */
export function nextOpenBlock(
  blockIds: readonly string[],
  setsByBlock: ReadonlyMap<string, readonly WorkoutSet[]>,
): string | null {
  return blockIds.find((id) => !isBlockDone(setsByBlock.get(id) ?? [])) ?? null;
}

export type SetRow = { set: WorkoutSet; number: number };

/**
 * A block's sets in logbook order, numbered 1, 2, … by position; a pair and a Drop Set's steps
 * share a number. Warm-ups have numbers of their own, so the first working set is always 1.
 */
export function setRows(sets: readonly WorkoutSet[]): SetRow[] {
  const sorted = [...sets].sort((a, b) => a.position - b.position || sideOrder(a) - sideOrder(b) || a.drop_step - b.drop_step);
  const [warmups, others] = [new Map<number, number>(), new Map<number, number>()];
  const numbersOf = (s: WorkoutSet) => (isWarmup(s) ? warmups : others);
  for (const s of sorted) if (!numbersOf(s).has(s.position)) numbersOf(s).set(s.position, numbersOf(s).size + 1);
  return sorted.map((set) => ({ set, number: numbersOf(set).get(set.position) ?? 0 }));
}

export const isWarmup = (set: Pick<WorkoutSet, "set_type">): boolean => set.set_type === "warmup";

/** Last time's counterpart of a set: a warm-up answers to a warm-up, the third working set to the third. */
export function sameSetLastTime(lastTime: readonly WorkoutSet[], { set, number }: SetRow): WorkoutSet | undefined {
  return lastTime.filter((s) => isWarmup(s) === isWarmup(set))[number - 1];
}

function sideOrder(s: WorkoutSet): number {
  return s.side === "right" ? 1 : 0;
}

/** Today's (or `now`'s) local calendar date as YYYY-MM-DD. */
export function localDate(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** True when there is no Weigh-in, or the latest is more than 7 days before `now`. */
export function weighInIsStale(measuredOn: string | null, now: Date): boolean {
  if (measuredOn === null) return true;
  const [y, m, d] = measuredOn.split("-").map(Number) as [number, number, number];
  const days = (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, d)) / 86_400_000;
  return days > WEIGH_IN_STALE_DAYS;
}
