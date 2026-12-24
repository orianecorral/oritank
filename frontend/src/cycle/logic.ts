/** Menstrual cycles: pure functions over the periods the Athlete noted. Nothing here advises or changes a Program. */
import { addDays, daysBetween } from "../calendar/logic";
import type { HealthDay } from "../health/types";
import type { Period } from "./types";

/** Two starts further apart than this have an unnoted one between them, or a pause: not a length. */
export const LONGEST_CYCLE = 60;
/** Two starts closer than this are the same period noted twice. */
export const SHORTEST_CYCLE = 15;
/** The length is averaged over the latest cycles only: it changes with time. */
const RECENT_CYCLES = 6;
/** Cycles that differ by this many days or more give a range, not one date. */
const UNEVEN_DAYS = 5;
/** Without an end, a period is taken as over after this many days. */
const OPEN_DAYS = 10;
export const MAX_PERIOD_DAYS = 20;

/** The periods, oldest first. */
export const inOrder = (periods: readonly Period[]): Period[] => [...periods].sort((a, b) => a.start_on.localeCompare(b.start_on));

/** The length of the cycle each period opened, by its id; absent when it is not known. */
export function cycleLengths(periods: readonly Period[]): Map<string, number> {
  const sorted = inOrder(periods);
  const lengths = new Map<string, number>();
  sorted.forEach((p, i) => {
    const next = sorted[i + 1];
    const days = next ? daysBetween(p.start_on, next.start_on) : 0;
    if (days >= SHORTEST_CYCLE && days <= LONGEST_CYCLE) lengths.set(p.id, days);
  });
  return lengths;
}

const recentLengths = (periods: readonly Period[]): number[] => [...cycleLengths(periods).values()].slice(-RECENT_CYCLES);

/** The usual length, from the latest known cycles; null before the first full one. */
export function usualLength(periods: readonly Period[]): number | null {
  const lengths = recentLengths(periods);
  return lengths.length === 0 ? null : Math.round(lengths.reduce((a, b) => a + b, 0) / lengths.length);
}

/** The day of the cycle a date falls on, from 1; null before the first period or too long after the last. */
export function cycleDay(periods: readonly Period[], day: string): number | null {
  const last = inOrder(periods).filter((p) => p.start_on <= day).at(-1);
  if (!last) return null;
  const n = daysBetween(last.start_on, day) + 1;
  return n > LONGEST_CYCLE ? null : n;
}

export type CycleState = {
  day: number | null;
  /** The period going on, whose end can be noted. */
  open: Period | null;
  last: Period | null;
  usual: number | null;
  /**
   * When the next one may start: an estimate, null without a full cycle or once it makes no sense.
   * From the shortest to the longest of the latest cycles; the same day twice when they are regular.
   */
  next: { from: string; to: string } | null;
};

export function cycleState(periods: readonly Period[], today: string): CycleState {
  const last = inOrder(periods).at(-1) ?? null;
  const day = cycleDay(periods, today);
  const usual = usualLength(periods);
  const lengths = recentLengths(periods);
  const [shortest, longest] = [Math.min(...lengths), Math.max(...lengths)];
  const span = longest - shortest >= UNEVEN_DAYS ? [shortest, longest] : [usual ?? 0, usual ?? 0];
  return {
    day,
    open: last && last.end_on === null && day !== null && day <= OPEN_DAYS ? last : null,
    last,
    usual,
    next: last && usual !== null && day !== null ? { from: addDays(last.start_on, span[0]!), to: addDays(last.start_on, span[1]!) } : null,
  };
}

/** Every day of a period, to mark on the calendar. One without an end counts up to today while it is open, else its first day only. */
export function periodDays(periods: readonly Period[], today: string): Set<string> {
  const { open } = cycleState(periods, today);
  const days = new Set<string>();
  for (const p of periods) {
    const end = p.end_on ?? (p.id === open?.id ? today : p.start_on);
    for (let day = p.start_on; day <= end; day = addDays(day, 1)) days.add(day);
  }
  return days;
}

export type Problem = "date" | "future" | "order" | "long" | "near";

/** What is wrong with dates about to be saved; `id` is the period being corrected. */
export function problemWith(periods: readonly Period[], start: string, end: string | null, today: string, id?: string): Problem | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || start < "2000-01-01") return "date";
  if (start > today || (end !== null && end > today)) return "future";
  if (end !== null && end < start) return "order";
  if (end !== null && daysBetween(start, end) >= MAX_PERIOD_DAYS) return "long";
  if (periods.some((p) => p.id !== id && Math.abs(daysBetween(p.start_on, start)) < SHORTEST_CYCLE)) return "near";
  return null;
}

/** The weeks of a cycle: days 1-7, 8-14, 15-21, then the rest. */
export const PARTS = [1, 8, 15, 22] as const;
export type Part = { from: (typeof PARTS)[number]; workouts: number; sleep_s: number | null; resting_bpm: number | null };

/** Training and the watch's measures by week of the cycle, over every noted one. */
export function byPart(periods: readonly Period[], workoutDays: readonly string[], health: readonly HealthDay[]): Part[] {
  const partOf = (day: string) => {
    const n = cycleDay(periods, day);
    return n === null ? null : PARTS.filter((from) => n >= from).at(-1);
  };
  const mean = (values: number[]) => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length);
  return PARTS.map((from) => {
    const days = health.filter((d) => partOf(d.day) === from);
    return {
      from,
      workouts: workoutDays.filter((d) => partOf(d) === from).length,
      sleep_s: mean(days.flatMap((d) => d.sleep_s ?? [])),
      resting_bpm: mean(days.flatMap((d) => d.resting_bpm ?? [])),
    };
  });
}
