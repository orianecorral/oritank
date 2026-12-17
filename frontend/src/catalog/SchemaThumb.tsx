import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { licenceLabelKey, schemaFor } from "./media";
import { useCatalog } from "./useCatalog";

/**
 * A small Exercise Schema image, credited, that opens the Exercise Sheet. Built for the
 * Workout block (#29's `SchemaSlot`). Renders nothing when the Exercise (or its parent)
 * has no image; videos are only played on the Sheet.
 */
export function SchemaThumb({ exerciseId }: { exerciseId: string }) {
  const { t } = useTranslation();
  const catalog = useCatalog();
  const exercises = catalog.data?.exercises;
  const byId = useMemo(() => new Map((exercises ?? []).map((e) => [e.id, e])), [exercises]);
  const exercise = byId.get(exerciseId);
  if (!exercise) return null;
  const image = schemaFor(exercise, byId).media.find((item) => item.kind === "image");
  if (!image) return null;

  return (
    <Link
      to={`/exercises/${encodeURIComponent(exercise.id)}`}
      aria-label={t("sheet.open", { name: exercise.name })}
      className="flex w-26 flex-col gap-0.5"
    >
      <span className="pinned my-2 ml-2 block h-24 w-24">
        <img
        src={image.thumb_url ?? image.url}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className="h-24 w-24 bg-white object-contain grayscale"
        />
      </span>
      <span className="truncate text-[10px] leading-tight text-muted">
        {t(licenceLabelKey(image.licence))}
        {" · "}
        {image.author}
      </span>
    </Link>
  );
}
