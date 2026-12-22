import type { TFunction } from "i18next";
import { localDate } from "./logic";
import type { Workout } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A Workout clock: "0:07", "12:34", "1:02:03". Never negative, whatever the phone's clock did. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = two(total % 60);
  return hours > 0 ? `${hours}:${two(minutes)}:${seconds}` : `${minutes}:${seconds}`;
}

/** Written down after the day it was done: dated before the day its row was made. */
export function isBackfilled(workout: Pick<Workout, "started_at" | "created_at">): boolean {
  return localDate(new Date(workout.started_at)) < localDate(new Date(workout.created_at));
}

/** When a Workout was done, "lundi 21 décembre 2026 à 18:05"; the day alone when its time is not known (noon sharp). */
export function startedText(workout: Workout, lang: string): string {
  const at = new Date(workout.started_at);
  const timeless = at.getHours() === 12 && at.getMinutes() + at.getSeconds() + at.getMilliseconds() === 0;
  return new Intl.DateTimeFormat(lang, { dateStyle: "full", ...(timeless ? {} : { timeStyle: "short" }) }).format(at);
}

/** Whether a training Workout is being done now: still open, and not one forgotten for a day. */
export function isRunning(workout: Workout, now: number): boolean {
  return (
    workout.finished_at === null && workout.ruleset === null && !isBackfilled(workout) && now - Date.parse(workout.started_at) < DAY_MS
  );
}

/**
 * How long a finished training Workout took: "48 min", "1 h 05". Null when that says nothing:
 * not finished, a Competition, under a minute, or left open for a day or more.
 */
export function durationText(workout: Workout, t: TFunction): string | null {
  if (workout.finished_at === null || workout.ruleset !== null) return null;
  const ms = Date.parse(workout.finished_at) - Date.parse(workout.started_at);
  const total = Math.floor(ms / 60_000);
  if (total < 1 || ms >= DAY_MS) return null;
  const hours = Math.floor(total / 60);
  if (hours === 0) return t("workout.clock.minutes", { m: total });
  return t("workout.clock.hours", { h: hours, m: String(total % 60).padStart(2, "0") });
}
