/**
 * PR and e1RM engine: pure functions, no I/O.
 *
 * The Python twin is backend/src/oritank/training_math.py. Both must pass the shared vectors in
 * shared/training-math/vectors.json; change the three together. Field names are snake_case so the
 * vectors (and the API) can be used as they are.
 *
 * Formulas
 * - Total mass of a set, by load kind (`load_kg` is what the set stores):
 *   external: load_kg (the bar); weighted bodyweight: bodyweight_kg + load_kg (added kg);
 *   assisted: bodyweight_kg - load_kg (assistance kg); bodyweight only: bodyweight_kg;
 *   timed: no e1RM.
 * - e1RM on total mass, only for sets of 1-10 reps:
 *   with an RPE (6-10 in half steps): total * 100 / RTS_RPE_CHART[rpe][reps - 1];
 *   without: Epley, total * (1 + reps / 30), except that 1 rep is the load itself (so a single
 *   matches the chart's 100% at RPE 10 instead of being inflated by 3.3%).
 *   It is shown back as load: total (external), total - bodyweight (weighted bodyweight and
 *   bodyweight only), or bodyweight - total as assistance (assisted; a negative value means added
 *   load would be needed). The bodyweight is the one stored on that set.
 * - Training PR for one Exercise: the heaviest load_kg per rep count 1-10 (least assistance for
 *   assisted Exercises; load 0 for bodyweight only), plus the best e1RM, chosen on total mass.
 *   Warm-ups, Uncounted Sets, Drop Set steps after the first (drop_step > 0) and sets of other
 *   Exercises (a Variation is another Exercise) never count. Competition Attempts are not Training
 *   PRs, but Good Lifts feed the best e1RM.
 * - Competition PR: the heaviest Good Lift.
 * - Total of one Competition: the heaviest Good Lift per Competition Lift of its Ruleset, summed
 *   only when every lift has one.
 * - Timed Exercises: the longest hold per load.
 * - Unilateral sets are two rows, side "left" and "right", sharing a pair_key (the block and
 *   position). pairSides folds each pair into its weaker side (fewest reps; on a tie the higher
 *   RPE, then left) before PRs, e1RM and the "last time" hint; the pair is Uncounted if either
 *   side is. A pair missing a side is dropped: one side alone does not say what the weaker did.
 *
 * Ties go to the earliest set; callers pass sets oldest first. Floats are not rounded here:
 * rounding for display belongs to the interface.
 */

export type LoadKind = "external" | "weighted_bodyweight" | "assisted" | "bodyweight" | "timed";
export type Side = "left" | "right";
export type SetType = "warmup" | "working" | "amrap" | "drop" | "attempt";

/** One logged set, or one step of a Drop Set, or one Competition Attempt. */
export interface LoggedSet {
  id: string;
  exercise_id: string;
  set_type: SetType;
  load_kg?: number;
  bodyweight_kg?: number | null;
  reps?: number | null;
  duration_s?: number | null;
  rpe?: number | null;
  uncounted?: boolean;
  drop_step?: number;
  attempt_result?: "good" | "no" | null;
  side?: Side | null;
  pair_key?: string | null;
}

export interface E1rm {
  total_kg: number;
  /** Shown back as added load (or assistance, for assisted Exercises). */
  load_kg: number;
}

export interface RepMax {
  reps: number;
  load_kg: number;
  set_id: string;
}

export interface BestE1rm {
  set_id: string;
  total_kg: number;
  load_kg: number;
}

export interface CompetitionPr {
  set_id: string;
  load_kg: number;
}

export interface LongestHold {
  load_kg: number;
  duration_s: number;
  set_id: string;
}

export interface PersonalRecords {
  rep_maxes: RepMax[];
  best_e1rm: BestE1rm | null;
  competition_pr: CompetitionPr | null;
  longest_holds: LongestHold[];
}

const LOAD_KINDS: ReadonlySet<string> = new Set([
  "external",
  "weighted_bodyweight",
  "assisted",
  "bodyweight",
  "timed",
]);
export const MIN_REPS = 1;
export const MAX_REPS = 10;

/**
 * RTS RPE chart: the chart published by Reactive Training Systems (Mike Tuchscherer) as widely
 * reproduced. Percent of 1RM for 1-10 reps (index 0 = 1 rep) at RPE 6.5-10. The RPE 6 row follows
 * the chart's own rule that half an RPE step is half a rep in reserve (RPE 6 at n reps = RPE 10 at
 * n + 4 reps). Keyed by RPE.
 */
