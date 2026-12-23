import { useQuery, useQueryClient } from "@tanstack/react-query";
import { localDb } from "../db/local";
import { TOUR_KEY } from "./steps";

const QUERY_KEY = ["tour-seen"] as const;

/** Whether the tour was taken or declined on this phone; undefined until read. Shared, so the welcome goes as the tour ends. */
export function useTourSeen(): { seen: boolean | undefined; markSeen: () => void } {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => (await localDb.meta.get(TOUR_KEY))?.value === true,
    networkMode: "always", // reads IndexedDB, never the network
  });
  function markSeen() {
    queryClient.setQueryData(QUERY_KEY, true);
    void localDb.meta.put({ key: TOUR_KEY, value: true }).catch(() => undefined);
  }
  return { seen: data, markSeen };
}
