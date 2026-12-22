/** The phone side of days off and other activities. The only module that writes `dayEntries`. */
import type { LocalDb } from "../db/local";
import { add, live, patch, stamp, tombstone } from "../workouts/repo";
import { addDays } from "./logic";
import type { DayEntry } from "./types";

export const MAX_TITLE = 80;
/** The longest stretch marked off in one go. */
export const MAX_OFF_DAYS = 60;

const tables = (db: LocalDb) => [db.dayEntries, db.outbox];
const clean = (title: string): string | null => title.trim().slice(0, MAX_TITLE) || null;

export async function listEntries(db: LocalDb): Promise<DayEntry[]> {
  return (await db.dayEntries.toArray()).filter(live).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function addActivity(db: LocalDb, day: string, title: string, now: Date): Promise<DayEntry | null> {
  const value = clean(title);
  if (value === null) return null;
  const row: DayEntry = { ...stamp(now), day, kind: "activity", title: value };
  await db.transaction("rw", tables(db), () => add(db.dayEntries, [row], now));
  return row;
}

export async function moveEntry(db: LocalDb, id: string, day: string, now: Date): Promise<void> {
  await db.transaction("rw", tables(db), () => patch(db.dayEntries, id, { day }, now.toISOString()));
}

/** Mark every day from `from` to `to` off; days already off keep their row. */
export async function markOff(db: LocalDb, from: string, to: string, reason: string, now: Date): Promise<string[]> {
  return db.transaction("rw", tables(db), async () => {
    const already = new Set((await listEntries(db)).filter((e) => e.kind === "off").map((e) => e.day));
    const days: string[] = [];
    for (let day = from; day <= to && days.length < MAX_OFF_DAYS; day = addDays(day, 1)) days.push(day);
    const rows = days.filter((d) => !already.has(d)).map((day): DayEntry => ({ ...stamp(now), day, kind: "off", title: clean(reason) }));
    await add(db.dayEntries, rows, now);
    return days;
  });
}

export async function removeEntries(db: LocalDb, ids: readonly string[], now: Date): Promise<void> {
  await db.transaction("rw", tables(db), async () => {
    const rows = (await db.dayEntries.bulkGet([...ids])).filter(live);
    await tombstone(db.dayEntries, rows, now);
  });
}
