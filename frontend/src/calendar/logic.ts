/**
 * The pure rules of the calendar: which day each Session is on, how hard it looks, and what a
 * change would do. A Session's planned day is only a day: nothing here touches its content.
 * Days are local calendar dates, YYYY-MM-DD.
 */
import type { LoadedProgram, PlacedSession } from "../programs/repo";
import type { SessionLog, SessionStatus } from "../programs/logic";
import type { Prescription } from "../programs/types";
import type { Workout } from "../workouts/types";
import { localDate } from "../workouts/logic";
import type { DayEntry } from "./types";

const DAY_MS = 86_400_000;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);

export const addDays = (day: string, n: number): string => new Date(utc(day) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number => Math.round((utc(to) - utc(from)) / DAY_MS);
/** 0 = Monday … 6 = Sunday. */
export const weekdayOf = (day: string): number => (new Date(utc(day)).getUTCDay() + 6) % 7;
export const mondayOf = (day: string): string => addDays(day, -weekdayOf(day));

// --- how hard a Session looks --------------------------------------------------------------------

export type SessionLoad = { /** 1 to 5, against the hardest Session of the Program. */ level: number; heavy: boolean };

const HEAVY_PERCENT = 82.5;
const HEAVY_RPE = 8.5;

/** The share of the max a Prescription works at: its %, else read from its RPE, else a middling guess. */
function intensity(rx: Pick<Prescription, "percent_min" | "percent_max" | "rpe_min" | "rpe_max">): number {
  const percent = rx.percent_max ?? rx.percent_min;
  if (percent !== null) return percent / 100;
  const rpe = rx.rpe_max ?? rx.rpe_min;
  return rpe !== null ? 0.52 + rpe * 0.04 : 0.65;
}

/** An estimate from what is written (sets, % and RPE), to see a Week at a glance; never used for loads. */
export function sessionLoads(sessions: readonly PlacedSession[]): Map<string, SessionLoad> {
  const stress = sessions.map((s) => s.prescriptions.reduce((sum, rx) => sum + rx.sets * intensity(rx) ** 3, 0));
  const top = Math.max(...stress, 0);
  return new Map(
    sessions.map((s, i) => [
      s.session.id,
      {
        level: top === 0 ? 1 : Math.max(1, Math.ceil((5 * (stress[i] as number)) / top)),
        heavy: s.prescriptions.some(
          (rx) => (rx.percent_max ?? rx.percent_min ?? 0) >= HEAVY_PERCENT || (rx.rpe_max ?? rx.rpe_min ?? 0) >= HEAVY_RPE,
        ),
      },
    ]),
  );
}

// --- what is on each day -------------------------------------------------------------------------

export type ItemStatus = "done" | "inProgress" | "missed" | "planned" | "extra" | "goal";

export type CalendarItem = {
  /** The Session's, Workout's or entry's id. */
  id: string;
  day: string;
  kind: "session" | "workout" | "activity" | "goal";
  status: ItemStatus;
  /** 0 for anything that is not a planned Session. */
  level: number;
  heavy: boolean;
  placed: PlacedSession | null;
  workout: Workout | null;
  entry: DayEntry | null;
};

export type CalendarWeek = {
  monday: string;
  days: string[];
  /** The Program Week most of its Sessions belong to; on a tie the later one, so that Sessions put off never hide it. */
  number: number | null;
  phase: string | null;
};

export type Calendar = {
  today: string;
  weeks: CalendarWeek[];
  byDay: Map<string, CalendarItem[]>;
  /** Days off, by day. */
  off: Map<string, DayEntry>;
  /** Not logged and without a day. */
  undated: PlacedSession[];
};

const STATUS: Record<SessionStatus, ItemStatus> = {
  done: "done",
  modified: "done",
  inProgress: "inProgress",
  missed: "missed",
  upcoming: "planned",
  undated: "planned",
};

/** The day a Workout counts for: a Competition's own date, else the day it started. */
export const workoutDay = (w: Workout): string => w.competition_date ?? localDate(new Date(w.started_at));

export function buildCalendar(input: {
  loaded: LoadedProgram;
  sessions: readonly PlacedSession[];
  logs: ReadonlyMap<string, SessionLog>;
  statusOf: (sessionId: string) => SessionStatus;
  /** Every live Workout; those not following this Program show as extras. */
  workouts: readonly Workout[];
  entries: readonly DayEntry[];
  today: string;
}): Calendar {
  const { loaded, sessions, logs, statusOf, today } = input;
  const loads = sessionLoads(sessions);
  const none = { level: 0, heavy: false, placed: null, workout: null, entry: null };
  const items: CalendarItem[] = [];
  const undated: PlacedSession[] = [];
  const followed = new Set<string>();
  for (const placed of sessions) {
    const { session } = placed;
    const workout = logs.get(session.id)?.workout ?? null;
    if (workout) followed.add(workout.id);
    // A logged Session stays on the day it was done, whatever the plan said.
    const day = workout ? workoutDay(workout) : session.planned_on;
    if (day === null) undated.push(placed);
    else {
      const load = loads.get(session.id) as SessionLoad;
      items.push({ ...none, ...load, id: session.id, day, kind: "session", status: STATUS[statusOf(session.id)], placed, workout });
    }
  }
  const goal = loaded.program.competition_date;
  const programDays = [...items.map((i) => i.day), today, ...(goal ? [goal] : [])].sort();
  const first = mondayOf(programDays[0] as string);
  const last = addDays(mondayOf(programDays.at(-1) as string), 6);

  const inRange = (day: string) => day >= first && day <= last;
  for (const w of input.workouts) {
    const day = workoutDay(w);
    if (followed.has(w.id) || !inRange(day)) continue;
    items.push({ ...none, id: w.id, day, kind: "workout", status: w.finished_at === null ? "inProgress" : "extra", workout: w });
  }
  const off = new Map<string, DayEntry>();
  for (const entry of input.entries) {
    if (entry.kind === "off") off.set(entry.day, entry);
    else if (inRange(entry.day)) items.push({ ...none, id: entry.id, day: entry.day, kind: "activity", status: "extra", entry });
  }
  if (goal && !items.some((i) => i.day === goal && i.workout?.ruleset)) {
    items.push({ ...none, id: "goal", day: goal, kind: "goal", status: "goal", level: 5 });
  }

  const byDay = new Map<string, CalendarItem[]>();
  for (const item of items) byDay.set(item.day, [...(byDay.get(item.day) ?? []), item]);
  const weeks: CalendarWeek[] = [];
  for (let monday = first; monday <= last; monday = addDays(monday, 7)) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    weeks.push({ monday, days, ...mainWeek(days.flatMap((d) => byDay.get(d) ?? [])) });
  }
  return { today, weeks, byDay, off, undated };
}

