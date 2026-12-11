import type { TFunction } from "i18next";
import type { LoadKind } from "../catalog/types";
import type { WorkoutSet } from "./types";

/** A number of kg (or seconds) in the interface language: 12.5 → "12,5" in French. */
export function formatNumber(value: number, language: string): string {
  return new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(value);
}

/** The load as the logbook shows it: "100", "+20", "−20" (assistance), or "PDC". */
export function formatLoad(kind: LoadKind, loadKg: number | null, t: TFunction, language: string): string {
  if (kind === "bodyweight") return t("workout.bodyweightShort");
  if (loadKg === null) return kind === "weighted_bodyweight" ? t("workout.bodyweightShort") : "—";
  const n = formatNumber(loadKg, language);
  if (kind === "weighted_bodyweight") return `+${n}`;
  if (kind === "assisted") return `−${n}`;
  return n;
}

/** One set in a few characters, for chips and the "last time" hint: "+20 × 5 @8". */
export function describeSet(kind: LoadKind, set: WorkoutSet, t: TFunction, language: string): string {
  const parts: string[] = [];
  if (kind === "timed") {
    if (set.load_kg) parts.push(`${formatNumber(set.load_kg, language)} ×`);
    parts.push(set.duration_s === null ? "—" : t("workout.seconds", { value: formatNumber(set.duration_s, language) }));
  } else {
    parts.push(`${formatLoad(kind, set.load_kg, t, language)} × ${set.reps ?? "—"}`);
  }
  if (set.rpe !== null) parts.push(`@${formatNumber(set.rpe, language)}`);
  return parts.join(" ");
}
