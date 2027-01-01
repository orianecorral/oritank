/**
 * From body points over time to reps and their measures. Pure: no video, no model.
 *
 * The signal is the height of the body (shoulders and hips; hips only for a squat), in torso
 * lengths, so the camera's distance does not matter. Hands are never used: they hide behind the
 * bar. Everything here comes from one camera, so it compares reps of one set with each other.
 */
import { LAST, type Movement, type Point, type Rep, TURN } from "./types";

/** What the model saw at `t` seconds: 33 points, or null when it found nobody. */
export type Frame = { t: number; body: Point[] | null };

/** When a rep starts, turns and ends, and where a muscle-up's hips are bent the most. */
export type Span = { start: number; turn: number; end: number; fold: number | null };
export type Measured = { span: Span; rep: Rep };

/** Ends of a movement ignored when timing it: the body barely moves there. */
const TRIM = 0.07;
/** A point the model is less sure of than this was probably not in sight. */
const SURE = 0.5;
/** A turn counts when the body moved at least this share of the set's usual travel. */
const TRAVEL = 0.5;
/** Shorter travels than this, in torso lengths, are somebody fidgeting. */
const MIN_TRAVEL = 0.2;

const SHOULDER = 11;
const HIP = 23;
const KNEE = 25;
const ANKLE = 27;

type XY = readonly [number, number];

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** The middle of the left and right point, with `y` stretched so both axes use the same unit. */
function middle(body: readonly Point[], left: number, aspect: number): XY {
  const [a, b] = [body[left]!, body[left + 1]!];
  return [(a[0] + b[0]) / 2, ((a[1] + b[1]) / 2) * aspect];
}

function angle(a: XY, corner: XY, b: XY): number {
  const [ux, uy, vx, vy] = [a[0] - corner[0], a[1] - corner[1], b[0] - corner[0], b[1] - corner[1]];
  const size = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (size === 0) return 180;
  return (Math.acos(Math.min(1, Math.max(-1, (ux * vx + uy * vy) / size))) * 180) / Math.PI;
}

type Sample = { t: number; x: number; y: number; torso: number };

/** The body's height over time, smoothed, without moments where the model followed somebody else. */
function signal(frames: readonly Frame[], movement: Movement, aspect: number): { t: number; y: number }[] {
  let kept: Sample[] = frames.flatMap(({ t, body }) => {
    if (!body) return [];
    const [s, h] = [middle(body, SHOULDER, aspect), middle(body, HIP, aspect)];
    const y = movement === "squat" ? -h[1] : -(s[1] + h[1]) / 2;
    return [{ t, x: h[0], y, torso: Math.hypot(s[0] - h[0], s[1] - h[1]) }];
  });
  const torso = median(kept.map((o) => o.torso));
  const x = median(kept.map((o) => o.x));
  if (torso === 0) return [];
  kept = kept.filter((o) => Math.abs(o.x - x) < 0.25 && o.torso > torso * 0.5 && o.torso < torso * 1.6);
  // A jump means the model went from one body to another: keep the longest stretch.
  const parts: Sample[][] = [[]];
  kept.forEach((o, i) => {
    const before = kept[i - 1];
    if (before && (Math.abs(o.y - before.y) > torso * 0.35 || o.t - before.t > 0.5)) parts.push([]);
    parts[parts.length - 1]!.push(o);
  });
  kept = parts.reduce((best, part) => (part.length > best.length ? part : best));
  const steady = kept.map((_, i) => median(kept.slice(Math.max(0, i - 2), i + 3).map((o) => o.y)) / torso);
  return kept.map((o, i) => {
    const near = steady.slice(Math.max(0, i - 1), i + 2);
    return { t: o.t, y: near.reduce((a, b) => a + b) / near.length };
  });
}

/** Positions of the alternating lows and highs. */
function turns(y: readonly number[]): { high: boolean; i: number }[] {
  const sorted = [...y].sort((a, b) => a - b);
  const at = (share: number) => sorted[Math.floor(sorted.length * share)] ?? 0;
  const need = Math.max((at(0.97) - at(0.03)) * TRAVEL, MIN_TRAVEL);
  const found: { high: boolean; i: number }[] = [];
  let [low, high, way] = [0, 0, 0];
  y.forEach((v, i) => {
    if (v < y[low]!) low = i;
    if (v > y[high]!) high = i;
    if (way >= 0 && y[high]! - v >= need) {
      found.push({ high: true, i: high });
      [way, low] = [-1, i];
    } else if (way <= 0 && v - y[low]! >= need) {
      found.push({ high: false, i: low });
      [way, high] = [1, i];
    }
  });
  // The video ends on the way up, or back down.
  if (way !== 0) found.push(way > 0 ? { high: true, i: high } : { high: false, i: low });
  return found;
}

/** The middle value of `read` around a moment, so one bad image does not decide. */
function around(frames: readonly Frame[], t: number, read: (body: Point[]) => number | null): number | null {
  const values = frames.flatMap((f) => {
    const value = f.body && Math.abs(f.t - t) < 0.14 ? read(f.body) : null;
    return value === null ? [] : [value];
  });
  return values.length === 0 ? null : median(values);
}

