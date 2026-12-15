import { type ReactNode, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { ExerciseProgress } from "../progress/ExerciseProgress";
import { RulesetCriteria } from "../competitions/RulesetCriteria";
import { rulesetsJudging } from "../competitions/rulesets";
import { schemaFor } from "./media";
import { SchemaMediaItem } from "./SchemaMediaItem";
import type { CatalogExercise } from "./types";
import { useCatalog, useCatalogSync } from "./useCatalog";

type Texts = { en?: string[]; fr?: string[] } | undefined;

/** The lines in the interface language, else in the other one. */
function inLanguage(texts: Texts, language: string): string[] {
  const own = language === "en" ? texts?.en : texts?.fr;
  const other = language === "en" ? texts?.fr : texts?.en;
  return own && own.length > 0 ? own : (other ?? []);
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The Exercise Sheet: Schema with credits, muscles, steps, mistakes and the Ruleset slot. */
export function ExerciseSheet() {
  const { t } = useTranslation();
  const { id } = useParams();
  const catalog = useCatalog();
  const sync = useCatalogSync();
  const exercises = catalog.data?.exercises;
  const byId = useMemo(() => new Map((exercises ?? []).map((e) => [e.id, e])), [exercises]);
  const exercise = id ? byId.get(id) : undefined;

  const back = (
    <Link to="/exercises" className="text-sm text-muted underline">
      {t("sheet.back")}
    </Link>
  );

  if (!exercise) {
    const waiting = catalog.isPending || (byId.size === 0 && sync.isPending);
    const unavailable = byId.size === 0 && (sync.data === "offline" || sync.data === "failed");
    return (
      <section className="flex flex-col gap-3 pt-2">
        {back}
        <p className="text-muted">
          {waiting ? t("common.loading") : unavailable ? t("exercises.unavailable") : t("sheet.notFound")}
        </p>
      </section>
    );
  }
  return (
    <article className="flex flex-col gap-5 pt-2">
      {back}
      <h1 className="text-2xl font-bold first-letter:uppercase">{exercise.name}</h1>
      <SheetBody exercise={exercise} byId={byId} />
    </article>
  );
}

function SheetBody({
  exercise,
  byId,
}: {
  exercise: CatalogExercise;
  byId: ReadonlyMap<string, CatalogExercise>;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const schema = schemaFor(exercise, byId);
  const steps = inLanguage(exercise.steps, language);
  const mistakes = inLanguage(exercise.mistakes, language);
  const primary = exercise.muscles.target;
  const secondary = exercise.muscles.secondary ?? [];

  return (
    <>
      {schema.media.length > 0 && (
        <Section title={t("sheet.schema")}>
          {schema.from && <p className="text-sm text-muted">{t("sheet.schemaFrom", { name: schema.from.name })}</p>}
          {schema.media.map((item) => (
            <SchemaMediaItem key={item.url} item={item} name={exercise.name} />
          ))}
        </Section>
      )}
      {(primary || secondary.length > 0) && (
        <Section title={t("sheet.muscles")}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            {primary && (
              <>
                <dt className="text-muted">{t("sheet.primary")}</dt>
                <dd>{primary}</dd>
              </>
            )}
            {secondary.length > 0 && (
              <>
                <dt className="text-muted">{t("sheet.secondary")}</dt>
                <dd>{secondary.join(", ")}</dd>
              </>
            )}
          </dl>
        </Section>
      )}
      {steps.length > 0 && (
        <Section title={t("sheet.steps")}>
          <ol className="flex list-decimal flex-col gap-1 pl-5">
            {steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </Section>
      )}
      {mistakes.length > 0 && (
        <Section title={t("sheet.mistakes")}>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {mistakes.map((mistake, index) => (
              <li key={index}>{mistake}</li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={t("progress.sheet.title")}>
        <ExerciseProgress exercise={exercise} />
      </Section>
      {(exercise.is_competition_lift || rulesetsJudging(exercise.id).length > 0) && (
        <Section title={t("sheet.ruleset")}>
          <RulesetCriteria exerciseId={exercise.id} />
        </Section>
      )}
    </>
  );
}
