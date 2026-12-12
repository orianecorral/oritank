import { useDeferredValue, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { buildIndex, searchCatalog } from "../catalog/search";
import type { CatalogExercise } from "../catalog/types";
import { useCatalog } from "../catalog/useCatalog";

const MAX_SHOWN = 8;

/** Search the cached catalog (offline) and pick an Exercise to add (to a Workout or a Program). */
export function ExercisePicker({ onPick, title }: { onPick: (exercise: CatalogExercise) => void; title?: string }) {
  const { t } = useTranslation();
  const catalog = useCatalog();
  const [query, setQuery] = useState("");
  const headingId = useId();
  const deferred = useDeferredValue(query);
  const exercises = catalog.data?.exercises;
  const index = useMemo(() => buildIndex(exercises ?? []), [exercises]);
  const hits = useMemo(
    () => (deferred.trim() ? searchCatalog(index, deferred, null).slice(0, MAX_SHOWN) : []),
    [index, deferred],
  );

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
      <h2 id={headingId} className="font-semibold">
        {title ?? t("workout.addExercise")}
      </h2>
      <input
        type="search"
        className="field"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("exercises.search")}
        aria-label={t("exercises.search")}
        autoComplete="off"
        enterKeyHint="search"
      />
      {exercises && exercises.length === 0 && <p className="text-sm text-muted">{t("exercises.unavailable")}</p>}
      {deferred.trim() !== "" && hits.length === 0 && <p className="text-sm text-muted">{t("exercises.none")}</p>}
      {hits.length > 0 && (
        <ul aria-label={t("exercises.results")} className="flex flex-col divide-y divide-border">
          {hits.map(({ exercise, alias }) => (
            <li key={exercise.id}>
              <button
                type="button"
                className="flex min-h-12 w-full flex-col items-start justify-center py-2 text-left"
                onClick={() => {
                  onPick(exercise);
                  setQuery("");
                }}
              >
                <span className="font-medium first-letter:uppercase">{exercise.name}</span>
                {alias && <span className="text-xs text-muted">{alias}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
