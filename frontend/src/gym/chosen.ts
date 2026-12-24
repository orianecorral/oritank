import { useSyncExternalStore } from "react";

/** The step gone to by hand in Gym Mode; null follows the Workout. Shared with the Android banner. */
let chosen: string | null = null;
const listeners = new Set<() => void>();

export function setChosenStep(id: string | null): void {
  if (chosen === id) return;
  chosen = id;
  listeners.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

export const useChosenStep = () => useSyncExternalStore(subscribe, () => chosen);
