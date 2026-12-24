import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { localDb } from "../db/local";
import { LOG_KEY } from "../workouts/hooks";
import type { SyncRow } from "../workouts/types";
import { useMe } from "../auth/useMe";
import { adoptServerKey, isDue, readLink, refresh } from "./link";

const live = (row: SyncRow) => row.deleted_at === null;
export const LINK_KEY = ["garmin-link"] as const;

/** Every measured day, oldest first. Under the logging key: each sync refreshes it. */
export function useHealthDays() {
  return useQuery({
    queryKey: [...LOG_KEY, "healthDays"],
    queryFn: async () => (await localDb.healthDays.orderBy("day").toArray()).filter(live),
    networkMode: "always", // reads IndexedDB, never the network
  });
}

export function useWorkoutHeart(workoutId: string) {
  return useQuery({
    queryKey: [...LOG_KEY, "workoutHeart", workoutId],
    queryFn: async () => (await localDb.workoutHearts.where("workout_id").equals(workoutId).toArray()).find(live) ?? null,
    networkMode: "always",
  });
}

export function useGarminLink() {
  return useQuery({ queryKey: LINK_KEY, queryFn: () => readLink(localDb), networkMode: "always" });
}

/** Asks Garmin for what is new when the app is opened or comes back online, at most once an hour. */
export function GarminRunner() {
  const queryClient = useQueryClient();
  const owner = useMe().data?.can_invite === true;
  useEffect(() => {
    async function check() {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      const now = new Date();
      if (owner) {
        await adoptServerKey(localDb, now);
        await queryClient.invalidateQueries({ queryKey: LINK_KEY });
      }
      if (!isDue(await readLink(localDb), now)) return;
      await refresh(localDb, now);
      await queryClient.invalidateQueries({ queryKey: LINK_KEY });
    }
    const run = () => void check().catch(() => undefined);
    run();
    document.addEventListener("visibilitychange", run);
    window.addEventListener("online", run);
    return () => {
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("online", run);
    };
  }, [queryClient, owner]);
  return null;
}
