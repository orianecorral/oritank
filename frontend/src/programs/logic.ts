/**
 * The pure rules of running a Program (#33): target loads, the Reference Max suggestion,
 * each Session's status, today's Session and the prescribed-vs-done comparison.
 *
 * Loads are never adjusted automatically: nothing here writes, and the suggestion is only
 * offered for the Athlete to accept.
 */
import type { LoadKind } from "../catalog/types";
import { personalRecords } from "../lib/training-math";
import { toLoggedSets } from "../workouts/groups";
import type { LoadedBlock } from "../workouts/repo";
import type { Workout, WorkoutSet } from "../workouts/types";
import type { Prescription, ProgramSession } from "./types";

/** A target load: one value, or a range when the Prescription gives a % range. */
export type TargetLoad = { min: number; max: number | null };

/** Round to the Exercise's load step (2.5 kg on a barbell, 1 kg on a dip belt…). */
export function roundToStep(kg: number, step: number): number {
  if (!(step > 0)) return kg;
  const rounded = Math.round(kg / step) * step;
  return Math.round(rounded * 1000) / 1000; // drop float noise: 0.1 + 0.2
}

/**
 * The load the Athlete should put on, in the Exercise's load semantics (added kg for
 * weighted bodyweight, assistance for assisted, the bar otherwise).
 *
 * An explicit `load_kg` wins. Otherwise the % applies to total mass: Reference Max plus
 * bodyweight for weighted bodyweight, bodyweight minus assistance for assisted, and is shown
 * back as added kg (or assistance), rounded to the load step. Null when an input is missing
 * (no %, no Reference Max, no Weigh-in for a bodyweight lift) or for bodyweight-only and
 * timed Exercises, whose load is not a percentage.
 */
export function targetLoad(
  rx: Pick<Prescription, "load_kg" | "percent_min" | "percent_max">,
  kind: LoadKind,
  referenceMaxKg: number | null,
  bodyweightKg: number | null,
  loadStep: number,
): TargetLoad | null {
  if (rx.load_kg !== null) return { min: rx.load_kg, max: null };
  if (rx.percent_min === null || referenceMaxKg === null) return null;
  const at = (percent: number): number | null => {
    const share = percent / 100;
    switch (kind) {
      case "external":
        return roundToStep(referenceMaxKg * share, loadStep);
      case "weighted_bodyweight":
        if (bodyweightKg === null) return null;
        return roundToStep((bodyweightKg + referenceMaxKg) * share - bodyweightKg, loadStep);
      case "assisted":
        if (bodyweightKg === null) return null;
        return roundToStep(bodyweightKg - (bodyweightKg - referenceMaxKg) * share, loadStep);
      default:
        return null;
    }
  };
  const min = at(rx.percent_min);
  if (min === null) return null;
  const max = rx.percent_max === null || rx.percent_max === rx.percent_min ? null : at(rx.percent_max);
  return { min, max };
}

/**
 * The Reference Max the app offers from history: the best e1RM in the Exercise's load
 * semantics, rounded to the load step. Only a suggestion; the Athlete accepts it or not.
 * `sets` are the Exercise's logged sets (merged ids included), oldest first.
 */
export function suggestReferenceMax(
  exerciseId: string,
  kind: LoadKind,
  loadStep: number,
  sets: readonly WorkoutSet[],
): number | null {
  if (kind === "timed" || kind === "bodyweight") return null;
  // Merged-away ids count for the kept Exercise; pairs fold, Drop Sets count their first step.
  const best = personalRecords(exerciseId, kind, toLoggedSets(sets, exerciseId)).best_e1rm;
  return best ? roundToStep(best.load_kg, loadStep) : null;
}

// --- comparison --------------------------------------------------------------------------------

/** One done set as compared: its load and reps (a left/right pair counts once, weaker side). */
export type DoneSet = { load_kg: number | null; reps: number | null };

export type Comparison = {
  prescription: Prescription;
  target: TargetLoad | null;
  done: DoneSet[];
  /** True when the done sets are what was written: count, reps and load. */
  asWritten: boolean;
};

/** Ticked sets, warm-ups left out, a pair folded into its weaker side. */
export function doneSets(sets: readonly WorkoutSet[]): DoneSet[] {
  const byPosition = new Map<number, WorkoutSet[]>();
  for (const s of sets) {
    if (s.done_at === null || s.set_type === "warmup") continue;
    byPosition.set(s.position, [...(byPosition.get(s.position) ?? []), s]);
  }
  return [...byPosition.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, rows]) => {
      const weaker = rows.reduce((a, b) => ((b.reps ?? 0) < (a.reps ?? 0) ? b : a));
      return { load_kg: weaker.load_kg, reps: weaker.reps };
    });
}

const SAME = 0.001;

function repsMatch(rx: Prescription, reps: number | null): boolean {
  if (rx.reps_min === null) return true; // AMRAP or reps left open
  if (reps === null) return false;
  if (rx.amrap) return reps >= rx.reps_min;
  return reps >= rx.reps_min && reps <= (rx.reps_max ?? rx.reps_min);
}

function loadMatches(target: TargetLoad | null, load: number | null): boolean {
  if (target === null) return true;
  const l = load ?? 0;
  const high = target.max ?? target.min;
  return l >= Math.min(target.min, high) - SAME && l <= Math.max(target.min, high) + SAME;
}

