import type { SyncRow } from "../workouts/types";

const DATETIME = /^\d{4}-\d{2}-\d{2}T/;

/**
 * A row from the server, with its timestamps written the phone's way
 * (`2026-03-02T18:00:00.000Z`). The repo compares and sorts timestamps as strings, so one
 * format must hold for every row whatever device wrote it. Dates (`measured_on`) are left alone.
 */
export function normaliseRow<T extends SyncRow>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const [key, value] of Object.entries(out)) {
    if (typeof value === "string" && DATETIME.test(value)) out[key] = new Date(value).toISOString();
  }
  return out as T;
}

/** Whether timestamp `a` is strictly later than `b`, whatever their ISO spelling. */
export const isLater = (a: string, b: string) => Date.parse(a) > Date.parse(b);
