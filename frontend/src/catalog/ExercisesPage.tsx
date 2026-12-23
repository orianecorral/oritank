import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { buildIndex, searchCatalog } from "./search";
import { PageTitle } from "../shell/PageTitle";
import { useCatalog, useCatalogSync } from "./useCatalog";

/** The order chips appear in; a Tag only shows when some Exercise carries it. */
const TAG_ORDER = ["Upper", "Lower", "Back", "Core", "Pull ups", "MU", "Cardio"];
const MAX_SHOWN = 100;

export function ExercisesPage() {
  const { t } = useTranslation();
  const catalog = useCatalog();
  const sync = useCatalogSync();
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const deferredQuery = useDeferredValue(query);

  const exercises = catalog.data?.exercises;
  const index = useMemo(() => buildIndex(exercises ?? []), [exercises]);
  const tags = useMemo(() => {
    const present = new Set((exercises ?? []).flatMap((e) => e.tags));
    return TAG_ORDER.filter((name) => present.has(name));
  }, [exercises]);
  const hits = useMemo(() => searchCatalog(index, deferredQuery, tag), [index, deferredQuery, tag]);

  const empty = !exercises || exercises.length === 0;
  const attribution = catalog.data?.meta?.attribution;

  return (
    <section className="flex flex-col gap-3 pt-2">
      <Link to="/program" className="text-sm text-muted">
        {t("program.back")}
      </Link>
      <PageTitle>{t("nav.exercises")}</PageTitle>
      <Link to="/exercises/new" className="btn-secondary">
        {t("exercises.new")}
      </Link>
      <input
        type="search"
        className="field"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("exercises.search")}
        aria-label={t("exercises.search")}
        autoComplete="off"
        enterKeyHint="search"
      />
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {tags.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={tag === name}
              onClick={() => setTag(tag === name ? null : name)}
              className={`min-h-9 border px-3 text-sm font-medium ${
                tag === name ? "border-hot bg-hot-fill text-accent-text" : "border-border text-muted"
              }`}
            >
              {t(`tags.${name}`, { defaultValue: name })}
            </button>
          ))}
        </div>
      )}

      {empty ? (
        <p className="text-muted">
          {sync.data === "offline" || sync.data === "failed" ? t("exercises.unavailable") : t("common.loading")}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted">{t("exercises.count", { count: hits.length })}</p>
          {hits.length === 0 ? (
            <p className="text-muted">{t("exercises.none")}</p>
          ) : (
            <ul aria-label={t("exercises.results")} className="flex flex-col divide-y divide-border">
              {hits.slice(0, MAX_SHOWN).map(({ exercise, alias }) => (
                <li key={exercise.id} className="flex items-start gap-2">
                  <Link to={`/exercises/${encodeURIComponent(exercise.id)}`} className="flex flex-1 flex-col gap-0.5 py-3">
                    <span className="font-semibold first-letter:uppercase">{exercise.name}</span>
                    {alias && <span className="text-sm text-muted">{alias}</span>}
                    <span className="text-xs text-muted">
                      {[t(`loadKind.${exercise.load_kind}`), ...exercise.tags.map((name) => t(`tags.${name}`, { defaultValue: name }))].join(" · ")}
                    </span>
                  </Link>
                  <Link
                    to={`/exercises/${encodeURIComponent(exercise.id)}/edit`}
                    className="py-3 text-sm text-accent underline"
                    aria-label={t("exercises.editNamed", { name: exercise.name })}
                  >
                    {t("exercises.edit")}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {hits.length > MAX_SHOWN && <p className="text-sm text-muted">{t("exercises.refine")}</p>}
        </>
      )}

      {attribution && (
        <p className="pt-4 text-xs text-muted">
          {t("exercises.attribution")}{" "}
          {attribution.repository.startsWith("https://") ? (
            <a href={attribution.repository} className="underline" target="_blank" rel="noreferrer">
              {attribution.dataset}
            </a>
          ) : (
            <span>{attribution.dataset}</span>
          )}{" "}
          ({attribution.licence})
        </p>
      )}
    </section>
  );
}
