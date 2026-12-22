import { useEffect } from "react";
import { type WakeLockSentinelLike, requestWakeLock } from "./device";

/** Keep the screen on while `active`. Nothing happens where the phone cannot do it. */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let sentinel: WakeLockSentinelLike | null = null;
    let stopped = false;
    const acquire = async () => {
      const next = await requestWakeLock();
      if (stopped) return void next?.release().catch(() => undefined);
      void sentinel?.release().catch(() => undefined); // at most one lock held
      sentinel = next;
    };
    // The browser drops the lock when the page is hidden: take it again on return.
    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release().catch(() => undefined);
    };
  }, [active]);
}
