import type { SyncRow } from "../workouts/types";

/** Lift Videos (#40), stored in Dexie first and synced as the server's rows. */

export const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;
export type VideoType = (typeof VIDEO_TYPES)[number];

export const ANGLES = ["side", "front", "back", "other"] as const;
export type Angle = (typeof ANGLES)[number];

/** One original as picked on the phone: uploaded once, never re-encoded. */
export type VideoFile = SyncRow & {
  content_type: VideoType;
  size_bytes: number;
  duration_s: number | null;
  /** When it was filmed (the file's time), to suggest the closest set. */
  recorded_at: string | null;
  /** Set by the server once it has checked the stored object; null until then. */
  uploaded_at: string | null;
};

export type RepCall = { rep: number; call: "rep" | "no_rep"; rule: string | null };

/** One trimmed part (at most 60 s) of a file, attached to one logged set. */
export type LiftVideo = SyncRow & {
  file_id: string;
  set_id: string;
  trim_start_s: number;
  trim_end_s: number;
  angle: Angle;
  rep_calls: RepCall[];
};

/**
 * An original waiting on the phone for its upload. Not synced: the queue sends the bytes
 * straight to the store, then deletes this row.
 */
export type VideoBlob = {
  id: string;
  blob: Blob;
  queued_at: string;
  attempts: number;
  /** Not before this time (backoff after a failure); null to try at once. */
  next_at: string | null;
  last_error: string | null;
};
