import type { SyncRow } from "../workouts/types";

/** Something on a calendar day that is not a Session: a day off, or another activity. */
export type DayEntry = SyncRow & {
  /** A local calendar date, YYYY-MM-DD. */
  day: string;
  kind: "off" | "activity";
  /** Always there for an activity; the reason, if any, for a day off. */
  title: string | null;
};
