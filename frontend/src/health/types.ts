import type { SyncRow } from "../workouts/types";

/** What the watch measured on a day; null when it did not. The night is the one that ended that morning. */
export type HealthDay = SyncRow & {
  /** A local calendar date, YYYY-MM-DD. */
  day: string;
  sleep_s: number | null;
  deep_s: number | null;
  light_s: number | null;
  rem_s: number | null;
  awake_s: number | null;
  /** 0-100, as Garmin scores it. */
  sleep_score: number | null;
  resting_bpm: number | null;
  /** Garmin's Body Battery, 0-100: the highest of the day. */
  body_battery: number | null;
  /** Absent on a day kept on the phone from before steps were read. */
  steps?: number | null;
};

/** The heart rate during a Workout: [seconds since its start, bpm], oldest first. */
export type WorkoutHeart = SyncRow & {
  workout_id: string;
  avg_bpm: number | null;
  max_bpm: number | null;
  samples: [number, number][];
};
