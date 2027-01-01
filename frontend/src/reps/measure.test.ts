import { describe, expect, it } from "vitest";
import { type Frame, findings, measure, moments } from "./measure";
import { LAST, type Movement, type Point, type Rep, TURN } from "./types";

/** An invented body, upright at `y` (hips), with its hips bent to `bend` degrees of a straight line. */
function body(y: number, { x = 0.5, hip = 180, sure = 1 } = {}): Point[] {
  const points: Point[] = Array.from({ length: 33 }, () => [x, y, 1] as const);
  const put = (i: number, px: number, py: number, s = 1) => (points[i] = points[i + 1] = [px, py, s]);
  const turn = ((180 - hip) * Math.PI) / 180;
  put(11, x, y - 0.2);
  put(23, x, y);
  put(25, x + 0.2 * Math.sin(turn), y + 0.2 * Math.cos(turn));
  put(27, x + 0.4 * Math.sin(turn), y + 0.4 * Math.cos(turn), sure);
  return points;
}

/** Frames at 15 a second following (seconds, hips' height) corners. */
function film(corners: readonly (readonly [number, number])[], at: (y: number, t: number) => Point[] | null = (y) => body(y)): Frame[] {
  const end = corners[corners.length - 1]![0];
  return Array.from({ length: Math.round(end * 15) + 1 }, (_, i) => {
    const t = i / 15;
    const k = Math.max(1, corners.findIndex(([c]) => c >= t));
    const [[t0, y0], [t1, y1]] = [corners[k - 1]!, corners[k]!];
    return { t, body: at(y0 + ((y1 - y0) * (t - t0)) / (t1 - t0), t) };
  });
}
const reps = (frames: Frame[], movement: Movement) => measure(frames, movement, 1).map((m) => m.rep);

// Down is a larger y. Two squats: 1 s down, 1 s up; then 1 s down, 2 s up and less deep.
const SQUATS = [[0, 0.4], [1, 0.4], [2, 0.6], [3, 0.4], [4, 0.4], [5, 0.57], [7, 0.4], [8, 0.4]] as const;
const PULLS = [[0, 0.7], [1, 0.7], [2, 0.5], [3, 0.7], [4, 0.7], [5.5, 0.5], [6.5, 0.7], [7, 0.7]] as const;

describe("measure", () => {
  it("times each squat and compares its depth with the deepest", () => {
    const [first, second] = reps(film(SQUATS), "squat");
    expect(first!.up_s).toBeCloseTo(0.87, 0);
    expect(second!.up_s! / first!.up_s!).toBeGreaterThan(1.6);
    expect(first!.down_s).toBeCloseTo(0.9, 0);
    expect(first!.range).toBe(1);
    expect(second!.range).toBeCloseTo(0.85, 1);
    expect(first).toMatchObject({ hip_deg: null, line_deg: null });
  });

  it("puts a squat's turn at the bottom and a pull-up's at the top", () => {
    const [squat] = measure(film(SQUATS), "squat", 1);
    expect(squat!.span.turn).toBeCloseTo(2, 0);
    expect(squat!.span.start).toBeLessThan(squat!.span.turn);
    const pulls = measure(film(PULLS), "pull", 1);
    expect(pulls).toHaveLength(2);
    expect(pulls[0]!.span.turn).toBeCloseTo(2, 0);
    expect(pulls[1]!.rep.down_s).not.toBeNull();
  });

  it("keeps the last pull-up when the video ends at the top", () => {
    const [only, ...more] = reps(film(PULLS.slice(0, 3)), "pull");
    expect(more).toEqual([]);
    expect(only).toMatchObject({ range: 1, down_s: null });
  });

  it("gives a muscle-up's sharpest hip angle and its body line above the bar", () => {
    const [m] = measure(film(PULLS.slice(0, 4), (y, t) => body(y, { hip: t > 1.3 && t < 1.7 ? 95 : 180 })), "muscle_up", 1);
    expect(m!.rep.hip_deg).toBe(95);
    expect(m!.rep.line_deg).toBe(180);
    expect(m!.span.fold).toBeGreaterThan(1.2);
    expect(m!.span.fold).toBeLessThan(1.8);
  });

  it("says nothing of a dip's times, nor of a line whose ankles are hidden", () => {
    const [dip] = reps(film(SQUATS, (y) => body(y, { sure: 0.2 })), "dip");
    expect(dip).toMatchObject({ up_s: null, down_s: null, line_deg: null });
  });

  it("ignores somebody else walking in, and images without anybody", () => {
    const frames = film(SQUATS, (y, t) => (t > 3.2 && t < 3.5 ? body(0.2, { x: 0.95 }) : t > 3.5 && t < 3.6 ? null : body(y)));
    expect(reps(frames, "squat")).toHaveLength(2);
  });

  it("finds no rep in a body that stands still, or in an empty video", () => {
    expect(reps(film([[0, 0.5], [3, 0.505], [6, 0.5]]), "squat")).toEqual([]);
    expect(reps(film(SQUATS, () => null), "squat")).toEqual([]);
  });

  it("spreads the images over the way there and the way back", () => {
    const at = moments({ start: 1, turn: 2, end: 5, fold: null });
    expect(at).toHaveLength(LAST + 1);
    expect([at[0], at[TURN], at[LAST]]).toEqual([1, 2, 5]);
  });
});

describe("findings", () => {
  const rep = (up_s: number | null, range: number): Rep => ({ at_s: 0, lasts_s: 2, up_s, down_s: 1, range, hip_deg: null, line_deg: null });
  it("names a slower end and the rep that falls short", () => {
    expect(findings([rep(1, 1), rep(1.1, 0.8), rep(1.5, 0.95)])).toEqual([
      { kind: "slower", from: 1, to: 1.5 },
      { kind: "shorter", rep: 2, percent: 80 },
    ]);
  });
  it("says nothing of differences the camera could make", () => {
    expect(findings([rep(1, 1), rep(1.1, 0.92)])).toEqual([]);
    expect(findings([rep(null, 1), rep(null, 1)])).toEqual([]);
  });
});
