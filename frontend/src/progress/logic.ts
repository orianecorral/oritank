/**
 * Progress (#36): pure functions over the phone's own rows, so every view works offline.
 *
 * Every PR and e1RM figure comes from the shared engine (`lib/training-math`, the twin of the
 * server's `training_math`) through `toLoggedSets`, so the figures match its test vectors:
 * warm-ups, Uncounted Sets, a Drop Set's later steps and missed EMOM minutes never count, and a
 * left/right pair counts as its weaker side. A merged-away Exercise's sets count for the kept one.
 */
import type { CatalogExercise, LoadKind } from "../catalog/types";
import {
  type BestE1rm,
  type LoggedSet,
  personalRecords,
  type PersonalRecords,
} from "../lib/training-math";
import { compare, type TargetLoad } from "../programs/logic";
import type { Prescription, ReferenceMax } from "../programs/types";
import { toLoggedSets } from "../workouts/groups";
import { localDate, setRows } from "../workouts/logic";
import type { SyncRow, WeighIn, Workout, WorkoutBlock, WorkoutSet } from "../workouts/types";

// --- inputs -------------------------------------------------------------------------------------

/** One Competition's Attempts as engine sets (`set_type: "attempt"`) and lift slots. */
export type CompetitionResult = {
  id: string;
  started_at: string;
  federation: string | null;
  attempts: LoggedSet[];
  /** Competition lift slots; a slot may have alternatives such as pull-up or chin-up. */
  liftGroups?: string[][];
};

/** Exercise alternatives for each Competition Lift slot. */
export type LiftGroups = readonly (readonly string[])[];
type LiftSelection = readonly string[] | LiftGroups | null;

/** Everything Progress reads, live rows only, as `progress/repo.loadProgress` returns it. */
export type ProgressData = {
  workouts: Workout[];
  blocks: WorkoutBlock[];
  sets: WorkoutSet[];
  weighIns: WeighIn[];
  /** Reference Maxes by Exercise id. */
  maxes: ReadonlyMap<string, ReferenceMax>;
  prescriptions: ReadonlyMap<string, Prescription>;
  competitions: CompetitionResult[];
};

/** Exercises by id; a merged-away id maps to the Exercise it was merged into. */
export type ExerciseLookup = ReadonlyMap<string, CatalogExercise>;

const live = (row: SyncRow): boolean => row.deleted_at === null;

// --- ranges and dates ---------------------------------------------------------------------------

export type Range = "3m" | "6m" | "1y" | "all";
export const RANGES: readonly Range[] = ["3m", "6m", "1y", "all"];
export const DEFAULT_RANGE: Range = "6m";
const RANGE_MONTHS: Record<Exclude<Range, "all">, number> = { "3m": 3, "6m": 6, "1y": 12 };

/** The first instant a range shows, counted back in calendar months; null for All. */
export function rangeStart(range: Range, now: Date): Date | null {
  if (range === "all") return null;
  const start = new Date(now);
  start.setMonth(start.getMonth() - RANGE_MONTHS[range]);
  return start;
}

const inRange = (at: string, start: Date | null): boolean => start === null || new Date(at) >= start;

/** Days since 1970 of a YYYY-MM-DD date, for date arithmetic free of time zones. */
function dayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

