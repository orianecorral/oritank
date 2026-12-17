import { useQuery } from "@tanstack/react-query";
import { localDb } from "../db/local";
import { LOG_KEY } from "../workouts/hooks";
import type { LiftGroups, ProgressData } from "./logic";
import { federationLifts } from "./competitions";
import { loadProgress } from "./repo";

export type ProgressSnapshot = { data: ProgressData; liftGroups: LiftGroups | null };

/**
 * Everything Progress shows, read from the phone (works offline). It lives under the logging
 * key, so every logging write and every finished sync refreshes it.
 */
export function useProgress() {
  return useQuery({
    queryKey: [...LOG_KEY, "progress"],
    queryFn: async (): Promise<ProgressSnapshot> => {
      const [data, liftGroups] = await Promise.all([loadProgress(localDb), federationLifts(localDb)]);
      return { data, liftGroups };
    },
    networkMode: "always", // reads IndexedDB, never the network
  });
}
