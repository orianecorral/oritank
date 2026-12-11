import { useEffect } from "react";
import { schemaFor } from "../catalog/media";
import type { CatalogExercise } from "../catalog/types";
import { useOnline } from "../lib/useOnline";

/**
 * The Exercise Schema images of these Exercises: thumbnails (or the image itself), images
 * only, through the same allow-list and credit check the Exercise Sheet uses. Videos are
 * never fetched ahead: they stream online only.
 */
export function schemaImageUrls(
  exerciseIds: Iterable<string>,
  byId: ReadonlyMap<string, CatalogExercise>,
): string[] {
  const urls = new Set<string>();
  for (const id of exerciseIds) {
    const exercise = byId.get(id);
    if (!exercise) continue;
    for (const item of schemaFor(exercise, byId).media) {
      if (item.kind === "image") urls.add(item.url);
      if (item.thumb_url) urls.add(item.thumb_url);
    }
  }
  return [...urls];
}

/** Ask for an image the way the page would, so the service worker's image cache keeps it. */
function requestImage(url: string): void {
  const img = new Image();
  img.src = url;
}

/**
 * While online, warm the image cache (`schemaImageCache`) with the current Program's Exercise
 * Schemas, so they still show at the gym without a connection.
 */
export function useWarmSchemas(
  exerciseIds: readonly string[],
  byId: ReadonlyMap<string, CatalogExercise>,
  load: (url: string) => void = requestImage,
): void {
  const online = useOnline();
  const urls = schemaImageUrls(exerciseIds, byId).join("\n");
  useEffect(() => {
    if (!online || urls === "") return;
    for (const url of urls.split("\n")) load(url);
  }, [online, urls, load]);
}
