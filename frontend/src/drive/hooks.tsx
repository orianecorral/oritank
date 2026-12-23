import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { localDb } from "../db/local";
import { useOnline } from "../lib/useOnline";
import { LOG_KEY } from "../workouts/hooks";
import { check, clientId, isDue, readLink, readRevision, signInUrl } from "./link";

/** Under the logging key: an edit or a logged Session changes what is left to decide. */
export const DRIVE_QUERY = [...LOG_KEY, "drive"] as const;

export function useDriveLink() {
  return useQuery({ queryKey: [...DRIVE_QUERY, "link"], queryFn: () => readLink(localDb), networkMode: "always" }).data;
}

/** The waiting version of the file that a Program follows, compared with it. */
export function useRevision(programId: string) {
  return useQuery({
    queryKey: [...DRIVE_QUERY, "revision", programId],
    queryFn: async () => {
      const found = await readRevision(localDb);
      return found?.link.program_id === programId ? found : null;
    },
    networkMode: "always", // reads IndexedDB, never the network
  });
}

/** The way to Google's sign-in, or null when this oritank has none set up. */
export function useDriveSignIn() {
  const online = useOnline();
  const client = useQuery({ queryKey: ["drive-client"], queryFn: clientId, staleTime: Infinity, retry: false }).data;
  if (!client) return null;
  return {
    online,
    start: async (programId: string | null) => window.location.assign(await signInUrl(localDb, client, programId)),
  };
}

export function useDriveCheck() {
  const queryClient = useQueryClient();
  return async () => {
    await check(localDb, new Date());
    await queryClient.invalidateQueries({ queryKey: DRIVE_QUERY });
  };
}

/** Looks for a new version of the file when the app is opened or comes back online. */
export function DriveRunner() {
  const queryClient = useQueryClient();
  useEffect(() => {
    async function run() {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      if (!(await isDue(localDb, new Date()))) return;
      await check(localDb, new Date());
      await queryClient.invalidateQueries({ queryKey: DRIVE_QUERY });
    }
    const look = () => void run().catch(() => undefined);
    look();
    document.addEventListener("visibilitychange", look);
    window.addEventListener("online", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("online", look);
    };
  }, [queryClient]);
  return null;
}
