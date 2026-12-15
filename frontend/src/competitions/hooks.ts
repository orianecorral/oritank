import { useQuery } from "@tanstack/react-query";
import { localDb } from "../db/local";
import type { AttemptPlan } from "../programs/types";
import { LOG_KEY } from "../workouts/hooks";
import { previousCompetitionBests } from "../workouts/repo";
import type { Workout } from "../workouts/types";

export type CompetitionExtras = {
  /** The linked Program's Attempt Plan rows (C4); shown, never applied. */
  plans: AttemptPlan[];
  /** The best Good Lift per Exercise of every earlier Competition, for new Competition PRs. */
  before: Map<string, number>;
};

/** What a Competition shows beside its Attempts. Under the logging key, so writes refresh it. */
export function useCompetitionExtras(workout: Workout | undefined) {
  return useQuery({
    queryKey: [...LOG_KEY, "competition", workout?.id, workout?.program_id],
    enabled: workout !== undefined && workout.ruleset !== null,
    queryFn: async (): Promise<CompetitionExtras> => {
      const programId = workout!.program_id;
      const plans = programId ? await localDb.attemptPlans.where("program_id").equals(programId).toArray() : [];
      return { plans, before: await previousCompetitionBests(localDb, workout!.id) };
    },
    networkMode: "always", // reads IndexedDB, never the network
  });
}
