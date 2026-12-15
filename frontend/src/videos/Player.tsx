import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../api/client";
import { useOnline } from "../lib/useOnline";
import { useClipSource, useViewLink } from "./hooks";

/** A local object URL for a Blob, revoked when it changes or the player goes. */
function useObjectUrl(blob: Blob | null): string | null {
  const url = useMemo(() => (blob && typeof URL.createObjectURL === "function" ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return url;
}

/**
 * Plays one clip: the trimmed part of its original. The original is never re-encoded, so the
 * player seeks to the start and stops at the end (decision V2). An uploaded clip plays through a
 * short-lived signed link, refetched when it expires; one still waiting for its upload plays
 * from the copy on the phone.
 */
export function Player({ clipId }: { clipId: string }) {
  const { t } = useTranslation();
  const online = useOnline();
  const source = useClipSource(clipId);
  const local = source.data?.local ?? null;
  const uploaded = Boolean(source.data?.file?.uploaded_at);
  const localUrl = useObjectUrl(uploaded ? null : local);
  const link = useViewLink(clipId, Boolean(source.data) && !localUrl && online);
  const [refetched, setRefetched] = useState<string | null>(null);

  const clip = source.data?.clip;
  if (source.isPending) return <p className="text-sm text-muted">{t("common.loading")}</p>;
  if (!clip) return null;
  const start = clip.trim_start_s;
  const end = clip.trim_end_s;
  const src = localUrl ?? link.data?.url ?? null;

  if (!src) {
    const notYet = link.error instanceof ApiError && link.error.status === 409;
    const message = !online ? t("videos.player.offline") : notYet ? t("videos.player.notUploaded") : link.isError ? t("videos.player.failed") : t("common.loading");
    return <p className="rounded-lg bg-bg p-3 text-sm text-muted">{message}</p>;
  }

  function onError() {
    // A signed link that expired: ask for a new one, once per link.
    if (localUrl || !link.data || refetched === link.data.url) return;
    setRefetched(link.data.url);
    void link.refetch();
  }

  return (
    <video
      key={src}
      className="aspect-video w-full rounded-lg bg-black"
      src={`${src}#t=${start},${end}`}
      controls
      playsInline
      preload="metadata"
      aria-label={t("videos.player.label")}
      onLoadedMetadata={(e) => {
        e.currentTarget.currentTime = start;
      }}
      onPlay={(e) => {
        const el = e.currentTarget;
        if (el.currentTime < start - 0.25 || el.currentTime >= end) el.currentTime = start;
      }}
      onTimeUpdate={(e) => {
        const el = e.currentTarget;
        if (el.currentTime >= end && !el.paused) el.pause();
      }}
      onError={onError}
    />
  );
}
