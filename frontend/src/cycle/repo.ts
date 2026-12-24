/** The phone side of the menstrual cycle. The only module that writes `periods`. */
import type { LocalDb } from "../db/local";
import { add, live, patch, stamp, tombstone } from "../workouts/repo";
import type { Period } from "./types";

/** Whether this phone shows the cycle (Dexie `meta`). Never chosen: shown when there is something to show. */
export const CYCLE_KEY = "cycle:on";

const tables = (db: LocalDb) => [db.periods, db.outbox];

export async function listPeriods(db: LocalDb): Promise<Period[]> {
  return (await db.periods.toArray()).filter(live);
}

export async function isCycleOn(db: LocalDb): Promise<boolean> {
  const chosen = (await db.meta.get(CYCLE_KEY))?.value as boolean | undefined;
  return chosen ?? (await listPeriods(db)).length > 0;
}

export const setCycleOn = (db: LocalDb, on: boolean) => db.meta.put({ key: CYCLE_KEY, value: on });

/** Note a period, or correct the one with this `id`. */
export async function savePeriod(db: LocalDb, dates: { start_on: string; end_on: string | null }, now: Date, id?: string): Promise<void> {
  await db.transaction("rw", tables(db), async () => {
    if (id === undefined) await add(db.periods, [{ ...stamp(now), ...dates }], now);
    else await patch(db.periods, id, dates, now.toISOString());
  });
}

/** Note several at once. */
export async function savePeriods(db: LocalDb, periods: readonly { start_on: string; end_on: string | null }[], now: Date): Promise<void> {
  await db.transaction("rw", tables(db), () => add(db.periods, periods.map((dates) => ({ ...stamp(now), ...dates })), now));
}

/** Delete one, or all of them: their dates go from this phone at once, and from the server when it hears of it. */
export async function deletePeriods(db: LocalDb, now: Date, id?: string): Promise<void> {
  await db.transaction("rw", tables(db), async () => {
    const rows = (await listPeriods(db)).filter((p) => id === undefined || p.id === id);
    await tombstone(db.periods, rows.map((p) => ({ ...p, start_on: "", end_on: null })), now);
  });
}
