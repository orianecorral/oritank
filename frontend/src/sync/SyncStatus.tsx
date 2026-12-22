import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { localDb } from "../db/local";
import { LOG_KEY } from "../workouts/hooks";
import { isStale, outboxStatus } from "./outbox";
import { onSynced, syncNow } from "./sync";

const FIRST_RETRY_MS = 5_000;
const LAST_RETRY_MS = 5 * 60_000;

/** Under LOG_KEY, so every logging write refreshes the count too. */
export const SYNC_STATUS_KEY = [...LOG_KEY, "sync-status"] as const;

export function useSyncStatus() {
  return useQuery({
    queryKey: SYNC_STATUS_KEY,
    queryFn: () => outboxStatus(localDb),
    networkMode: "always", // reads IndexedDB
    refetchInterval: 60_000, // the 24 h warning depends on the time, not only on writes
  });
}

/**
 * Runs sync on app open, on reconnect and when the app comes back to the front, and refreshes
 * the logging screens after each run (a pull may have brought rows from another device). A gym's
 * network often looks connected and answers nothing, so no "online" event ever comes: a failed
 * run is tried again by itself, less and less often. Renders nothing.
 */
export function SyncRunner() {
  const queryClient = useQueryClient();
  useEffect(() => {
    let retry: ReturnType<typeof setTimeout> | undefined;
    let wait = FIRST_RETRY_MS;
    const run = () => void syncNow(localDb);
    const stop = onSynced((outcome) => {
      void queryClient.invalidateQueries({ queryKey: LOG_KEY });
      clearTimeout(retry);
      if (outcome === "failed") {
        retry = setTimeout(run, wait);
        wait = Math.min(wait * 2, LAST_RETRY_MS);
      } else wait = FIRST_RETRY_MS;
    });
    const onShow = () => {
      if (document.visibilityState === "visible") run();
    };
    window.addEventListener("online", run);
    document.addEventListener("visibilitychange", onShow);
    run();
    return () => {
      stop();
      clearTimeout(retry);
      window.removeEventListener("online", run);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [queryClient]);
  return null;
}

const CLOUD = "M7 18a4 4 0 01-.6-8A6 6 0 0118 9a4.5 4.5 0 01-.5 9H7z";

/** The header's sync icon: waiting changes, and a warning after 24 h unsynced. Tap to sync. */
export function SyncBadge() {
  const { t } = useTranslation();
  const status = useSyncStatus().data;
  if (!status) return null; // never claim "synced" before the outbox has been read
  const count = status.count;
  const stale = isStale(status, new Date());
  const label = stale ? t("sync.stale", { count }) : count > 0 ? t("sync.waiting", { count }) : t("sync.synced");
  const tone = stale ? "text-danger" : count > 0 ? "text-text" : "text-muted";
  return (
    <button
      type="button"
      className={`flex items-center gap-1 p-2 text-sm font-semibold ${tone}`}
      aria-label={label}
      title={label}
      onClick={() => void syncNow(localDb)}
    >
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={CLOUD} />
        {stale ? <path d="M12 11v3m0 2.5v.01" /> : count === 0 ? <path d="M9.5 13.5l2 2 3.5-4" /> : null}
      </svg>
      {count > 0 && <span aria-hidden="true">{count}</span>}
    </button>
  );
}
