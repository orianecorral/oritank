import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { api } from "../api/client";
import { localDb } from "../db/local";
import { LOG_KEY } from "../workouts/hooks";
import { type Progress, onQueueChange, queueCounts, runQueue, uploadNowTapped, uploadProgress } from "./queue";
import { clipSource } from "./repo";
import type { SignedRequest } from "./queue";

/** Under LOG_KEY, so attaching or deleting refreshes the count. */
export const QUEUE_KEY = [...LOG_KEY, "video-queue"] as const;

export type QueueView = { queued: number; failing: number; progress: Progress | null; override: boolean };

/** The upload queue for the header: how many wait, and "uploading n/m". */
export function useVideoQueue(): QueueView | undefined {
  const counts = useQuery({ queryKey: QUEUE_KEY, queryFn: () => queueCounts(localDb), networkMode: "always" });
  const progress = useSyncExternalStore(onQueueChange, () => uploadProgress(localDb));
  const override = useSyncExternalStore(onQueueChange, () => uploadNowTapped(localDb));
  return counts.data && { ...counts.data, progress, override };
}

/**
 * Runs the upload queue on app open, on reconnect, when the connection changes (Wi-Fi back),
 * and every minute for retries; refreshes the screens after each run. Renders nothing.
 */
export function VideoQueueRunner() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const refresh = () => void queryClient.invalidateQueries({ queryKey: LOG_KEY });
    const run = () => void runQueue(localDb).then(refresh);
    const connection = (navigator as Navigator & { connection?: EventTarget }).connection;
    window.addEventListener("online", run);
    connection?.addEventListener?.("change", run);
    const timer = window.setInterval(run, 60_000);
    run();
    return () => {
      window.removeEventListener("online", run);
      connection?.removeEventListener?.("change", run);
      window.clearInterval(timer);
    };
  }, [queryClient]);
  return null;
}

/** Start an upload run without waiting for it: what the attach sheet calls after saving. */
export function requestUpload(): void {
  void runQueue(localDb);
}

export type ViewLink = SignedRequest & { content_type: string; trim_start_s: number; trim_end_s: number };

/** A clip with its file, and the original while it still waits on the phone. */
export function useClipSource(clipId: string) {
  return useQuery({
    queryKey: [...LOG_KEY, "clip", clipId],
    queryFn: () => clipSource(localDb, clipId),
    networkMode: "always",
  });
}

/**
 * The short-lived signed link to play an uploaded clip (decision V4: 10 minutes). Kept until it
 * expires; the player refetches it when the store refuses an expired one.
 */
export function useViewLink(clipId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["video-view", clipId],
    queryFn: () => api.get<ViewLink>(`/lift-videos/${encodeURIComponent(clipId)}/view`),
    enabled,
    staleTime: (query) => {
      const expires = query.state.data ? Date.parse(query.state.data.expires_at) : 0;
      return Math.max(0, expires - Date.now() - 30_000);
    },
    gcTime: 0,
    retry: false,
  });
}