/** An angle through the body at `corner`, null when one of its points is out of sight on both sides. */
const bodyAngle = (corner: number, end: number, aspect: number) => (body: Point[]) => {
  const seen = [SHOULDER, corner, end].every((i) => Math.max(body[i]![2], body[i + 1]![2]) >= SURE);
  return seen ? angle(middle(body, SHOULDER, aspect), middle(body, corner, aspect), middle(body, end, aspect)) : null;
};

/** The reps of a set. `aspect` is the image's height over its width. */
export function measure(frames: readonly Frame[], movement: Movement, aspect: number): Measured[] {
  const line = signal(frames, movement, aspect);
  const y = line.map((o) => o.y);
  const found = turns(y);
  const downFirst = movement === "squat" || movement === "dip";

  const spans = found.flatMap((low, k) => {
    const high = found[k + 1];
    if (low.high || !high) return [];
    const [a, b] = [low.i, high.i];
    const travel = y[b]! - y[a]!;
    // The way up, without its slow ends: where it finishes first, then back to where it left.
    let to = a;
    while (to < b && y[to]! < y[b]! - travel * TRIM) to++;
    let from = to;
    while (from > a && y[from]! > y[a]! + travel * TRIM) from--;
    // The way down: before the rise for a squat or a dip, after it for a pull-up.
    const other = found[downFirst ? k - 1 : k + 2];
    let down: [number, number] | null = null;
    if (downFirst) {
      const top = other?.i ?? 0;
      const drop = y[top]! - y[a]!;
      if (drop > travel * TRAVEL) {
        let end = a;
        while (end > top && y[end]! < y[a]! + drop * TRIM) end--;
        let start = end;
        while (start > top && y[start]! < y[top]! - drop * TRIM) start--;
        down = [start, end];
      }
    } else if (other) {
      // Not below the hang: letting go of the bar is not part of the rep.
      const drop = y[b]! - Math.max(y[other.i]!, y[a]!);
      let start = b;
      while (start < other.i && y[start]! > y[b]! - drop * TRIM) start++;
      let end = start;
      while (end < other.i && y[end]! > y[b]! - drop * (1 - TRIM)) end++;
      down = [start, end];
    }
    return [{ a, b, from, to, down }];
  });
  if (spans.length === 0) return [];

  const time = (i: number) => line[i]!.t;
  // How far each rep went, from where the set's reps start. The shoulders say it best, except in a
  // squat, where leaning forward moves them too.
  const height = (t: number) => around(frames, t, (body) => -middle(body, movement === "squat" ? HIP : SHOULDER, aspect)[1]) ?? 0;
  const level = median(spans.map(({ a, b }) => height(time(downFirst ? b : a))));
  const travels = spans.map(({ a, b }) => Math.abs(height(time(downFirst ? a : b)) - level));
  const longest = Math.max(...travels);

  return spans.map(({ a, b, from, to, down }, k) => {
    const turn = time(downFirst ? a : b);
    const start = downFirst ? time(down ? down[0] : a) : time(from);
    const end = downFirst ? time(to) : down ? time(down[1]) : Math.min(turn + 0.5, line[line.length - 1]!.t);
    let fold: number | null = null;
    let hip: number | null = null;
    if (movement === "muscle_up") {
      for (let i = from; i <= to; i++) {
        const value = around(frames, time(i), bodyAngle(HIP, KNEE, aspect));
        if (value !== null && (hip === null || value < hip)) [hip, fold] = [value, time(i)];
      }
    }
    const straight = movement === "dip" || movement === "muscle_up" ? around(frames, turn, bodyAngle(HIP, ANKLE, aspect)) : null;
    const seconds = (from: number, to: number) => Math.round((to - from) * 100) / 100;
    return {
      span: { start, turn, end, fold },
      rep: {
        at_s: Math.round(start * 100) / 100,
        lasts_s: seconds(start, end),
        up_s: movement === "dip" ? null : seconds(time(from), time(to)),
        down_s: movement === "dip" ? null : down && seconds(time(down[0]), time(down[1])),
        range: longest > 0 ? Math.round((travels[k]! / longest) * 100) / 100 : null,
        hip_deg: hip === null ? null : Math.round(hip),
        line_deg: straight === null ? null : Math.round(straight),
      },
    };
  });
}

/** The moment of each image of a rep: as many on the way there as on the way back. */
export function moments(span: Span): number[] {
  return Array.from({ length: LAST + 1 }, (_, i) =>
    i <= TURN
      ? span.start + ((span.turn - span.start) * i) / TURN
      : span.turn + ((span.end - span.turn) * (i - TURN)) / (LAST - TURN),
  );
}

/** What stands out in a set, in one fact each; nothing when the reps are alike. */
export type Finding = { kind: "slower"; from: number; to: number } | { kind: "shorter"; rep: number; percent: number };

export function findings(reps: readonly Rep[]): Finding[] {
  const out: Finding[] = [];
  const ups = reps.flatMap((r) => (r.up_s === null ? [] : [r.up_s]));
  const last = reps[reps.length - 1]?.up_s ?? null;
  // A fifth slower: under that, it may only be the camera.
  if (reps.length > 1 && last !== null && last >= Math.min(...ups) * 1.2) out.push({ kind: "slower", from: Math.min(...ups), to: last });
  const ranges = reps.map((r) => r.range ?? 1);
  const least = Math.min(...ranges);
  // The same video measured twice can differ by 8 %.
  if (least < 0.88) out.push({ kind: "shorter", rep: ranges.indexOf(least) + 1, percent: Math.round(least * 100) });
  return out;
}
