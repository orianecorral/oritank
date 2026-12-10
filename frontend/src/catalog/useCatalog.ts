import { useQuery, useQueryClient } from "@tanstack/react-query";
import { localDb } from "../db/local";
import { CATALOG_META_KEY, type CatalogMeta, syncCatalog } from "./sync";
import type { CatalogExercise } from "./types";

type Cached = { exercises: CatalogExercise[]; meta: CatalogMeta | null };

/** The cached catalog, read from the phone. Works with the network off. */
export function useCatalog() {
  return useQuery<Cached>({
    queryKey: ["catalog"],
    queryFn: async () => {
      const [exercises, meta] = await Promise.all([
        localDb.catalogExercises.toArray(),
        localDb.meta.get(CATALOG_META_KEY),
      ]);
      return { exercises, meta: (meta?.value as CatalogMeta | undefined) ?? null };
    },
    staleTime: Infinity,
    networkMode: "always", // reads IndexedDB, never the network
  });
}

/** Revalidate the catalog against the server on app open (and when it becomes stale). */
export function useCatalogSync() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ["catalog-sync"],
    queryFn: async () => {
      const result = await syncCatalog(localDb);
      if (result === "updated") await queryClient.invalidateQueries({ queryKey: ["catalog"] });
      return result;
    },
    staleTime: 5 * 60 * 1000,
    networkMode: "always", // offline is a result ("offline"), not a paused query
  });
}
