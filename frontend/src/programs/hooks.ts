import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { CatalogExercise } from "../catalog/types";
import { localDb } from "../db/local";
import { LOG_KEY, useExerciseLookup, useLatestWeighIn, useLogWrite } from "../workouts/hooks";
import { localDate } from "../workouts/logic";
import { latestWeighIn } from "../workouts/repo";
import {
  type SessionLog,
  type SessionStatus,
  type TargetLoad,
  isModified,
  sessionStatuses,
  suggestReferenceMax,
  targetLoad,
  todaysSession,
} from "./logic";
import {
  type LoadedProgram,
  type PlacedSession,
  activeProgram,
  flatSessions,
  listPrograms,
  loadProgram,
  referenceMaxes,
  sessionLogs,
  setsOf,
} from "./repo";
import type { Prescription, ReferenceMax } from "./types";

/**
 * Program queries live under the logging key: starting a Session writes a Workout, and a
 * logged set changes a Session's status, so one invalidation refreshes both.
 */
const PROGRAM_KEY = [...LOG_KEY, "programs"] as const;

/** Run a Program write (see `repo.ts`) and refresh every Program and logging query. */
export const useProgramWrite = useLogWrite;

export function usePrograms() {
  return useQuery({ queryKey: [...PROGRAM_KEY, "list"], queryFn: () => listPrograms(localDb), networkMode: "always" });
}

export type ProgramData = {
  loaded: LoadedProgram;
  sessions: PlacedSession[];
  logs: Map<string, SessionLog>;
  maxes: Map<string, ReferenceMax>;
  bodyweightKg: number | null;
  /** The local day it was read on. */
  today: string;
};

/** A Program ("active" for the active one) with its Workouts, Reference Maxes and bodyweight. */
export function useProgramData(programId: string | "active") {
  return useQuery({
    queryKey: [...PROGRAM_KEY, "program", programId],
    queryFn: async (): Promise<ProgramData | null> => {
      const id = programId === "active" ? (await activeProgram(localDb))?.id : programId;
      const loaded = id ? await loadProgram(localDb, id) : null;
      if (!loaded) return null;
      const sessions = flatSessions(loaded);
      const [logs, maxes, weighIn] = await Promise.all([
        sessionLogs(
          localDb,
          sessions.map((s) => s.session.id),
        ),
        referenceMaxes(localDb),
        latestWeighIn(localDb),
      ]);
      return { loaded, sessions, logs, maxes, bodyweightKg: weighIn?.bodyweight_kg ?? null, today: localDate(new Date()) };
    },
    networkMode: "always", // reads IndexedDB, never the network
    refetchOnWindowFocus: "always", // the app may come back on another day
  });
}

/** Works out a Prescription's target load from the cached catalog and the Reference Maxes. */
export function useTargets(maxes: ReadonlyMap<string, ReferenceMax> | undefined, bodyweightKg: number | null) {
  const exercises = useExerciseLookup();
  return useCallback(
    (rx: Prescription): TargetLoad | null => {
      const exercise = exercises.get(rx.exercise_id);
      return targetLoad(
        rx,
        exercise?.load_kind ?? "external",
        maxes?.get(rx.exercise_id)?.max_kg ?? null,
        bodyweightKg,
        exercise?.load_step ?? 2.5,
      );
    },
    [exercises, maxes, bodyweightKg],
  );
}

export type ProgramView = ProgramData & {
  /** Every Session's status, by Session id. */
  statusOf: (sessionId: string) => SessionStatus;
  /** Today's Session, or the next one. */
  next: PlacedSession | null;
  targetOf: (rx: Prescription) => TargetLoad | null;
};

/** Statuses, today's Session and targets on top of `useProgramData`. */
export function useProgramView(programId: string | "active"): { isPending: boolean; view: ProgramView | null } {
  const data = useProgramData(programId);
  const targetOf = useTargets(data.data?.maxes, data.data?.bodyweightKg ?? null);
  const view = useMemo(() => {
    if (!data.data) return null;
    const { sessions, logs } = data.data;
    const bySession = new Map(sessions.map((s) => [s.session.id, s.prescriptions]));
    const statuses = sessionStatuses(
      sessions.map((s) => s.session),
      logs,
      (session, log) => isModified(bySession.get(session.id) as Prescription[], log, targetOf),
      data.data.today,
    );
    const statusOf = (sessionId: string) => statuses.get(sessionId) as SessionStatus;
    const todayRow = todaysSession(
      sessions.map((s) => s.session),
      logs,
      data.data.today,
    );
    const next = sessions.find((s) => s.session.id === todayRow?.id) ?? null;
    return { ...data.data, statusOf, next, targetOf };
  }, [data.data, targetOf]);
  return { isPending: data.isPending, view };
}

/** The e1RM suggestion per Exercise (merged ids included); offered, never applied. */
export function useReferenceSuggestions(exerciseIds: readonly string[]) {
  const exercises = useExerciseLookup();
  const key = [...exerciseIds].sort().join(",");
  return useQuery({
    queryKey: [...PROGRAM_KEY, "suggestions", key, exercises.size],
    queryFn: async (): Promise<Map<string, number>> => {
      const out = new Map<string, number>();
      for (const id of exerciseIds) {
        const exercise: CatalogExercise | undefined = exercises.get(id);
        if (!exercise) continue;
        const sets = await setsOf(localDb, [id, ...(exercise.merged_ids ?? [])]);
        const suggestion = suggestReferenceMax(id, exercise.load_kind, exercise.load_step, sets);
        if (suggestion !== null) out.set(id, suggestion);
      }
      return out;
    },
    networkMode: "always",
  });
}

export { useExerciseLookup, useLatestWeighIn };
