import type { TFunction } from "i18next";
import type { LoadKind } from "../catalog/types";
import { formatNumber } from "../workouts/format";

/** Display rounding: e1RMs are not rounded by the engine. */
export const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * A load as Progress shows it, in kg: the bar ("150 kg"), added load ("+41 kg"; a negative one
 * reads "−5 kg"), or assistance ("−10 kg"; negative assistance means added load, "+5 kg").
 */
export function showLoad(kind: LoadKind, kg: number, t: TFunction, language: string): string {
  const n = round1(kg);
  const abs = formatNumber(Math.abs(n), language);
  let value: string;
  if (kind === "external" || kind === "timed") value = formatNumber(n, language);
  else if (kind === "assisted") value = n > 0 ? `−${abs}` : `+${abs}`;
  else value = n < 0 ? `−${abs}` : `+${abs}`;
  return t("progress.kg", { value });
}

/** "×0,38 PDC": load ÷ bodyweight. */
export function showRelative(ratio: number, t: TFunction, language: string): string {
  return t("progress.relative", { value: formatNumber(Math.round(ratio * 100) / 100, language) });
}

/** A local YYYY-MM-DD date, short: "1 nov. 2026". */
export function showDate(date: string, language: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(new Date(y, m - 1, d));
}

/** Days since 1970, the x axis of the curves. */
export const dayOf = (date: string): number => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
