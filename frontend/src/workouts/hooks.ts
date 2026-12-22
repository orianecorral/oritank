import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { CatalogExercise } from "../catalog/types";
import { useCatalog } from "../catalog/useCatalog";
import { localDb } from "../db/local";
import { requestSync } from "../sync/sync";
import { referenceMaxes } from "../programs/repo";
import type { Prescription, ReferenceMax } from "../programs/types";
import { type ExerciseMemory, exerciseMemory } from "../notes/repo";
import { clipsBySet } from "../videos/repo";
import type { LiftVideo } from "../videos/types";
import { isRunning } from "./elapsed";
import { type LoadedWorkout, latestWeighIn, lastTimeSets, listWorkouts, loadWorkout, weighInFor } from "./repo";
import type { Workout, WorkoutSet } from "./types";

/** Every logging query lives under this key, so one invalidation refreshes them all. */
export const LOG_KEY = ["log"] as const;

export type WorkoutSummary = { workout: Workout; exerciseIds: string[]; doneSets: number };

/** Past and current Workouts, newest first, read from the phone. */
export function useWorkoutList() {
  return useQuery({
    queryKey: [...LOG_KEY, "workouts"],
    queryFn: async (): Promise<WorkoutSummary[]> => {
      const workouts = await listWorkouts(localDb);
      return Promise.all(
        workouts.map(async (workout) => {
          const loaded = await loadWorkout(localDb, workout.id);
          const blocks = loaded?.blocks ?? [];
          return {
            workout,
            exerciseIds: blocks.map((b) => b.block.exercise_id),
            doneSets: blocks.flatMap((b) => b.sets).filter((s) => s.done_at !== null).length,
          };
        }),
      );
    },
    networkMode: "always", // reads IndexedDB, never the network
  });
}

/** The training Workout being done now, the latest if several are open; null when none is. */
export function useRunningWorkout() {
  return useQuery({
    queryKey: [...LOG_KEY, "running"],
    queryFn: async (): Promise<Workout | null> =>
      (await listWorkouts(localDb)).find((w) => isRunning(w, Date.now())) ?? null,
    networkMode: "always",
  });
}

export type WorkoutView = LoadedWorkout & {
  /** Being done now, so its clock shows. */
  running: boolean;
  /** Per Exercise id: the last time's sets, in order, pairs folded to their weaker side. */
  lastTime: Map<string, WorkoutSet[]>;
  /** Per Exercise id: its Cues and what was last written about it. */
  memory: Map<string, ExerciseMemory>;
  /** The Prescriptions the blocks were started from (#33), by id, for target vs actual. */
  prescriptions: Map<string, Prescription>;
  maxes: Map<string, ReferenceMax>;
  /** Live Lift Videos (#40) by set id. */
  clips: Map<string, LiftVideo[]>;
};

/** One Workout with its blocks, sets and "last time" hints; null once it is deleted. */
export function useWorkout(workoutId: string) {
  return useQuery({
    queryKey: [...LOG_KEY, "workout", workoutId],
    queryFn: async (): Promise<WorkoutView | null> => {
      const loaded = await loadWorkout(localDb, workoutId);
      if (!loaded) return null;
      const exerciseIds = [...new Set(loaded.blocks.map((b) => b.block.exercise_id))];
      const hints = await Promise.all(exerciseIds.map((id) => lastTimeSets(localDb, id, workoutId)));
      const memories = await Promise.all(exerciseIds.map((id) => exerciseMemory(localDb, id, workoutId)));
      const rxIds = loaded.blocks.flatMap((b) => (b.block.prescription_id ? [b.block.prescription_id] : []));
      const rxs = (await localDb.prescriptions.bulkGet(rxIds)).filter((p) => p !== undefined);
      return {
        ...loaded,
        running: isRunning(loaded.workout, Date.now()),
        lastTime: new Map(exerciseIds.map((id, i) => [id, hints[i] ?? []])),
        memory: new Map(exerciseIds.map((id, i) => [id, memories[i]!])),
        prescriptions: new Map(rxs.map((p) => [p.id, p])),
        maxes: rxIds.length > 0 ? await referenceMaxes(localDb) : new Map(),
        clips: await clipsBySet(localDb, loaded.blocks.flatMap((b) => b.sets.map((s) => s.id))),
      };
    },
    networkMode: "always",
  });
}

/** The latest Weigh-in, or the one that counts for an earlier `day`. */
export function useLatestWeighIn(day?: string) {
  return useQuery({
    queryKey: [...LOG_KEY, "weigh-in", day ?? null],
    queryFn: () => (day === undefined ? latestWeighIn(localDb) : weighInFor(localDb, day)),
    networkMode: "always",
  });
}

/**
 * Run a write against the phone's database, refresh every logging query (the sync count
 * included), then ask for a sync without waiting for it: logging never waits on the network.
 */
export function useLogWrite() {
  const queryClient = useQueryClient();
  return useCallback(
    async <T,>(write: () => Promise<T>): Promise<T> => {
      const result = await write();
      requestSync();
      await queryClient.invalidateQueries({ queryKey: LOG_KEY });
      return result;
    },
    [queryClient],
  );
}

/** Cached catalog rows by id, for names and load kinds. */
/** Exercises by id. A merged-away id (#27) maps to the Exercise it was merged into. */
export function useExerciseLookup(): Map<string, CatalogExercise> {
  const catalog = useCatalog();
  const exercises = catalog.data?.exercises;
  return useMemo(() => {
    const byId = new Map<string, CatalogExercise>();
    for (const e of exercises ?? []) for (const from of e.merged_ids ?? []) byId.set(from, e);
    for (const e of exercises ?? []) byId.set(e.id, e);
    return byId;
  }, [exercises]);
}
