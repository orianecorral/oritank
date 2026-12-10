import { useQuery } from "@tanstack/react-query";
import { Unauthenticated, api } from "../api/client";

export type Me = { account_id: string; email: string; athlete_id: string };

export const ME_KEY = ["me"] as const;

/** The signed-in Account, or null when signed out. */
export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await api.get<Me>("/auth/me");
      } catch (error) {
        if (error instanceof Unauthenticated) return null;
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });
}
