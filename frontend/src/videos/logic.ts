/**
 * Lift Video rules that need no database (#40): which file types upload, which set a clip
 * probably belongs to, trimming into parts of at most 60 s, and when the queue may upload.
 */
import type { WorkoutSet } from "../workouts/types";
import { VIDEO_TYPES, type VideoType } from "./types";

export const MAX_CLIP_S = 60;
export const MAX_PER_SET = 2;
export const MAX_BYTES = 500 * 1024 * 1024;

const BY_EXTENSION: Record<string, VideoType> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  qt: "video/quicktime",
  webm: "video/webm",
};

/** The upload type of a picked file, or null when the server would refuse it. */
export function videoType(file: { type: string; name: string }): VideoType | null {
  const declared = file.type.split(";")[0]!.trim().toLowerCase();
  if ((VIDEO_TYPES as readonly string[]).includes(declared)) return declared as VideoType;
  if (declared !== "" && declared !== "application/octet-stream") return null;
  const extension = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : "";
  return BY_EXTENSION[extension] ?? null;
}

/** The ticked set whose ✓ time is closest to when the clip was filmed, or null. */
export function suggestSet(sets: WorkoutSet[], recordedAt: string | null): WorkoutSet | null {
  if (recordedAt === null) return null;
  const at = Date.parse(recordedAt);
  let best: WorkoutSet | null = null;
  let bestGap = Infinity;
  for (const set of sets) {
    if (set.done_at === null) continue;
    const gap = Math.abs(Date.parse(set.done_at) - at);
    if (gap < bestGap) [best, bestGap] = [set, gap];
  }
  return best;
}

export type Part = { start: number; end: number };

/** Round to a tenth of a second, the precision of the trim fields. */
export const tenth = (s: number) => Math.round(s * 10) / 10;

/** The first part of a file: all of it, or its first 60 s. */
export function firstPart(duration: number | null): Part {
  return { start: 0, end: tenth(Math.min(duration ?? MAX_CLIP_S, MAX_CLIP_S)) };
}

/** The part after `last`: the next 60 s of the file, or null when `last` reaches its end. */
export function nextPart(last: Part, duration: number | null): Part | null {
  const end = duration ?? Infinity;
  if (last.end >= end) return null;
  return { start: last.end, end: tenth(Math.min(end, last.end + MAX_CLIP_S)) };
}

export type TrimError = "order" | "tooLong" | "afterEnd";

export function trimError(part: Part, duration: number | null): TrimError | null {
  if (!(part.start >= 0) || !(part.end > part.start)) return "order";
  if (part.end - part.start > MAX_CLIP_S + 1e-9) return "tooLong";
  if (duration !== null && part.end > duration + 0.5) return "afterEnd";
  return null;
}

/** What the browser says about the connection (`navigator.connection`, not on every browser). */
export type Connection = { type?: string } | undefined;

/**
 * Whether the queue may upload now: on Wi-Fi or a cable, or when the Athlete tapped Upload now.
 * Never on mobile data. A browser that does not say (Safari, Firefox) uploads on a desktop
 * (a fine pointer) and waits for Upload now on a phone.
 */
export function canUploadNow(connection: Connection, override: boolean, finePointer: boolean): boolean {
  if (override) return true;
  const type = connection?.type;
  if (type === "wifi" || type === "ethernet" || type === "wimax") return true;
  if (type === undefined || type === "unknown" || type === "other") return finePointer;
  return false; // cellular, bluetooth, none
}

/** The wait after `attempts` failed uploads: 30 s, 1 min, 2 min … up to an hour. */
export function backoffMs(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 60 * 60_000);
}

/** "1:05.3" style time for the trim fields. */
export function formatClock(seconds: number): string {
  const s = tenth(seconds);
  const minutes = Math.floor(s / 60);
  const rest = (s - minutes * 60).toFixed(1).padStart(4, "0");
  return `${minutes}:${rest}`;
}
