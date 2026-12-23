import type { TFunction } from "i18next";
import type { HealthDay } from "./types";

/** "7 h 12", to the minute. */
export function sleepText(seconds: number, t: TFunction): string {
  const minutes = Math.round(seconds / 60);
  return t("health.duration", { h: Math.floor(minutes / 60), min: String(minutes % 60).padStart(2, "0") });
}

/** A night in one line: how long, its score, the resting heart rate. */
export function nightText(day: HealthDay, t: TFunction): string {
  return [
    day.sleep_s !== null && t("health.slept", { time: sleepText(day.sleep_s, t) }),
    day.sleep_score !== null && t("health.score", { n: day.sleep_score }),
    day.resting_bpm !== null && t("health.resting", { n: day.resting_bpm }),
  ]
    .filter(Boolean)
    .join(" · ");
}