function dateOfDay(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

/** The local Monday (YYYY-MM-DD) of the week an instant falls in. */
export function weekOf(at: string): string {
  const day = dayNumber(localDate(new Date(at)));
  const weekday = (new Date(day * 86_400_000).getUTCDay() + 6) % 7; // Monday = 0
  return dateOfDay(day - weekday);
}

/** The Weigh-in nearest in days to a local date; the earlier one on a tie. */
export function nearestWeighIn(weighIns: readonly WeighIn[], date: string): WeighIn | null {
  const day = dayNumber(date);
  let best: WeighIn | null = null;
  let bestGap = Infinity;
  for (const w of [...weighIns].sort((a, b) => a.measured_on.localeCompare(b.measured_on))) {
    const gap = Math.abs(dayNumber(w.measured_on) - day);
    if (gap < bestGap) [best, bestGap] = [w, gap];
  }
  return best;
}

/**
 * Load ÷ bodyweight, the secondary "×0.69 BW" figure: the bar, or the added load of a weighted
 * bodyweight lift. Null for other load kinds and without a bodyweight. No points formula.
 */
export function relativeLoad(kind: LoadKind, loadKg: number | null, bodyweightKg: number | null): number | null {
  if (kind !== "external" && kind !== "weighted_bodyweight") return null;
  if (loadKg === null || bodyweightKg === null || !(bodyweightKg > 0)) return null;
  return loadKg / bodyweightKg;
}

// --- one Exercise -------------------------------------------------------------------------------

/** An engine set with the Workout (or Competition) it belongs to. */
export type DatedSet = LoggedSet & { workout_id: string; at: string; date: string };

const NEEDS_BODYWEIGHT: ReadonlySet<LoadKind> = new Set(["weighted_bodyweight", "assisted", "bodyweight"]);

/** Live blocks of live Workouts, by id, with their Workout. */
function liveBlocks(data: ProgressData): Map<string, { block: WorkoutBlock; workout: Workout }> {
  const workouts = new Map(data.workouts.filter(live).map((w) => [w.id, w]));
  const out = new Map<string, { block: WorkoutBlock; workout: Workout }>();
  for (const block of data.blocks) {
    const workout = workouts.get(block.workout_id);
    if (live(block) && workout) out.set(block.id, { block, workout });
  }
  return out;
}

/** The ids whose history counts for an Exercise: itself and every Exercise merged into it. */
const historyIds = (exercise: CatalogExercise): Set<string> => new Set([exercise.id, ...(exercise.merged_ids ?? [])]);

/**
 * One Exercise's counted-or-not history as engine sets, oldest first: ticked sets of live
 * Workouts (merged ids included) and Competition Attempts. A set that needs a bodyweight and has
 * none takes the nearest Weigh-in; with no Weigh-in at all it is left out, since its e1RM is unknown.
 */
export function exerciseHistory(exercise: CatalogExercise, data: ProgressData): DatedSet[] {
  const ids = historyIds(exercise);
  const blocks = liveBlocks(data);
  // Attempts come once, from `data.competitions`, dated by the Competition day.
  const rows = data.sets.filter((s) => live(s) && s.set_type !== "attempt" && ids.has(s.exercise_id) && blocks.has(s.block_id));
  const byId = new Map(rows.map((s) => [s.id, s]));
  const dated: (DatedSet & { order: string })[] = toLoggedSets(rows, exercise.id).map((s) => {
    const row = byId.get(s.id) as WorkoutSet;
    const { workout } = blocks.get(row.block_id) as { workout: Workout };
    return { ...s, ...when(workout.id, workout.started_at), order: row.done_at as string }; // toLoggedSets keeps ticked sets only
  });
  for (const competition of data.competitions) {
    for (const attempt of competition.attempts) {
      if (!ids.has(attempt.exercise_id)) continue;
      const at = when(competition.id, competition.started_at);
      dated.push({ ...attempt, exercise_id: exercise.id, ...at, order: competition.started_at });
    }
  }
  dated.sort((a, b) => a.at.localeCompare(b.at) || a.order.localeCompare(b.order));

  const out: DatedSet[] = [];
  for (const { order, ...s } of dated) {
    void order;
    if (NEEDS_BODYWEIGHT.has(exercise.load_kind) && s.bodyweight_kg == null) {
      const nearest = nearestWeighIn(data.weighIns, s.date);
      if (nearest === null) continue;
      s.bodyweight_kg = nearest.bodyweight_kg;
    }
    out.push(s);
  }
  return out;
}

function when(workoutId: string, at: string) {
  return { workout_id: workoutId, at, date: localDate(new Date(at)) };
}

export type CurvePoint = {
  workout_id: string;
  date: string;
  /** e1RM on total mass. */
  total_kg: number;
  /** The same e1RM shown back as added load (or assistance, or the bar). */
  load_kg: number;
  /** This Workout's e1RM beat every one before it. */
  pr: boolean;
};

/**
 * The e1RM curve: the best e1RM of each Workout in the range, oldest first. PR marks are
 * worked out over the whole history, so a range never invents a PR.
 */
export function e1rmCurve(exercise: CatalogExercise, history: readonly DatedSet[], start: Date | null): CurvePoint[] {
  if (exercise.load_kind === "timed") return [];
  const byWorkout = new Map<string, DatedSet[]>();
  for (const s of history) byWorkout.set(s.workout_id, [...(byWorkout.get(s.workout_id) ?? []), s]);
  const points: (CurvePoint & { at: string })[] = [];
  let best = -Infinity;
  for (const [workoutId, sets] of byWorkout) {
    const e = personalRecords(exercise.id, exercise.load_kind, sets).best_e1rm;
    if (e === null) continue;
    const first = sets[0] as DatedSet;
    points.push({ workout_id: workoutId, date: first.date, at: first.at, total_kg: e.total_kg, load_kg: e.load_kg, pr: e.total_kg > best });
    best = Math.max(best, e.total_kg);
  }
  return points.filter((p) => inRange(p.at, start)).map(({ at, ...p }) => (void at, p));
}

export type DatedLoad = { load_kg: number; date: string; set_id: string };
export type RepMaxRow = { reps: number; training: DatedLoad | null; competition: DatedLoad | null };

/**
 * The 1–10 rep-max table, Training and Competition side by side. Attempts are singles, so the
 * Competition column only fills at 1 rep (the Competition PR).
 */
export function repMaxTable(exercise: CatalogExercise, history: readonly DatedSet[]): RepMaxRow[] {
  const records = personalRecords(exercise.id, exercise.load_kind, history);
  const dateOf = new Map(history.map((s) => [s.id, s.date]));
  const dated = (load_kg: number, set_id: string): DatedLoad => ({ load_kg, set_id, date: dateOf.get(set_id) as string });
  return Array.from({ length: 10 }, (_, i) => {
    const reps = i + 1;
    const rm = records.rep_maxes.find((r) => r.reps === reps);
    const comp = reps === 1 ? records.competition_pr : null;
    return {
      reps,
      training: rm ? dated(rm.load_kg, rm.set_id) : null,
      competition: comp ? dated(comp.load_kg, comp.set_id) : null,
    };
  });
}

export type PastWorkout = { workout: Workout; date: string; sets: WorkoutSet[] };

/**
 * The list of past sets, newest Workout first, in logbook order. Every ticked set is listed,
 * warm-ups and Uncounted Sets included: the screen greys the Uncounted ones out.
 */
export function pastSets(exercise: CatalogExercise, data: ProgressData, start: Date | null): PastWorkout[] {
  const ids = historyIds(exercise);
  const blocks = liveBlocks(data);
  const byWorkout = new Map<string, PastWorkout>();
  for (const s of data.sets) {
    if (!live(s) || !ids.has(s.exercise_id) || s.done_at === null) continue;
    const entry = blocks.get(s.block_id);
    if (!entry || !inRange(entry.workout.started_at, start)) continue;
    const { workout } = entry;
    const group = byWorkout.get(workout.id) ?? { workout, date: localDate(new Date(workout.started_at)), sets: [] };
    group.sets.push(s);
    byWorkout.set(workout.id, group);
  }
  return [...byWorkout.values()]
    .sort((a, b) => b.workout.started_at.localeCompare(a.workout.started_at))
    .map((g) => ({ ...g, sets: setRows(g.sets).map((r) => r.set) }));
}

export type ExerciseCard = {
  exercise: CatalogExercise;
  /** The heaviest rep max (least assistance for assisted), with its reps. */
  trainingPr: (DatedLoad & { reps: number }) | null;
  competitionPr: DatedLoad | null;
  /** The current e1RM: the all-time best (decision D2), Good Lifts included. */
  e1rm: BestE1rm | null;
  referenceMaxKg: number | null;
  /** The Training PR's load ÷ the Weigh-in nearest to it. */
  relative: number | null;
  /** The last 6 months of the e1RM curve. */
  sparkline: CurvePoint[];
};

/** One Progress tab card. */
export function exerciseCard(exercise: CatalogExercise, data: ProgressData, now: Date): ExerciseCard {
  const history = exerciseHistory(exercise, data);
  const records: PersonalRecords = personalRecords(exercise.id, exercise.load_kind, history);
  const dateOf = new Map(history.map((s) => [s.id, s.date]));
  const assisted = exercise.load_kind === "assisted";
  let top: PersonalRecords["rep_maxes"][number] | null = null;
  for (const rm of records.rep_maxes) {
    if (top === null || (assisted ? rm.load_kg < top.load_kg : rm.load_kg > top.load_kg)) top = rm;
  }
  const trainingPr = top ? { reps: top.reps, load_kg: top.load_kg, set_id: top.set_id, date: dateOf.get(top.set_id) as string } : null;
  const comp = records.competition_pr;
  const bodyweight = trainingPr
    ? (nearestWeighIn(data.weighIns, trainingPr.date)?.bodyweight_kg ??
      history.find((s) => s.id === trainingPr.set_id)?.bodyweight_kg ??
      null)
    : null;
  return {
    exercise,
    trainingPr,
    competitionPr: comp ? { ...comp, date: dateOf.get(comp.set_id) as string } : null,
    e1rm: records.best_e1rm,
    referenceMaxKg: data.maxes.get(exercise.id)?.max_kg ?? null,
    relative: trainingPr ? relativeLoad(exercise.load_kind, trainingPr.load_kg, bodyweight) : null,
    sparkline: e1rmCurve(exercise, history, rangeStart("6m", now)),
  };
}

// --- the whole log ------------------------------------------------------------------------------

export type WeekCount = { week: string; byTag: Record<string, number> };
/** `tags` sorted; "" stands for an Exercise with no Tag. */
export type HardSets = { tags: string[]; weeks: WeekCount[] };

const HARD: ReadonlySet<string> = new Set(["working", "amrap", "drop"]);

/**
 * Weekly hard sets per Exercise Tag: done working, AMRAP and Drop Sets (a Drop Set once, a
 * left/right pair once), never warm-ups, Uncounted Sets or missed EMOM minutes. A set counts
 * once for each Tag of its Exercise. Weeks run Monday to Sunday, local time, from the range start
 * (or the first logged week) to the current week, empty weeks included.
 */
export function hardSetsByWeek(data: ProgressData, exercises: ExerciseLookup, start: Date | null, now: Date): HardSets {
  const blocks = liveBlocks(data);
  const rows = data.sets.filter((s) => live(s) && blocks.has(s.block_id));
  const startedAt = new Map(rows.map((s) => [s.id, (blocks.get(s.block_id) as { workout: Workout }).workout.started_at]));
  const counts = new Map<string, Record<string, number>>();
  const tags = new Set<string>();
  for (const s of toLoggedSets(rows)) {
    if (!HARD.has(s.set_type) || s.uncounted || (s.drop_step as number) > 0) continue; // toLoggedSets sets drop_step
    const at = startedAt.get(s.id) as string;
    if (!inRange(at, start)) continue;
    const week = weekOf(at);
    const own = exercises.get(s.exercise_id)?.tags ?? [];
    const byTag = counts.get(week) ?? {};
    for (const tag of own.length > 0 ? own : [""]) {
      byTag[tag] = (byTag[tag] ?? 0) + 1;
      tags.add(tag);
    }
    counts.set(week, byTag);
  }
  if (counts.size === 0) return { tags: [], weeks: [] };

  const first = start ? weekOf(start.toISOString()) : [...counts.keys()].sort()[0]!;
  const last = weekOf(now.toISOString());
  const weeks: WeekCount[] = [];
  for (let day = dayNumber(first); day <= dayNumber(last); day += 7) {
    const week = dateOfDay(day);
    weeks.push({ week, byTag: counts.get(week) ?? {} });
  }
  return { tags: [...tags].sort(), weeks };
}

export type BodyweightPoint = { date: string; kg: number };

/** The bodyweight line: live Weigh-ins in the range, oldest first. */
export function bodyweightLine(weighIns: readonly WeighIn[], start: Date | null): BodyweightPoint[] {
  const from = start ? localDate(start) : null;
  return weighIns
    .filter((w) => live(w) && (from === null || w.measured_on >= from))
    .sort((a, b) => a.measured_on.localeCompare(b.measured_on))
    .map((w) => ({ date: w.measured_on, kg: w.bodyweight_kg }));
}

export type EstimatedTotal = {
  total_kg: number;
  parts: { exercise_id: string; load_kg: number }[];
  /** Lifts that count but have no e1RM yet. */
  missing: string[];
};

/**
 * The estimated Total: current e1RMs added up as shown loads (the bar, or the added kg of a
 * weighted lift). The selection contains each federation lift slot and its Exercise alternatives;
 * when no federation is known, every Competition Lift card counts. Null when no lift has an e1RM.
 */
export function estimatedTotal(
  cards: readonly Pick<ExerciseCard, "exercise" | "e1rm">[],
  liftSelection: LiftSelection,
): EstimatedTotal | null {
  const byId = new Map(cards.map((c) => [c.exercise.id, c]));
  const groups = selectionGroups(liftSelection) ?? cards.map((c) => [c.exercise.id]);
  const parts: EstimatedTotal["parts"] = [];
  const missing: string[] = [];
  for (const group of groups) {
    const best = group
      .map((id) => ({ id, e1rm: byId.get(id)?.e1rm }))
      .filter((item) => item.e1rm !== null && item.e1rm !== undefined)
      .sort((a, b) => (b.e1rm?.load_kg ?? 0) - (a.e1rm?.load_kg ?? 0))[0];
    if (best?.e1rm) parts.push({ exercise_id: best.id, load_kg: best.e1rm.load_kg });
    else if (group[0]) missing.push(group[0]);
  }
  if (parts.length === 0) return null;
  return { total_kg: parts.reduce((sum, p) => sum + p.load_kg, 0), parts, missing };
}

export type RealTotal = { competition_id: string; date: string; total_kg: number };

/**
 * The best real Total: within one Competition, the best Good Lift per lift added up. With the
 * federation's lifts, a Competition counts only with a Good Lift on each of them.
 */
export function bestRealTotal(
  competitions: readonly CompetitionResult[],
  exercises: ExerciseLookup,
  liftSelection: LiftSelection,
): RealTotal | null {
  let best: RealTotal | null = null;
  for (const c of competitions) {
    const top = new Map<string, number>();
    for (const a of c.attempts) {
      if (a.attempt_result !== "good") continue;
      const id = exercises.get(a.exercise_id)?.id ?? a.exercise_id;
      top.set(id, Math.max(top.get(id) ?? -Infinity, a.load_kg ?? 0));
    }
    const groups = c.liftGroups ?? selectionGroups(liftSelection) ?? [...top.keys()].map((id) => [id]);
    const bestByGroup = groups.map((group) => Math.max(...group.map((id) => top.get(exercises.get(id)?.id ?? id) ?? -Infinity)));
    if (bestByGroup.length === 0 || bestByGroup.some((kg) => !Number.isFinite(kg))) continue;
    const total = bestByGroup.reduce((sum, kg) => sum + kg, 0);
    if (best === null || total > best.total_kg) {
      best = { competition_id: c.id, date: localDate(new Date(c.started_at)), total_kg: total };
    }
  }
  return best;
}

function selectionGroups(selection: LiftSelection): LiftGroups | null {
  if (selection === null) return null;
  if (selection.length === 0) return [];
  return typeof selection[0] === "string"
    ? (selection as readonly string[]).map((id) => [id])
    : (selection as LiftGroups);
}

// --- after a Workout ----------------------------------------------------------------------------

export type NewPr =
  | { kind: "rep_max"; reps: number; load_kg: number; previous_kg: number | null }
  | { kind: "hold"; load_kg: number; duration_s: number; previous_s: number | null };

export type SummaryExercise = {
  exercise: CatalogExercise;
  newPrs: NewPr[];
  /** The best e1RM before this Workout and in it; null for timed Exercises or without one. */
  e1rm: { before: BestE1rm | null; after: BestE1rm; newBest: boolean } | null;
};

export type SummaryPrescription = { exercise_id: string; prescribed: number; done: number; asWritten: boolean };

export type WorkoutSummaryData = { exercises: SummaryExercise[]; prescribed: SummaryPrescription[] };

/**
 * The summary after a Workout: per Exercise trained, the Training PRs it set (records held by
 * one of its sets that beat everything logged before it; a tie is not a PR) and its best e1RM
 * against the best before it; then, per Prescription, sets done against sets prescribed.
 */
export function workoutSummary(
  workoutId: string,
  data: ProgressData,
  exercises: ExerciseLookup,
  targetOf: (rx: Prescription) => TargetLoad | null,
): WorkoutSummaryData {
  const workout = data.workouts.find((w) => w.id === workoutId && live(w));
  if (!workout) return { exercises: [], prescribed: [] };
  const blocks = data.blocks
    .filter((b) => b.workout_id === workoutId && live(b))
    .sort((a, b) => a.position - b.position);

  const trained: CatalogExercise[] = [];
  for (const b of blocks) {
    const ex = exercises.get(b.exercise_id);
    if (ex && !trained.includes(ex)) trained.push(ex);
  }
  const summaries = trained.map((exercise) => {
    const history = exerciseHistory(exercise, data);
    const isEarlier = (s: DatedSet) => s.workout_id !== workoutId && s.at < workout.started_at;
    const mine = history.filter((s) => s.workout_id === workoutId);
    const before = history.filter(isEarlier);
    return summarise(exercise, before, mine);
  });

  const byRx = new Map<string, WorkoutSet[]>();
  for (const b of blocks) {
    if (b.prescription_id === null) continue;
    const sets = data.sets.filter((s) => s.block_id === b.id && live(s));
    byRx.set(b.prescription_id, [...(byRx.get(b.prescription_id) ?? []), ...sets]);
  }
  const prescribed: SummaryPrescription[] = [];
  for (const [rxId, sets] of byRx) {
    const rx = data.prescriptions.get(rxId);
    if (!rx) continue;
    const c = compare(rx, targetOf(rx), sets);
    prescribed.push({ exercise_id: rx.exercise_id, prescribed: rx.sets, done: c.done.length, asWritten: c.asWritten });
  }
  return { exercises: summaries, prescribed };
}

function summarise(exercise: CatalogExercise, before: DatedSet[], mine: DatedSet[]): SummaryExercise {
  const kind = exercise.load_kind;
  const old = personalRecords(exercise.id, kind, before);
  const now = personalRecords(exercise.id, kind, [...before, ...mine]);
  const ownIds = new Set(mine.map((s) => s.id));
  const newPrs: NewPr[] = [];
  for (const rm of now.rep_maxes) {
    if (!ownIds.has(rm.set_id)) continue;
    const previous = old.rep_maxes.find((r) => r.reps === rm.reps)?.load_kg ?? null;
    newPrs.push({ kind: "rep_max", reps: rm.reps, load_kg: rm.load_kg, previous_kg: previous });
  }
  for (const hold of now.longest_holds) {
    if (!ownIds.has(hold.set_id)) continue;
    const previous = old.longest_holds.find((h) => h.load_kg === hold.load_kg)?.duration_s ?? null;
    newPrs.push({ kind: "hold", load_kg: hold.load_kg, duration_s: hold.duration_s, previous_s: previous });
  }
  const after = personalRecords(exercise.id, kind, mine).best_e1rm;
  const e1rm = after
    ? { before: old.best_e1rm, after, newBest: now.best_e1rm !== null && ownIds.has(now.best_e1rm.set_id) }
    : null;
  return { exercise, newPrs, e1rm };
}
