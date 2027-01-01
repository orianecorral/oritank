import type { SyncRow } from "../workouts/types";

/**
 * Rep quality: what the phone saw on the video of one set. The video is analysed on the phone
 * and never leaves it. The measures are a synced row; the small images stay on this phone.
 */

export const MOVEMENTS = ["squat", "pull", "dip", "muscle_up"] as const;
export type Movement = (typeof MOVEMENTS)[number];

/** One rep's measures. What the camera did not show is null. */
export type Rep = {
  /** Where the rep starts in the video, in seconds. */
  at_s: number;
  /** From its start to its end, pauses included. */
  lasts_s: number;
  /** Null for a dip: the shoulders hide behind the bars and its times are not reliable. */
  up_s: number | null;
  down_s: number | null;
  /** Distance travelled, as a share of the set's longest rep: its depth, or its height. */
  range: number | null;
  /** The sharpest angle at the hips on the way up (muscle-up). */
  hip_deg: number | null;
  /** Shoulder, hip and ankle at the turn: 180° is a straight body (dip, muscle-up). */
  line_deg: number | null;
};

export type RepReview = SyncRow & { set_id: string; movement: Movement; reps: Rep[] };

/** A body point: across, down (shares of the image) and how sure the model is. */
export type Point = readonly [x: number, y: number, sure: number];

/** Images per rep, evenly spread: 0 is the start, TURN the far end, LAST back at the start. */
export const TURN = 6;
export const LAST = 12;
/** The extra image of a muscle-up, where the hips are bent the most. */
export const FOLD = 13;

/** One small image of one rep. Kept on this phone only. */
export type RepImage = {
  /** `${review_id}/${rep}/${step}` */
  id: string;
  review_id: string;
  rep: number;
  step: number;
  image: Blob;
  /** Close-up of the feet, where their position counts (pull-up, muscle-up). */
  feet: Blob | null;
  width: number;
  height: number;
  /** JOINTS, as shares of this image. */
  joints: Point[];
};

/** The model's points that are kept and drawn: shoulders, elbows, wrists, hips, knees, ankles, toes. */
export const JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32] as const;
/** Pairs of positions in JOINTS joined by a line. */
export const BONES: readonly (readonly [number, number])[] = [
  [0, 1], [0, 2], [2, 4], [1, 3], [3, 5], [0, 6], [1, 7], [6, 7], [6, 8], [8, 10], [7, 9], [9, 11], [10, 12], [11, 13],
];