function mainWeek(items: readonly CalendarItem[]): { number: number | null; phase: string | null } {
  const count = new Map<string, { n: number; week: PlacedSession["week"] }>();
  for (const { placed } of items) {
    if (placed) count.set(placed.week.id, { n: (count.get(placed.week.id)?.n ?? 0) + 1, week: placed.week });
  }
  const best = [...count.values()].sort((a, b) => b.n - a.n || b.week.position - a.week.position)[0];
  return best ? { number: best.week.position + 1, phase: best.week.phase } : { number: null, phase: null };
}

// --- planning ------------------------------------------------------------------------------------

/** Session id → its new day, or null for none. */
export type DayChanges = Map<string, string | null>;

/**
 * Put Sessions on real days, from `start`, on the chosen weekdays. A Program Week begins on the
 * Monday after the one before. A Week begun too late to fit runs into the next, and the one after
 * follows on the next training day, so no training day is left empty. A Week whose Sessions name their weekday, all of them chosen, keeps those.
 */
export function planDays(sessions: readonly PlacedSession[], start: string, weekdays: readonly number[]): Map<string, string> {
  const out = new Map<string, string>();
  if (weekdays.length === 0) return out;
  const byWeek = new Map<string, PlacedSession[]>();
  for (const s of sessions) byWeek.set(s.week.id, [...(byWeek.get(s.week.id) ?? []), s]);
  let from = start;
  for (const week of byWeek.values()) {
    const monday = mondayOf(from);
    const named = week.map((s) => (s.session.weekday === null ? null : addDays(monday, s.session.weekday)));
    const keep = named.every((d, i) => d !== null && d >= from && weekdays.includes(weekdayOf(d)) && (i === 0 || d > (named[i - 1] ?? "")));
    let day = from;
    week.forEach((s, i) => {
      if (keep) day = named[i] as string;
      else while (!weekdays.includes(weekdayOf(day))) day = addDays(day, 1);
      out.set(s.session.id, day);
      if (!keep && i < week.length - 1) day = addDays(day, 1);
    });
    const first = out.get((week[0] as PlacedSession).session.id) as string;
    from = mondayOf(first) === mondayOf(day) ? addDays(mondayOf(day), 7) : addDays(day, 1);
  }
  return out;
}

