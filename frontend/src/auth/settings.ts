import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { syncCatalog } from "../catalog/sync";
import { localDb } from "../db/local";

export type AthleteSettings = { language: string; units: string; timezone: string };

export const SETTINGS_KEY = ["athlete", "settings"] as const;

export function useSettings(enabled = true) {
  return useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => api.get<AthleteSettings>("/athlete/settings"),
    enabled,
  });
}

export function useSaveSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<AthleteSettings>) =>
      api.patch<AthleteSettings>("/athlete/settings", patch),
    onSuccess: (saved, patch) => {
      queryClient.setQueryData(SETTINGS_KEY, saved);
      // Exercise names come from the server in the Athlete's language.
      if (patch.language) {
        void syncCatalog(localDb).then(() => queryClient.invalidateQueries({ queryKey: ["catalog"] }));
      }
    },
  });
}
