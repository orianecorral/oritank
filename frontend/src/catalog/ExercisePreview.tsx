import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { schemaFor } from "./media";
import { SchemaMediaItem } from "./SchemaMediaItem";
import { catalogWord, inLanguage, videoSearchUrl } from "./texts";
import { useCatalog } from "./useCatalog";

/** A link that looks an Exercise name up on YouTube, in a new tab. */
export function VideoSearchLink({ name }: { name: string }) {
  const { t } = useTranslation();
  return (
    <a
      href={videoSearchUrl(name)}
      target="_blank"
      rel="noreferrer noopener"
      aria-label={t("matchReview.videosOf", { name })}
      className="inline-block self-start py-1 text-sm text-accent underline"
    >
      {t("matchReview.videos")}
    </a>
  );
}

/**
 * What an Exercise is, without leaving the review screen: its Schema when it has one, the
 * equipment and main muscle, the steps, and a video search (few Exercises have a Schema).
 */
export function ExercisePreview({ exerciseId, name }: { exerciseId: string; name: string }) {
  const { t, i18n } = useTranslation();
  const catalog = useCatalog();
  const exercises = catalog.data?.exercises;
  const byId = useMemo(() => new Map((exercises ?? []).map((e) => [e.id, e])), [exercises]);
  const exercise = byId.get(exerciseId);
  const language = i18n.resolvedLanguage ?? i18n.language;
  const steps = inLanguage(exercise?.steps, language);
  const facts = [exercise?.equipment, exercise?.muscles.target]
    .flatMap((word) => (word ? [catalogWord(word, language)] : []))
    .join(" · ");
  const media = exercise ? schemaFor(exercise, byId).media.slice(0, 1) : [];

  return (
    <div
      role="region"
      aria-label={t("matchReview.previewOf", { name })}
      className="flex flex-col gap-2 border-l-2 border-accent pl-3 text-sm"
    >
      {media.map((item) => (
        <SchemaMediaItem key={item.url} item={item} name={name} />
      ))}
      {facts && <p className="text-muted first-letter:uppercase">{facts}</p>}
      {steps.length > 0 ? (
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          {steps.map((step, index) => (
            <li key={index}>{step}</li>
          ))}
        </ol>
      ) : (
        <p className="text-muted">{t("matchReview.noSteps")}</p>
      )}
      <VideoSearchLink name={name} />
    </div>
  );
}
