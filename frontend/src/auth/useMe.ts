import { type QueryClient, useQuery } from "@tanstack/react-query";
import { Unauthenticated, api } from "../api/client";
import { CATALOG_META_KEY } from "../catalog/sync";
import { type LocalDb, localDb } from "../db/local";
import { clearDrafts } from "../notes/draft";
import { REST_KEY, REST_LENGTHS_KEY } from "../gym/rest";
import { DRIVE_KEY, DRIVE_PENDING_KEY } from "../drive/link";
import { CYCLE_KEY } from "../cycle/repo";
import { GARMIN_KEY } from "../health/link";
import { MUSIC_KEY, MUSIC_PENDING_KEY } from "../music/session";
import { TOUR_KEY } from "../tour/steps";
import { VOICE_KEY } from "../voice/recogniser";
import { CURSOR_META_KEY } from "../sync/pull";
import { LAST_SYNC_META_KEY, syncIdle } from "../sync/sync";
import { forgetFilms } from "../reps/repo";
import { queueIdle } from "../videos/queue";

export type Me = {
  account_id: string;
  email: string;
  athlete_id: string;
  /** Set on a guest's Account: when it is erased. Absent from an Account remembered by an older version. */
  guest_expires_at?: string | null;
  /** The owner: may invite people. */
  can_invite?: boolean;
};

export const isGuest = (me: Me | null | undefined): boolean => Boolean(me?.guest_expires_at);

export const ME_KEY = ["me"] as const;
export const ME_META_KEY = "me";
/** The Athlete whose unsynced changes were kept when their session expired (#31). */
export const UNSYNCED_OWNER_META_KEY = "unsyncedOwner";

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
        await adoptKeptChanges(localDb, me);
        await localDb.meta.put({ key: ME_META_KEY, value: me });
        return me;
      } catch (error) {
        if (error instanceof Unauthenticated) {
          await sessionExpired(localDb);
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
 * Before the first screen: start from the Account this phone remembers, or signed out when it
 * remembers none, instead of waiting for the server. `useMe` still asks it right away.
 */
export async function startFromMemory(queryClient: QueryClient, db: LocalDb = localDb): Promise<void> {
  const slow = new Promise<"slow">((resolve) => setTimeout(() => resolve("slow"), 2000));
  // A phone storage that does not answer must not keep the app from opening: ask the server instead.
  const remembered = await Promise.race([db.meta.get(ME_META_KEY).catch(() => "slow" as const), slow]);
  if (remembered === "slow") return;
  queryClient.setQueryData<Me | null>(ME_KEY, (remembered?.value as Me | undefined) ?? null, { updatedAt: 0 });
}

/**
 * The server no longer knows this phone's session. Unsynced changes are not erased without
 * asking: they are kept, marked with the Athlete they belong to, until someone signs in.
 * Without unsynced changes (or a known owner), everything is forgotten as on sign-out.
 */
async function sessionExpired(db: LocalDb): Promise<void> {
  // Already kept by an earlier 401: every reload of the login page comes back here.
  if ((await keptChanges(db)) > 0) return;
  const me = (await db.meta.get(ME_META_KEY))?.value as Me | undefined;
  const owner = me?.athlete_id;
  // A guest's time is up: the server erased the Account, so nobody can ever claim those changes.
  if (owner && !isGuest(me) && (await db.outbox.count()) > 0) {
    await db.meta.put({ key: UNSYNCED_OWNER_META_KEY, value: owner });
    await db.meta.delete(ME_META_KEY);
    return;
  }
  await forgetAccount(db);
}

/**
 * Changes on this phone that wait for their owner to sign in again. A new Account must not be
 * opened over them: that would erase them.
 */
export async function keptChanges(db: LocalDb): Promise<number> {
  return (await db.meta.get(UNSYNCED_OWNER_META_KEY)) === undefined ? 0 : db.outbox.count();
}

/**
 * Kept changes go back to their own Athlete only. Anyone else signing in on this phone starts
 * from a clean phone, so another Athlete's rows can never be pushed into their account.
 */
async function adoptKeptChanges(db: LocalDb, me: Me): Promise<void> {
  const owner = (await db.meta.get(UNSYNCED_OWNER_META_KEY))?.value;
  if (owner === undefined) return;
  if (owner !== me.athlete_id) await forgetAccount(db);
  await db.meta.delete(UNSYNCED_OWNER_META_KEY);
}

/**
 * Drop everything on the phone that belongs to the signed-out Athlete, unsynced changes
 * included: Settings asks first when the outbox is not empty.
 */
export async function forgetAccount(db: LocalDb): Promise<void> {
  const owned = [
    db.catalogExercises,
    db.workouts,
    db.workoutBlocks,
    db.workoutSets,
    db.weighIns,
    db.exerciseNotes,
    db.programs,
    db.programWeeks,
    db.programSessions,
    db.prescriptions,
    db.referenceMaxes,
    db.attemptPlans,
    db.dayEntries,
    db.healthDays,
    db.workoutHearts,
    db.periods,
    db.videoFiles,
    db.liftVideos,
    db.videoBlobs,
    db.repReviews,
    db.repImages,
    db.outbox,
  ];
  clearDrafts();
  forgetFilms();
  await syncIdle(db);
  await queueIdle(db); // an upload in flight must not write a file row back
  await db.transaction("rw", [db.meta, ...owned], async () => {
    await db.meta.bulkDelete([ME_META_KEY, CATALOG_META_KEY, CURSOR_META_KEY, LAST_SYNC_META_KEY, UNSYNCED_OWNER_META_KEY, REST_KEY, REST_LENGTHS_KEY, VOICE_KEY, TOUR_KEY, CYCLE_KEY, GARMIN_KEY, DRIVE_KEY, DRIVE_PENDING_KEY, MUSIC_KEY, MUSIC_PENDING_KEY]);
    await Promise.all(owned.map((table) => table.clear()));
  });
}
