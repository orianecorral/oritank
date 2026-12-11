import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { localDb } from "../db/local";
import { syncCatalog } from "./sync";
import type { CatalogExercise, EditableField, LoadKind } from "./types";

/** The fields a write may send. `null` resets an override, or re-attaches an inherited field. */
export type ExerciseChanges = {
  name?: string | null;
  load_kind?: LoadKind | null;
  load_step?: number | null;
  unilateral?: boolean | null;
  tags?: string[] | null;
};

export type NewExercise = ExerciseChanges & { name: string; parent_id?: string | null };

export type MatchCandidate = { exercise_id: string; name: string; score: number };

/** One written name, as `POST /api/exercises/match` returns it. */
export type MatchResult = { name: string; exact: MatchCandidate | null; candidates: MatchCandidate[] };

export const createExercise = (body: NewExercise) => api.post<CatalogExercise>("/exercises", body);

export const updateExercise = (id: string, changes: ExerciseChanges) =>
  api.patch<CatalogExercise>(`/exercises/${encodeURIComponent(id)}`, changes);

export const mergeExercise = (id: string, intoId: string) =>
  api.post<CatalogExercise>(`/exercises/${encodeURIComponent(id)}/merge`, { into_id: intoId });

export const matchNames = async (names: string[]) =>
  (await api.post<{ results: MatchResult[] }>("/exercises/match", { names })).results;

/** Confirm an import spelling. Returns the Exercise id it now names (after merges). */
export const confirmAlias = async (exerciseId: string, alias: string) =>
  (await api.post<{ exercise_id: string }>("/exercises/aliases", { exercise_id: exerciseId, alias }))
    .exercise_id;

/**
 * Run a personal write, then refresh the cached catalog so every screen shows it.
 * The catalog's ETag covers overrides, merges and Aliases, so the sync downloads the change.
 */
export function usePersonalWrite<A, R>(write: (args: A) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: write,
    networkMode: "always",
    onSuccess: async () => {
      await syncCatalog(localDb);
      await queryClient.invalidateQueries({ queryKey: ["catalog"] });
    },
  });
}

/** The fields the Athlete has personalised on this Exercise, which "reset" can clear. */
export function personalised(exercise: CatalogExercise): EditableField[] {
  if (!exercise.custom) return exercise.overridden;
  if (!exercise.parent_id) return [];
  return (["load_kind", "load_step", "tags"] as const).filter((f) => !exercise.inherits.includes(f));
}
