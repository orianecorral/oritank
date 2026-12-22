import type { TFunction } from "i18next";
import type { LoadKind } from "../catalog/types";
import { formatLoad, formatNumber } from "../workouts/format";
import { type TargetLoad, repsText } from "./logic";
import type { Prescription } from "./types";

const range = (min: number, max: number | null, lang: string) =>
  max === null || max === min ? formatNumber(min, lang) : `${formatNumber(min, lang)}–${formatNumber(max, lang)}`;

/** A target load as the logbook shows it: "105", "+18", "105–112,5". */
export function formatTarget(kind: LoadKind, target: TargetLoad, t: TFunction, lang: string): string {
  const min = formatLoad(kind, target.min, t, lang);
  return target.max === null ? min : `${min}–${formatNumber(target.max, lang)}`;
}

/** What the one-line description reads: a stored Prescription or an imported draft row. */
type Described = Pick<
  Prescription,
  | "sets"
  | "reps_min"
  | "reps_max"
  | "amrap"
  | "per_side"
  | "percent_min"
  | "percent_max"
  | "rpe_min"
  | "rpe_max"
  | "emom_minutes"
  | "superset_group"
>;

/**
 * One Prescription in a line: "4 × 5 @ 105 kg · 70–75 % · RPE 7–8 · par côté". The target
 * load comes first when it can be worked out; the % stays visible either way.
 */
export function describePrescription(
  rx: Described,
  kind: LoadKind,
  target: TargetLoad | null,
  t: TFunction,
  lang: string,
): string {
  const reps = repsText(rx) ?? t("program.rx.amrap");
  let head = `${rx.sets} × ${reps}`;
  if (target !== null) head += ` @ ${t("program.rx.kg", { load: formatTarget(kind, target, t, lang) })}`;
  const parts = [head];
  if (rx.percent_min !== null) parts.push(`${range(rx.percent_min, rx.percent_max, lang)} %`);
  if (rx.rpe_min !== null) parts.push(t("program.rx.rpe", { rpe: range(rx.rpe_min, rx.rpe_max, lang) }));
  if (rx.amrap && rx.reps_min !== null) parts.push(t("program.rx.amrap"));
  if (rx.per_side) parts.push(t("program.rx.perSide"));
  if (rx.emom_minutes !== null) parts.push(t("program.rx.emom", { minutes: rx.emom_minutes }));
  if (rx.superset_group) parts.push(t("program.rx.superset", { group: rx.superset_group }));
  return parts.join(" · ");
}

/** "Jour 1 · Lourd"; an imported name that already says its day is left as written. */
export function dayTitle(t: TFunction, position: number, name: string | null): string {
  if (name && /^(jour|day)\s*\d/i.test(name)) return name;
  const day = t("program.day", { n: position + 1 });
  return name ? `${day} · ${name}` : day;
}

/** "Semaine 2 · Jour 1 · Lourd". */
export function sessionTitle(
  t: TFunction,
  weekPosition: number,
  sessionPosition: number,
  name: string | null,
): string {
  return `${t("program.week", { n: weekPosition + 1 })} · ${dayTitle(t, sessionPosition, name)}`;
}

/** The i18n key of a load column: "kg", "+kg" (added) or "−kg" (assistance). */
export function loadUnitKey(kind: LoadKind): string {
  if (kind === "weighted_bodyweight") return "workout.table.addedKg";
  if (kind === "assisted") return "workout.table.assistKg";
  return "workout.table.kg";
}

/** The weekday's name in the interface language; 0 is Monday. */
export function weekdayName(weekday: number, lang: string): string {
  const monday = new Date(Date.UTC(2024, 0, 1 + weekday)); // 2024-01-01 was a Monday
  return new Intl.DateTimeFormat(lang, { weekday: "long", timeZone: "UTC" }).format(monday);
}
