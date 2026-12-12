/**
 * The EMOM clock as plain state (#30). Elapsed time is always worked out from timestamps,
 * `now − startedAt − pausedMs`, never by counting ticks, so Pause/Resume is exact and a
 * throttled or backgrounded tab never drifts. The clock only tells time: it never logs a set.
 */

export type EmomClock = {
  /** Epoch ms of Start, or null before it. */
  startedAt: number | null;
  /** Epoch ms of the current pause, or null while running. */
  pausedAt: number | null;
  /** Total paused time before the current pause. */
  pausedMs: number;
};

export const CLOCK_IDLE: EmomClock = { startedAt: null, pausedAt: null, pausedMs: 0 };

export const MINUTE_MS = 60_000;

export function startClock(clock: EmomClock, now: number): EmomClock {
  return clock.startedAt === null ? { startedAt: now, pausedAt: null, pausedMs: 0 } : clock;
}

export function pauseClock(clock: EmomClock, now: number): EmomClock {
  return clock.startedAt === null || clock.pausedAt !== null ? clock : { ...clock, pausedAt: now };
}

export function resumeClock(clock: EmomClock, now: number): EmomClock {
  if (clock.pausedAt === null) return clock;
  return { ...clock, pausedAt: null, pausedMs: clock.pausedMs + (now - clock.pausedAt) };
}

export function elapsedMs(clock: EmomClock, now: number): number {
  if (clock.startedAt === null) return 0;
  return Math.max(0, (clock.pausedAt ?? now) - clock.startedAt - clock.pausedMs);
}

export type ClockView = {
  started: boolean;
  /** Started, not paused, not finished. */
  running: boolean;
  /** The current minute, 1 to the length. */
  minute: number;
  /** Whole seconds left in the current minute (rounded up). */
  secondsLeft: number;
  finished: boolean;
};

export function clockView(clock: EmomClock, minutes: number, now: number): ClockView {
  const elapsed = elapsedMs(clock, now);
  const finished = clock.startedAt !== null && elapsed >= minutes * MINUTE_MS;
  const minute = Math.min(minutes, Math.floor(elapsed / MINUTE_MS) + 1);
  const intoMinute = finished ? MINUTE_MS : elapsed - (minute - 1) * MINUTE_MS;
  return {
    started: clock.startedAt !== null,
    running: clock.startedAt !== null && clock.pausedAt === null && !finished,
    minute,
    secondsLeft: Math.ceil((MINUTE_MS - intoMinute) / 1000),
    finished,
  };
}
