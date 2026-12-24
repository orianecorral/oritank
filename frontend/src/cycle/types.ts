import type { SyncRow } from "../workouts/types";

/** One period the Athlete noted. Dates are local, YYYY-MM-DD; no end: still going, or never noted. */
export type Period = SyncRow & { start_on: string; end_on: string | null };
