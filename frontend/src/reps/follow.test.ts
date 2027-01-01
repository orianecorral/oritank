import { expect, test, vi } from "vitest";
import { agree, follow, type Reader } from "./follow";
import type { Frame } from "./measure";
import type { Point } from "./types";

const body = (x: number): Point[] => Array.from({ length: 33 }, () => [x, 0.5, 1] as const);
/** A reader that always sees somebody at `x`, or nobody. */
function reader(x: number | null) {
  const read = vi.fn((from: number, to: number) => {
    const frames: Frame[] = [];
    for (let i = Math.ceil(from * 10); i < to * 10; i++) frames.push({ t: i / 10, body: x === null ? null : body(x) });
    return Promise.resolve(frames);
  });
  return { read, close: vi.fn() } satisfies Reader;
}
const opening = (...readers: Reader[]) => vi.fn(() => (readers.length ? Promise.resolve(readers.shift()!) : Promise.reject(new Error("no memory"))));
const inOrder = (frames: readonly Frame[]) => frames.every((f, i) => i === 0 || f.t > frames[i - 1]!.t);

test("joins two halves that follow the same body, without a gap or a repeat", async () => {
  const [a, b] = [reader(0.5), reader(0.52)];
  const frames = await follow(20, opening(a, b), true);
  expect(frames).toHaveLength(200);
  expect(inOrder(frames)).toBe(true);
  expect(frames[199]!.body![0]![0]).toBe(0.52);
  expect(a.read).toHaveBeenCalledTimes(1);
  expect(a.close).toHaveBeenCalled();
  expect(b.close).toHaveBeenCalled();
});

test.each([["somebody else", 0.8], ["nobody", null]])("goes on with the first half's body when the second sees %s", async (_, x) => {
  const a = reader(0.5);
  const frames = await follow(20, opening(a, reader(x)), true);
  expect(frames).toHaveLength(200);
  expect(inOrder(frames)).toBe(true);
  expect(frames.every((f) => f.body![0]![0] === 0.5)).toBe(true);
});

test("reads alone when the video is short, the phone small, or a second model does not fit", async () => {
  for (const [end, parallel] of [[4, true], [20, false], [20, true]] as const) {
    const frames = await follow(end, opening(reader(0.5)), parallel);
    expect(frames).toHaveLength(end * 10);
  }
});

test("halves without a shared moment do not agree", () => {
  expect(agree([], [])).toBe(false);
});
