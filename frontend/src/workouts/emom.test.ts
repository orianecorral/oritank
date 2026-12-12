import { describe, expect, it } from "vitest";
import { CLOCK_IDLE, clockView, elapsedMs, pauseClock, resumeClock, startClock } from "./emom";

const MIN = 60_000;

describe("the EMOM clock", () => {
  it("is idle until started: minute 1, nothing elapsed", () => {
    expect(elapsedMs(CLOCK_IDLE, 5_000)).toBe(0);
    expect(clockView(CLOCK_IDLE, 10, 5_000)).toEqual({
      running: false,
      started: false,
      minute: 1,
      secondsLeft: 60,
      finished: false,
    });
  });

  it("counts minutes from the start and ends after its length", () => {
    const c = startClock(CLOCK_IDLE, 1_000);
    expect(clockView(c, 3, 1_000 + 59_500)).toMatchObject({ minute: 1, secondsLeft: 1, running: true });
    expect(clockView(c, 3, 1_000 + MIN)).toMatchObject({ minute: 2, secondsLeft: 60 });
    expect(clockView(c, 3, 1_000 + 3 * MIN)).toMatchObject({ minute: 3, secondsLeft: 0, finished: true, running: false });
  });

  it("pauses and resumes exactly: paused time never counts", () => {
    let c = startClock(CLOCK_IDLE, 0);
    c = pauseClock(c, 90_000); // 1 min 30 s in
    expect(elapsedMs(c, 500_000)).toBe(90_000);
    expect(clockView(c, 10, 500_000)).toMatchObject({ running: false, started: true, minute: 2, secondsLeft: 30 });
    c = resumeClock(c, 500_000);
    expect(elapsedMs(c, 530_000)).toBe(120_000);
    c = pauseClock(c, 530_123);
    c = resumeClock(c, 600_000);
    expect(elapsedMs(c, 600_000)).toBe(120_123);
  });

  it("ignores a pause while paused, a resume while running and a second start", () => {
    const running = startClock(CLOCK_IDLE, 0);
    expect(startClock(running, 9_000)).toBe(running);
    expect(resumeClock(running, 9_000)).toBe(running);
    const paused = pauseClock(running, 10_000);
    expect(pauseClock(paused, 20_000)).toBe(paused);
    expect(pauseClock(CLOCK_IDLE, 1)).toBe(CLOCK_IDLE);
    expect(resumeClock(CLOCK_IDLE, 1)).toBe(CLOCK_IDLE);
  });
});