export const RTS_RPE_CHART: ReadonlyMap<number, readonly number[]> = new Map([
  [10, [100.0, 95.5, 92.2, 89.2, 86.3, 83.7, 81.1, 78.6, 76.2, 73.9]],
  [9.5, [97.8, 93.9, 90.7, 87.8, 85.0, 82.4, 79.9, 77.4, 75.1, 72.3]],
  [9, [95.5, 92.2, 89.2, 86.3, 83.7, 81.1, 78.6, 76.2, 73.9, 70.7]],
  [8.5, [93.9, 90.7, 87.8, 85.0, 82.4, 79.9, 77.4, 75.1, 72.3, 69.4]],
  [8, [92.2, 89.2, 86.3, 83.7, 81.1, 78.6, 76.2, 73.9, 70.7, 68.0]],
  [7.5, [90.7, 87.8, 85.0, 82.4, 79.9, 77.4, 75.1, 72.3, 69.4, 66.7]],
  [7, [89.2, 86.3, 83.7, 81.1, 78.6, 76.2, 73.9, 70.7, 68.0, 65.3]],
  [6.5, [87.8, 85.0, 82.4, 79.9, 77.4, 75.1, 72.3, 69.4, 66.7, 64.0]],
  [6, [86.3, 83.7, 81.1, 78.6, 76.2, 73.9, 70.7, 68.0, 65.3, 62.6]],
]);

/** What pairSides needs from a row: workout sets and LoggedSets both fit. */
export interface Sided {
  id: string;
  side?: Side | null;
  pair_key?: string | null;
  reps?: number | null;
  rpe?: number | null;
  uncounted?: boolean;
}

/** Fold each left/right pair into one set: its weaker side. Order follows the first row. */
export function pairSides<T extends Sided>(sets: T[]): T[] {
  const groups = new Map<string, Partial<Record<Side, T>>>();
  for (const s of sets) {
    if (!s.side) continue;
    const key = s.pair_key ?? s.id;
    groups.set(key, { ...groups.get(key), [s.side]: s });
  }
  const out: T[] = [];
  const seen = new Set<string>();
  for (const s of sets) {
    if (!s.side) {
      out.push(s);
      continue;
    }
    const key = s.pair_key ?? s.id;
    const { left, right } = groups.get(key)!;
    if (seen.has(key) || !left || !right) continue;
    seen.add(key);
    const weaker = sideRank(left) <= sideRank(right) ? left : right;
    out.push({ ...weaker, side: null, uncounted: Boolean(left.uncounted || right.uncounted) });
  }
  return out;
}

/** Fewer reps is weaker; on equal reps, the higher RPE (a harder set) is weaker. */
function sideRank(s: Sided): number {
  return (s.reps ?? 0) * 100 - (s.rpe ?? 0);
}

/** Percent of 1RM for `reps` (1-10) at `rpe` (6-10, half steps) from the RTS chart. */
export function rtsPercent(reps: number, rpe: number): number {
  if (!Number.isInteger(reps) || reps < MIN_REPS || reps > MAX_REPS) {
    throw new RangeError(`reps must be ${MIN_REPS}-${MAX_REPS}, got ${reps}`);
  }
  // reps is range-checked above, so the index always exists.
  return chartRow(rpe)[reps - 1]!;
}

/** The set's e1RM, or null when it has none (timed, or reps outside 1-10). */
export function e1rm(loadKind: LoadKind, s: LoggedSet): E1rm | null {
  checkLoadKind(loadKind);
  if (s.rpe != null) chartRow(s.rpe);
  const reps = s.reps;
  if (loadKind === "timed" || reps == null || reps < MIN_REPS || reps > MAX_REPS) return null;
  const total = totalMass(loadKind, s);
  let estimate: number;
  if (s.rpe != null) estimate = (total * 100) / rtsPercent(reps, s.rpe);
  else if (reps === 1) estimate = total;
  else estimate = total * (1 + reps / 30);
  return { total_kg: estimate, load_kg: shownLoad(loadKind, estimate, s) };
}

