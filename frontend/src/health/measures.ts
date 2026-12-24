import type { TFunction } from "i18next";
import { formatNumber } from "../workouts/format";
import { sleepText } from "./format";
import type { HealthDay } from "./types";

/** What the app shows of a day, in this order. */
export const MEASURES = ["sleep_s", "resting_bpm", "steps"] as const;
export type Measure = (typeof MEASURES)[number];

// `== null` throughout: a day kept on the phone from before steps were read has no such field.
export const isMeasured = (day: HealthDay): boolean => MEASURES.some((m) => day[m] != null);

export function measureText(measure: Measure, n: number | null | undefined, t: TFunction, language: string): string {
  if (n == null) return "—";
  return measure === "sleep_s" ? sleepText(n, t) : formatNumber(Math.round(n), language);
}

/** The mean of a measure; null when no day has it. Today's steps are still being walked, so they do not count. */
export function averageOf(measure: Measure, days: readonly HealthDay[], today: string): number | null {
  const values = days.flatMap((d) => (d[measure] == null || (measure === "steps" && d.day === today) ? [] : [d[measure]]));
  return values.length === 0 ? null : values.reduce((sum, n) => sum + n, 0) / values.length;
}
