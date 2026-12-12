import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { localDb } from "../db/local";
import { LOG_KEY } from "../workouts/hooks";
import { useVideoQueue } from "./hooks";
import { uploadNow } from "./queue";

/**
 * Under the header while Lift Videos wait on the phone: "uploading n/m", or how many wait for
 * Wi-Fi with the **Upload now** override. Renders nothing when the queue is empty.
 */
export function VideoQueueBar() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const queue = useVideoQueue();
  if (!queue || queue.queued === 0) return null;
  const { progress } = queue;
  return (
    <div role="status" aria-label={t("videos.queue.label")} className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2 text-sm">
      <span>
        {progress
          ? t("videos.queue.uploading", {
              index: progress.index,
              total: progress.total,
              percent: Math.round(progress.fraction * 100),
            })
          : queue.failing > 0
            ? t("videos.queue.retrying", { count: queue.queued })
            : t("videos.queue.waiting", { count: queue.queued })}
      </span>
      {!progress && !queue.override && (
        <button
          type="button"
          className="shrink-0 font-semibold text-accent"
          onClick={() => void uploadNow(localDb).then(() => queryClient.invalidateQueries({ queryKey: LOG_KEY }))}
        >
          {t("videos.queue.uploadNow")}
        </button>
      )}
    </div>
  );
}