/** Prescribed vs done for one Prescription. */
export function compare(rx: Prescription, target: TargetLoad | null, sets: readonly WorkoutSet[]): Comparison {
  const done = doneSets(sets);
  const asWritten =
    done.length === rx.sets && done.every((d) => repsMatch(rx, d.reps) && loadMatches(target, d.load_kg));
  return { prescription: rx, target, done, asWritten };
}

// --- statuses -----------------------------------------------------------------------------------

/** `undated`: in a Program on the calendar, a Session neither logged nor given a day. */
export type SessionStatus = "done" | "modified" | "inProgress" | "missed" | "upcoming" | "undated";

/** A Workout that follows a Session, with its blocks. */
export type SessionLog = { workout: Workout; blocks: LoadedBlock[] };

/**
 * Whether a logged Session went as written. Modified when a Prescription's done sets differ
 * from it (fewer or extra sets, other reps, another load), or the Workout added Exercises.
 */
export function isModified(
  prescriptions: readonly Prescription[],
  log: SessionLog,
  targetOf: (rx: Prescription) => TargetLoad | null,
): boolean {
  const byRx = new Map<string, WorkoutSet[]>();
  for (const { block, sets } of log.blocks) {
    if (block.prescription_id === null || !prescriptions.some((p) => p.id === block.prescription_id)) {
      if (doneSets(sets).length > 0) return true; // an extra Exercise was logged
      continue;
    }
    byRx.set(block.prescription_id, [...(byRx.get(block.prescription_id) ?? []), ...sets]);
  }
  return prescriptions.some((rx) => !compare(rx, targetOf(rx), byRx.get(rx.id) ?? []).asWritten);
}

/**
 * Every Session's status, for Sessions in Program order. Logged: done or modified (or in
 * progress while its Workout is open). Not logged, once the Program is on the calendar: missed
 * when its day is past. In a Program without days: missed when a later Session is logged.
 */
export function sessionStatuses(
  sessions: readonly ProgramSession[],
  logs: ReadonlyMap<string, SessionLog>,
  modified: (session: ProgramSession, log: SessionLog) => boolean,
  today: string,
): Map<string, SessionStatus> {
  const dated = isDated(sessions);
  const lastLogged = lastLoggedIndex(sessions, logs);
  return new Map(
    sessions.map((session, i) => {
      const log = logs.get(session.id);
      let status: SessionStatus;
      if (log) {
        if (log.workout.finished_at === null) status = "inProgress";
        else status = modified(session, log) ? "modified" : "done";
      } else if (!dated) status = i < lastLogged ? "missed" : "upcoming";
      else if (session.planned_on === null) status = "undated";
      else status = session.planned_on < today ? "missed" : "upcoming";
      return [session.id, status];
    }),
  );
}

/** On the calendar: at least one Session has a day. */
export const isDated = (sessions: readonly ProgramSession[]) => sessions.some((s) => s.planned_on !== null);

function lastLoggedIndex(sessions: readonly ProgramSession[], logs: ReadonlyMap<string, unknown>): number {
  let last = -1;
  sessions.forEach((s, i) => {
    if (logs.has(s.id)) last = i;
  });
  return last;
}

/**
 * Today's Session: one whose Workout is still open, else, on the calendar, the next one not
 * logged from today on. In a Program without days, the first Session after the last logged one
 * (skipped earlier ones stay missed). Null when none is left.
 */
export function todaysSession(
  sessions: readonly ProgramSession[],
  logs: ReadonlyMap<string, SessionLog>,
  today: string,
): ProgramSession | null {
  const open = sessions.find((s) => logs.get(s.id)?.workout.finished_at === null);
  if (open) return open;
  if (isDated(sessions)) {
    const next = sessions.filter((s) => s.planned_on !== null && s.planned_on >= today && !logs.has(s.id));
    return next.sort((a, b) => (a.planned_on as string).localeCompare(b.planned_on as string))[0] ?? null;
  }
  return sessions[lastLoggedIndex(sessions, logs) + 1] ?? null;
}

/**
 * Whether a Prescription's ranges hold, as the server checks them: a top needs a bottom and is
 * not below it (reps, %, RPE).
 */
export function validRanges(rx: Pick<Prescription, "reps_min" | "reps_max" | "percent_min" | "percent_max" | "rpe_min" | "rpe_max">): boolean {
  const ok = (min: number | null, max: number | null) => max === null || (min !== null && max >= min);
  return ok(rx.reps_min, rx.reps_max) && ok(rx.percent_min, rx.percent_max) && ok(rx.rpe_min, rx.rpe_max);
}

/** The reps a Prescription asks for, as written: "5", "3–5", "5+" (AMRAP), "AMRAP". */
export function repsText(rx: Pick<Prescription, "reps_min" | "reps_max" | "amrap">): string | null {
  if (rx.reps_min === null) return null;
  if (rx.amrap) return `${rx.reps_min}+`;
  return rx.reps_max === null || rx.reps_max === rx.reps_min ? `${rx.reps_min}` : `${rx.reps_min}–${rx.reps_max}`;
}

/** The reps a started set is pre-filled with: the bottom of the range, none for AMRAP. */
export function prefillReps(rx: Pick<Prescription, "reps_min" | "amrap">): number | null {
  return rx.amrap ? null : rx.reps_min;
}
