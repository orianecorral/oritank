import type { TFunction } from "i18next";
import type { PlacedSession } from "../programs/repo";
import type { ProgramSession } from "../programs/types";
import { daysBetween } from "./logic";

const date = (day: string) => new Date(`${day}T00:00:00Z`);
const format = (day: string, lang: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(lang, { ...options, timeZone: "UTC" }).format(date(day));

/** "jeudi 24 décembre". */
export const longDay = (day: string, lang: string) => format(day, lang, { weekday: "long", day: "numeric", month: "long" });
/** "jeu. 24 déc.". */
export const shortDay = (day: string, lang: string) => format(day, lang, { weekday: "short", day: "numeric", month: "short" });
/** "jeu". */
export const weekdayShort = (day: string, lang: string) => format(day, lang, { weekday: "short" }).replace(".", "");
export const dayNumber = (day: string) => Number(day.slice(8));

/** "21 – 27 décembre". */
export const weekRange = (from: string, to: string, lang: string) =>
  from.slice(0, 4) === to.slice(0, 4)
    ? new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", timeZone: "UTC" }).formatRange(date(from), date(to))
    : `${format(from, lang, { day: "numeric", month: "long" })} – ${format(to, lang, { day: "numeric", month: "long" })}`; // no year

export const sessionName = (session: ProgramSession, t: TFunction) => session.name ?? t("program.day", { n: session.position + 1 });

/** The name without "Jour 2 ·" in front, for the small blocks of the wall: their tag says the day. */
export const shortName = (session: ProgramSession) => (session.name ?? "").replace(/^(jour|day)\s*\d+\s*[·:–-]?\s*/i, "").trim();

/** The Program Week a Session belongs to, wherever it was moved: "Semaine 2 · Force". */
export const weekName = ({ week }: PlacedSession, t: TFunction) => t("program.week", { n: week.position + 1 }) + (week.phase ? ` · ${week.phase}` : "");

/** The same in a few letters, with the day in that Week: "S2·J1". */
export const weekTag = ({ week, session }: PlacedSession, t: TFunction) =>
  `${t("calendar.weekShort", { n: week.position + 1 })}·${t("calendar.dayShort", { n: session.position + 1 })}`;

/** "J-32", "J" on the day, null once it is past. */
export function countdown(today: string, goal: string | null, t: TFunction): string | null {
  if (goal === null || goal < today) return null;
  const n = daysBetween(today, goal);
  return n === 0 ? t("calendar.goalDay") : t("calendar.countdown", { n });
}