/** The weekdays to offer first: those the Program names, else those trained most lately, else spread out. */
export function usualWeekdays(sessions: readonly PlacedSession[], workouts: readonly Workout[], today: string): number[] {
  const named = [...new Set(sessions.flatMap((s) => (s.session.weekday === null ? [] : [s.session.weekday])))];
  const perWeek = new Map<string, number>();
  for (const s of sessions) perWeek.set(s.week.id, (perWeek.get(s.week.id) ?? 0) + 1);
  const wanted = Math.min(7, Math.max(1, ...perWeek.values()));
  if (named.length >= wanted) return named.sort((a, b) => a - b);
  const seen = new Map<number, Set<string>>();
  for (const w of workouts) {
    const day = workoutDay(w);
    if (day > today || daysBetween(day, today) > 56) continue;
    seen.set(weekdayOf(day), (seen.get(weekdayOf(day)) ?? new Set()).add(day));
  }
  const often = [...seen].filter(([, days]) => days.size > 1).sort((a, b) => b[1].size - a[1].size || a[0] - b[0]);
  if (often.length >= wanted) return often.slice(0, wanted).map(([d]) => d).sort((a, b) => a - b);
  return Array.from({ length: wanted }, (_, i) => Math.floor((i * 7) / wanted));
}

/**
 * The Sessions without a day that follow everything already on the calendar, with a day offered
 * for each: on the weekdays of the last Week that has days, after its last one. Those skipped on
 * the way are left out: the Athlete chose to leave them behind.
 */
export function planNext(
  sessions: readonly PlacedSession[],
  logs: ReadonlyMap<string, SessionLog>,
  workouts: readonly Workout[],
  today: string,
): { sessions: PlacedSession[]; days: Map<string, string> } {
  const dayOf = (s: PlacedSession) => {
    const log = logs.get(s.session.id);
    return log ? workoutDay(log.workout) : s.session.planned_on;
  };
  const last = sessions.reduce((found, s, i) => (dayOf(s) === null ? found : i), -1);
  const next = sessions.slice(last + 1);
  if (last < 0 || next.length === 0) return { sessions: [], days: new Map() };
  const before = (sessions[last] as PlacedSession).week;
  const lastDay = sessions.reduce((max, s) => ((dayOf(s) ?? "") > max ? (dayOf(s) as string) : max), "");
  const from = next[0]!.week.id === before.id ? addDays(lastDay, 1) : addDays(mondayOf(lastDay), 7);
  const kept = [...new Set(sessions.flatMap((s) => (s.week.id === before.id && dayOf(s) !== null ? [weekdayOf(dayOf(s) as string)] : [])))];
  const usual = usualWeekdays(sessions, workouts, today);
  const weekdays = kept.length >= usual.length ? kept : usual;
  return { sessions: next, days: planDays(next, from > today ? from : today, weekdays) };
}

