/**
 * Following the body all along a video. A long enough one is read in two halves at the same time,
 * each with its own model. The halves share a moment: when they do not see the same body there
 * (somebody else is in the picture), the first half goes on alone, as if there were no second.
 */
import type { Frame } from "./measure";

/** Half of what the two halves share, in seconds. */
const SHARED = 0.7;
/** Shorter videos are not worth a second model. */
const WORTH_SPLITTING = 6;
/** How far apart the halves may place the shoulders and hips, as a share of the image. */
const CLOSE = 0.04;
const TORSO = [11, 12, 23, 24];

/** Reads the images between two moments. Each call goes on where that reader stopped. */
export type Reader = { read: (from: number, to: number) => Promise<Frame[]>; close: () => void };

/** Whether two readings of the same moment follow the same body. */
export function agree(a: readonly Frame[], b: readonly Frame[]): boolean {
  const gaps = a.flatMap((f) => {
    const near = b.reduce<Frame | null>((best, g) => (!best || Math.abs(g.t - f.t) < Math.abs(best.t - f.t) ? g : best), null);
    if (!near || Math.abs(near.t - f.t) > 0.05) return [];
    if (!f.body || !near.body) return [f.body === near.body ? 0 : 1];
    const [one, other] = [f.body, near.body];
    return [Math.max(...TORSO.map((j) => Math.hypot(one[j]![0] - other[j]![0], one[j]![1] - other[j]![1])))];
  });
  return gaps.length >= 3 && gaps.sort((x, y) => x - y)[gaps.length >> 1]! <= CLOSE;
}

/** `open` starts a reader; the second one may fail, the first may not. */
export async function follow(end: number, open: () => Promise<Reader>, parallel: boolean): Promise<Frame[]> {
  const first = await open();
  // After the first, so the model is downloaded once.
  const second = parallel && end > WORTH_SPLITTING ? await open().catch(() => null) : null;
  try {
    if (!second) return await first.read(0, end);
    const middle = end / 2;
    const [a, b] = await Promise.all([first.read(0, middle + SHARED), second.read(middle - SHARED, end).catch(() => null)]);
    const shared = (f: Frame) => f.t >= middle && f.t <= middle + SHARED;
    if (b && agree(a.filter(shared), b.filter(shared))) {
      const join = middle + SHARED / 2;
      return [...a.filter((f) => f.t < join), ...b.filter((f) => f.t >= join)];
    }
    return [...a, ...(await first.read(middle + SHARED, end)).filter((f) => f.t > a[a.length - 1]!.t)];
  } finally {
    first.close();
    second?.close();
  }
}
