import { useTranslation } from "react-i18next";
import { useOnline } from "../lib/useOnline";
import { LICENCE_LABELS } from "./media";
import type { SchemaMedia } from "./types";

const EXTERNAL = { target: "_blank", rel: "noreferrer noopener" } as const;

/**
 * One Exercise Schema item with its credits. Only items that passed `safeMedia` reach here.
 * Images may come from the service worker's cache offline; videos stream online only.
 */
export function SchemaMediaItem({ item, name }: { item: SchemaMedia; name: string }) {
  const { t } = useTranslation();
  const online = useOnline();
  return (
    <figure className="flex flex-col gap-1">
      {item.kind === "image" ? (
        <img
          src={item.url}
          alt={t("sheet.imageAlt", { name })}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="max-h-80 w-full rounded-lg bg-white object-contain"
        />
      ) : online ? (
        <video
          src={item.url}
          controls
          muted
          playsInline
          preload="none"
          className="max-h-80 w-full rounded-lg bg-black"
        >
          {t("sheet.videoUnsupported")}
        </video>
      ) : (
        <p className="rounded-lg border border-border p-4 text-sm text-muted">{t("sheet.videoOffline")}</p>
      )}
      <figcaption className="text-xs text-muted">
        <a href={item.licence_url} className="underline" {...EXTERNAL}>
          {t(LICENCE_LABELS[item.licence] ?? "")}
        </a>
        {" · "}
        {t("sheet.by", { author: item.author })}
        {" · "}
        <a href={item.source_url} className="underline" {...EXTERNAL}>
          {t("sheet.source")}
        </a>
      </figcaption>
    </figure>
  );
}