/** Training PR, Competition PR and longest holds for one Exercise. Sets go oldest first. */
export function personalRecords(
  exerciseId: string,
  loadKind: LoadKind,
  sets: readonly LoggedSet[],
): PersonalRecords {
  checkLoadKind(loadKind);
  const repMaxes = new Map<number, RepMax>();
  let best: BestE1rm | null = null;
  let competition: CompetitionPr | null = null;
  const holds = new Map<number, LongestHold>();

  for (const s of sets) {
    if (s.exercise_id !== exerciseId || !counts(s)) continue;
    const load = s.load_kg ?? 0;
    const isAttempt = s.set_type === "attempt";
    if (isAttempt && (competition === null || load > competition.load_kg)) {
      competition = { set_id: s.id, load_kg: load };
    }

    if (loadKind === "timed") {
      if (isAttempt || s.duration_s == null) continue;
      const held = holds.get(load);
      if (held === undefined || s.duration_s > held.duration_s) {
        holds.set(load, { load_kg: load, duration_s: s.duration_s, set_id: s.id });
      }
      continue;
    }

    const estimate = e1rm(loadKind, s);
    if (estimate === null) continue;
    if (best === null || estimate.total_kg > best.total_kg) {
      best = { set_id: s.id, total_kg: estimate.total_kg, load_kg: estimate.load_kg };
    }

    if (isAttempt) continue;
    const reps = s.reps as number; // e1rm() returned a value, so reps is 1-10
    const current = repMaxes.get(reps);
    if (current === undefined || beats(loadKind, load, current.load_kg)) {
      repMaxes.set(reps, { reps, load_kg: load, set_id: s.id });
    }
  }

  const byKey = <T>(m: Map<number, T>): T[] =>
    [...m.keys()].sort((a, b) => a - b).map((k) => m.get(k) as T);
  return {
    rep_maxes: byKey(repMaxes),
    best_e1rm: best,
    competition_pr: competition,
    longest_holds: byKey(holds),
  };
}

export interface CompetitionTotal {
  /** Per Competition Lift of the Ruleset, in its order: the heaviest Good Lift, or null. */
  lifts: (CompetitionPr | null)[];
  /** Their sum, only when every lift has a Good Lift (a bomb-out has no Total). */
  total_kg: number | null;
}

/**
 * The Total of one Competition. `lifts` lists, per Competition Lift of the Ruleset, the
 * Exercises that may fill it (Pull: pull-up or chin-up); `sets` are that Competition's.
 */
export function competitionTotal(lifts: readonly (readonly string[])[], sets: readonly LoggedSet[]): CompetitionTotal {
  const best: (CompetitionPr | null)[] = lifts.map(() => null);
  for (const s of sets) {
    if (s.set_type !== "attempt" || !counts(s)) continue;
    const load = s.load_kg ?? 0;
    lifts.forEach((exercises, i) => {
      const current = best[i];
      if (exercises.includes(s.exercise_id) && (current == null || load > current.load_kg)) {
        best[i] = { set_id: s.id, load_kg: load };
      }
    });
  }
  const done = best.filter((b): b is CompetitionPr => b !== null);
  const total = lifts.length > 0 && done.length === lifts.length ? done.reduce((sum, b) => sum + b.load_kg, 0) : null;
  return { lifts: best, total_kg: total };
}

function counts(s: LoggedSet): boolean {
  if (s.uncounted || s.set_type === "warmup") return false;
  if (s.set_type === "drop" && (s.drop_step ?? 0) > 0) return false;
  if (s.set_type === "attempt" && s.attempt_result !== "good") return false;
  return true;
}

function beats(loadKind: LoadKind, load: number, record: number): boolean {
  return loadKind === "assisted" ? load < record : load > record;
}

function totalMass(loadKind: LoadKind, s: LoggedSet): number {
  const load = s.load_kg ?? 0;
  if (loadKind === "external") return load;
  const bodyweight = bodyweightOf(s);
  if (loadKind === "weighted_bodyweight") return bodyweight + load;
  if (loadKind === "assisted") return bodyweight - load;
  return bodyweight; // bodyweight only
}

function shownLoad(loadKind: LoadKind, total: number, s: LoggedSet): number {
  if (loadKind === "external") return total;
  if (loadKind === "assisted") return bodyweightOf(s) - total;
  return total - bodyweightOf(s);
}

function bodyweightOf(s: LoggedSet): number {
  if (s.bodyweight_kg == null) throw new RangeError(`set ${s.id} needs a bodyweight`);
  return s.bodyweight_kg;
}

function chartRow(rpe: number): readonly number[] {
  const row = RTS_RPE_CHART.get(rpe);
  if (row === undefined) throw new RangeError(`RPE must be 6-10 in half steps, got ${rpe}`);
  return row;
}

function checkLoadKind(loadKind: string): void {
  if (!LOAD_KINDS.has(loadKind)) throw new RangeError(`unknown load kind "${loadKind}"`);
}