const movable = (sessions: readonly PlacedSession[], logs: ReadonlyMap<string, SessionLog>) =>
  sessions.filter((s) => s.session.planned_on !== null && !logs.has(s.session.id));

/** Every Session not logged and planned from `from` on, moved by the same number of days. */
export function shiftFrom(
  sessions: readonly PlacedSession[],
  logs: ReadonlyMap<string, SessionLog>,
  from: string,
  by: number,
): DayChanges {
  return new Map(
    movable(sessions, logs)
      .filter((s) => (s.session.planned_on as string) >= from)
      .map((s) => [s.session.id, addDays(s.session.planned_on as string, by)]),
  );
}

/** Every Session not logged yet, on the calendar or not, in Program order. */
export function unlogged(calendar: Calendar): PlacedSession[] {
  const planned = [...calendar.byDay.values()].flat().flatMap((i) => (i.placed && !i.workout ? [i.placed] : []));
  return [...planned, ...calendar.undated].sort((a, b) => a.week.position - b.week.position || a.session.position - b.session.position);
}

export type Move = { changes: DayChanges; /** The Session it changes places with. */ swapped: PlacedSession | null };

/**
 * Move one Session to a day. On a day already holding one planned Session the two change places,
 * unless that would send the other into the past or nowhere: then both stay on that day.
 */
export function moveTo(calendar: Calendar, placed: PlacedSession, day: string): Move {
  const changes: DayChanges = new Map([[placed.session.id, day]]);
  const there = (calendar.byDay.get(day) ?? []).filter((i) => i.status === "planned" && i.placed && i.id !== placed.session.id);
  const from = placed.session.planned_on;
  const other = there.length === 1 ? (there[0] as CalendarItem).placed : null;
  if (!other || from === null || from < calendar.today) return { changes, swapped: null };
  return { changes: changes.set(other.session.id, from), swapped: other };
}

export type Warning =
  | { kind: "heavy"; other: PlacedSession }
  | { kind: "off" }
  | { kind: "afterGoal"; count: number }
  | { kind: "double" };

/** What to point out about a change, the most serious first. It is said, never prevented. */
export function warningFor(
  sessions: readonly PlacedSession[],
  logs: ReadonlyMap<string, SessionLog>,
  calendar: Calendar,
  changes: DayChanges,
  goal: string | null,
): Warning | null {
  const dayOf = (s: PlacedSession) => (changes.has(s.session.id) ? (changes.get(s.session.id) ?? null) : s.session.planned_on);
  const open = sessions.filter((s) => !logs.has(s.session.id) && dayOf(s) !== null);
  const changed = open.filter((s) => changes.has(s.session.id));
  const late = goal === null ? 0 : changed.filter((s) => (dayOf(s) as string) >= goal).length;
  if (late > 0) return { kind: "afterGoal", count: late };
  if (changed.length > 2) return null; // a whole shift keeps the spacing it had
  if (changed.some((s) => calendar.off.has(dayOf(s) as string))) return { kind: "off" };
  if (changed.some((s) => open.some((o) => o !== s && dayOf(o) === dayOf(s)))) return { kind: "double" };
  const loads = sessionLoads(sessions);
  const heavy = (s: PlacedSession) => (loads.get(s.session.id) as SessionLoad).heavy;
  const placedDays = sessions.flatMap((s) => {
    const log = logs.get(s.session.id);
    const day = log ? workoutDay(log.workout) : dayOf(s);
    return day !== null && (log || day >= calendar.today) && heavy(s) ? [{ s, day }] : [];
  });
  for (const s of changed.filter(heavy)) {
    const near = placedDays.find((o) => o.s !== s && Math.abs(daysBetween(o.day, dayOf(s) as string)) === 1);
    if (near) return { kind: "heavy", other: near.s };
  }
  return null;
}
