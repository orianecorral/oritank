import { useQuery } from "@tanstack/react-query";
import { Unauthenticated, api } from "../api/client";
import { CATALOG_META_KEY } from "../catalog/sync";
import { type LocalDb, localDb } from "../db/local";
import { CURSOR_META_KEY } from "../sync/pull";
import { LAST_SYNC_META_KEY, syncIdle } from "../sync/sync";

export type Me = { account_id: string; email: string; athlete_id: string };

export const ME_KEY = ["me"] as const;
export const ME_META_KEY = "me";

/**
 * The signed-in Account, or null when signed out.
 *
 * The last Account the server confirmed is remembered on the phone, so the app still opens
 * offline (or while the server is down). Only a 401 signs the phone out.
 */
export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async (): Promise<Me | null> => {
      try {
        const me = await api.get<Me>("/auth/me");
        await localDb.meta.put({ key: ME_META_KEY, value: me });
        return me;
      } catch (error) {
        if (error instanceof Unauthenticated) {
          await forgetAccount(localDb);
          return null;
        }
        const remembered = (await localDb.meta.get(ME_META_KEY))?.value as Me | undefined;
        if (remembered) return remembered;
        throw error;
      }
    },
    staleTime: 5 * 60_000,
    networkMode: "always", // offline falls back to the remembered Account instead of pausing
  });
}

/**
 * Drop everything on the phone that belongs to the signed-out Athlete, unsynced changes
 * included: Settings asks first when the outbox is not empty.
 */
export async function forgetAccount(db: LocalDb): Promise<void> {
  const owned = [db.catalogExercises, db.workouts, db.workoutBlocks, db.workoutSets, db.weighIns, db.outbox];
  await syncIdle(db);
  await db.transaction("rw", [db.meta, ...owned], async () => {
    await db.meta.bulkDelete([ME_META_KEY, CATALOG_META_KEY, CURSOR_META_KEY, LAST_SYNC_META_KEY]);
    await Promise.all(owned.map((table) => table.clear()));
  });
}
