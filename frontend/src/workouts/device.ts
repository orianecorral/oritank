/**
 * The EMOM's two device features (#30), each degrading to nothing where unsupported:
 * a beep through Web Audio and the Screen Wake Lock. Neither ever throws.
 */

export type Beeper = {
  /** Create or resume the audio context; call from a tap (browsers need a gesture). */
  unlock: () => void;
  beep: () => void;
};

type AudioWindow = { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };

/** A short beep through Web Audio; silent where there is no AudioContext or it fails. */
export function createBeeper(win: AudioWindow = window as unknown as AudioWindow): Beeper {
  const Ctor = win.AudioContext ?? win.webkitAudioContext;
  let ctx: AudioContext | null = null;
  const context = (): AudioContext | null => {
    if (!Ctor) return null;
    try {
      ctx ??= new Ctor();
      if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
      return ctx;
    } catch {
      return null;
    }
  };
  return {
    unlock: () => void context(),
    beep: () => {
      const c = context();
      if (!c) return;
      try {
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.frequency.value = 880;
        gain.gain.value = 0.3;
        osc.connect(gain).connect(c.destination);
        osc.start(c.currentTime);
        osc.stop(c.currentTime + 0.18);
      } catch {
        // No sound this minute; the clock still shows it.
      }
    },
  };
}

type VibrateNavigator = { vibrate?: (pattern: number | number[]) => boolean };

/** Buzz the phone; nothing where it cannot (iPhones, computers). */
export function vibrate(pattern: number | number[], nav: VibrateNavigator = navigator as unknown as VibrateNavigator): void {
  try {
    nav.vibrate?.(pattern);
  } catch {
    // The sound and the screen still say it.
  }
}

export type WakeLockSentinelLike = { release: () => Promise<void> };
type WakeLockNavigator = { wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> } };

/** Keep the screen on; null where the Wake Lock API is missing or the request is refused. */
export async function requestWakeLock(
  nav: WakeLockNavigator = navigator as unknown as WakeLockNavigator,
): Promise<WakeLockSentinelLike | null> {
  if (!nav.wakeLock) return null;
  try {
    return await nav.wakeLock.request("screen");
  } catch {
    return null;
  }
}
