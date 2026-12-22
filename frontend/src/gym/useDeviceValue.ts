import { useCallback, useEffect, useState } from "react";
import { localDb } from "../db/local";

/** A value this phone keeps for itself (Dexie `meta`, never synced). `ready` once it was read. */
export function useDeviceValue<T>(key: string, initial: T): { value: T; set: (value: T) => void; ready: boolean } {
  const [state, setState] = useState({ value: initial, ready: false });
  useEffect(() => {
    let alive = true;
    localDb.meta
      .get(key)
      .then((row) => alive && setState((s) => (s.ready ? s : { value: row === undefined ? s.value : (row.value as T), ready: true })))
      .catch(() => alive && setState((s) => ({ ...s, ready: true })));
    return () => {
      alive = false;
    };
  }, [key]);
  const set = useCallback(
    (value: T) => {
      setState({ value, ready: true });
      void localDb.meta.put({ key, value }).catch(() => undefined);
    },
    [key],
  );
  return { ...state, set };
}
