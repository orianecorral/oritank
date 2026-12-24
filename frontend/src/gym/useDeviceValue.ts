import { useCallback, useEffect, useState } from "react";
import { localDb } from "../db/local";

const written = new Set<(key: string, value: unknown) => void>();

/** Write a value this phone keeps for itself; every screen showing it follows. */
export async function putDeviceValue(key: string, value: unknown): Promise<void> {
  written.forEach((f) => f(key, value));
  await localDb.meta.put({ key, value });
}

/** A value this phone keeps for itself (Dexie `meta`, never synced). `ready` once it was read. */
export function useDeviceValue<T>(key: string, initial: T): { value: T; set: (value: T) => void; ready: boolean } {
  const [state, setState] = useState({ value: initial, ready: false });
  useEffect(() => {
    let alive = true;
    const follow = (changed: string, value: unknown) => {
      if (changed === key) setState({ value: value as T, ready: true });
    };
    written.add(follow);
    localDb.meta
      .get(key)
      .then((row) => alive && setState((s) => (s.ready ? s : { value: row === undefined ? s.value : (row.value as T), ready: true })))
      .catch(() => alive && setState((s) => ({ ...s, ready: true })));
    return () => {
      alive = false;
      written.delete(follow);
    };
  }, [key]);
  const set = useCallback((value: T) => void putDeviceValue(key, value).catch(() => undefined), [key]);
  return { ...state, set };
}
