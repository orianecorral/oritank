import { useCallback, useEffect, useRef, useState } from "react";
import { localDb } from "../db/local";
import { type Beeper, createBeeper } from "./device";
import { CLOCK_IDLE, type ClockView, type EmomClock, MINUTE_MS, clockView, elapsedMs, pauseClock, resumeClock, startClock } from "./emom";
import { useWakeLock } from "./useWakeLock";

/** Where a device keeps an EMOM's clock: per device, never synced. */
export const clockKey = (groupId: string) => `emom:${groupId}`;

export type EmomControls = { view: ClockView; start: () => void; pause: () => void; resume: () => void };

/**
 * Run an EMOM's clock on this device: re-render a few times a second while it runs, beep at
 * the top of every minute (and at the end), and hold the Screen Wake Lock while running. The
 * clock survives a reload (Dexie `meta`). It only tells time: it never marks a minute.
 */
export function useEmomClock(groupId: string, minutes: number): EmomControls {
  const key = clockKey(groupId);
  const [clock, setClock] = useState<EmomClock>(CLOCK_IDLE);
  const [now, setNow] = useState(() => Date.now());
  const beeper = useRef<Beeper | null>(null);
  /** The last minute boundary beeped, so a boundary beeps once. */
  const beeped = useRef<number | null>(null);
  const beep = () => (beeper.current ??= createBeeper()).beep();

  useEffect(() => {
    let alive = true;
    localDb.meta
      .get(key)
      .then((row) => {
        const saved = row?.value as EmomClock | undefined;
        if (!alive || !saved) return;
        beeped.current = Math.floor(elapsedMs(saved, Date.now()) / MINUTE_MS);
        setClock(saved);
        setNow(Date.now());
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [key]);

  const save = useCallback(
    (change: (clock: EmomClock, at: number) => EmomClock) => {
      const at = Date.now();
      setClock((current) => {
        const next = change(current, at);
        void localDb.meta.put({ key, value: next }).catch(() => undefined);
        return next;
      });
      setNow(at);
    },
    [key],
  );

  const view = clockView(clock, minutes, now);

  useEffect(() => {
    if (!view.running) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [view.running]);

  // A beep at each minute boundary crossed while running, and one at the end.
  useEffect(() => {
    if (clock.startedAt === null || clock.pausedAt !== null) return;
    const boundary = Math.min(minutes, Math.floor(elapsedMs(clock, now) / MINUTE_MS));
    if (beeped.current !== null && boundary > beeped.current) beep();
    beeped.current = boundary;
  });

  useWakeLock(view.running);

  return {
    view,
    start: () => {
      (beeper.current ??= createBeeper()).unlock(); // inside the tap, so audio may play
      beep();
      beeped.current = 0;
      save(startClock);
    },
    pause: () => save(pauseClock),
    resume: () => save(resumeClock),
  };
}
