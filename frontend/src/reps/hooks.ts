import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { localDb } from "../db/local";
import { LOG_KEY } from "../workouts/hooks";
import { isRunning } from "../workouts/elapsed";
import { listWorkouts, loadWorkout } from "../workouts/repo";
import { localDate } from "../workouts/logic";
import * as repo from "./repo";
import type { RepImage } from "./types";

/** A set's reps and images, and earlier sets of the same Exercise to compare with. */
export function useSetReps(setId: string) {
  return useQuery({
    queryKey: [...LOG_KEY, "reps", setId],
    queryFn: async () => {
      await repo.tidyImages(localDb);
      const review = await repo.reviewOf(localDb, setId);
      return {
        review,
        images: review ? await repo.imagesOf(localDb, review.id) : [],
        earlier: await repo.earlierReviews(localDb, setId, (at) => localDate(new Date(at))),
      };
    },
    networkMode: "always", // reads IndexedDB, never the network
  });
}

/** The images of another review, once one is chosen. */
export function useReviewImages(reviewId: string | null) {
  return useQuery({
    queryKey: [...LOG_KEY, "rep-images", reviewId],
    queryFn: () => repo.imagesOf(localDb, reviewId!),
    enabled: reviewId !== null,
    networkMode: "always",
  });
}

/** The latest Workouts with their sets, to pick one to analyse. */
export function useRecentWorkouts(count: number) {
  return useQuery({
    queryKey: [...LOG_KEY, "recent-sets", count],
    queryFn: async () => {
      const recent = (await listWorkouts(localDb)).filter((w) => !isRunning(w, Date.now())).slice(0, count);
      return (await Promise.all(recent.map((w) => loadWorkout(localDb, w.id)))).filter((w) => w !== null);
    },
    networkMode: "always",
  });
}

/** Which of these sets have been analysed. */
export function useReviewedSets(setIds: readonly string[]) {
  return useQuery({
    queryKey: [...LOG_KEY, "reviewed", ...setIds],
    queryFn: () => repo.reviewsOf(localDb, setIds),
    networkMode: "always",
  });
}

/** Addresses for stored images, given back when they change or the page closes. */
export function useImageUrls(images: readonly RepImage[]): Map<string, { image: string; feet: string | null }> {
  const urls = useMemo(
    () => new Map(images.map((i) => [`${i.rep}/${i.step}`, { image: URL.createObjectURL(i.image), feet: i.feet && URL.createObjectURL(i.feet) }])),
    [images],
  );
  useEffect(
    () => () => {
      for (const { image, feet } of urls.values()) {
        URL.revokeObjectURL(image);
        if (feet) URL.revokeObjectURL(feet);
      }
    },
    [urls],
  );
  return urls;
}
