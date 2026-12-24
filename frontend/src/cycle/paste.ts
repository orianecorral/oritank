/** Reads a pasted list of periods: one per line, as plain dates or as the My Tracker app's report writes them. */
import { addDays, daysBetween } from "../calendar/logic";
import { problemWith, SHORTEST_CYCLE } from "./logic";
import type { Period } from "./types";

export type PastedPeriod = { start_on: string; end_on: string | null };
export type Pasted = {
  /** What can be added, latest first. */
  periods: PastedPeriod[];
  /** How many were left out because they are already noted. */
  known: number;
  /** Lines with a date that could not be used, as pasted. */
  unread: string[];
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NUMERIC = /\b(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[/.](\d{1,2})[/.](\d{4}))\b/g;
/** "Mar 2 - Mar 29" or "Mar 2, 2026 - …": a whole cycle, whose first day starts the period. */
const REPORT = /^\W*([a-z]{3})[a-z]*\.? (\d{1,2})(?:, (\d{4}))? ?[-–] ?[a-z]{3}/i;
/** The first "4 DAYS" of a report line is how long the period lasted. */
const LENGTH = /(\d{1,2}) DAYS/i;

function dateOf(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
}

function fromReport(line: string, today: string): PastedPeriod | null {
  const found = REPORT.exec(line);
  const month = MONTHS.indexOf(found?.[1]?.toLowerCase() ?? "") + 1;
  if (!found || month === 0) return null;
  const day = Number(found[2]);
  const thisYear = Number(today.slice(0, 4));
  let start = dateOf(Number(found[3] ?? thisYear), month, day);
  // The report leaves the year out of recent dates: it is the latest that is not to come.
  if (!found[3] && (start === null || start > today)) start = dateOf(thisYear - 1, month, day);
  const days = Number(LENGTH.exec(line)?.[1] ?? 0);
  if (start === null) return null;
  return { start_on: start, end_on: days > 0 ? addDays(start, days - 1) : null };
}

function fromDates(line: string): PastedPeriod | null {
  const dates = [...line.matchAll(NUMERIC)].map((m) => (m[1] ? dateOf(+m[1], +m[2]!, +m[3]!) : dateOf(+m[6]!, +m[5]!, +m[4]!)));
  return dates[0] ? { start_on: dates[0], end_on: dates[1] ?? null } : null;
}

export function readPasted(text: string, noted: readonly Period[], today: string): Pasted {
  const out: Pasted = { periods: [], known: 0, unread: [] };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, " ").trim();
    // The report's own heading spans every cycle.
    if (line === "" || /cycles?,|average/i.test(line)) continue;
    const found = fromDates(line) ?? fromReport(line, today);
    if (!found) {
      if (/\d{1,2}[/.-]\d{1,2}/.test(line)) out.unread.push(line);
      continue;
    }
    // An end still to come is the other app's guess.
    if (found.end_on !== null && found.end_on > today) found.end_on = null;
    const near = (p: PastedPeriod) => Math.abs(daysBetween(p.start_on, found.start_on)) < SHORTEST_CYCLE;
    if (noted.some(near) || out.periods.some(near)) out.known++;
    else if (problemWith([], found.start_on, found.end_on, today)) out.unread.push(line);
    else out.periods.push(found);
  }
  out.periods.sort((a, b) => b.start_on.localeCompare(a.start_on));
  return out;
}
