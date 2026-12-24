import { useQuery } from "@tanstack/react-query";
import { localDb } from "../db/local";
import { LOG_KEY } from "../workouts/hooks";
import { localDate } from "../workouts/logic";
import { periodDays } from "./logic";
import { isCycleOn, listPeriods } from "./repo";
import type { Period } from "./types";

/** The noted periods and whether to show them; undefined while the phone's database is being read. */
export function useCycle(): { on: boolean; periods: Period[] } | undefined {
  return useQuery({
    queryKey: [...LOG_KEY, "cycle"],
    queryFn: async () => ({ on: await isCycleOn(localDb), periods: await listPeriods(localDb) }),
    networkMode: "always", // reads IndexedDB, never the network
  }).data;
}

const NONE: ReadonlySet<string> = new Set();

/** The days to mark on the calendar; none while the cycle is hidden. */
export function usePeriodDays(): ReadonlySet<string> {
  const cycle = useCycle();
  return cycle?.on ? periodDays(cycle.periods, localDate(new Date())) : NONE;
}
