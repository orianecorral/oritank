import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";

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
    onSuccess: (saved) => queryClient.setQueryData(SETTINGS_KEY, saved),
  });
}
