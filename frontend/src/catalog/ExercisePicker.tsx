import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { buildIndex, searchCatalog } from "./search";
import type { CatalogExercise } from "./types";
import { useCatalog } from "./useCatalog";

const SHOWN = 8;

/** Search the cached catalog and pick one Exercise ("Variation of…", "Merge into…"). */
export function ExercisePicker({
  label,
  exclude = [],
  onPick,
}: {
  label: string;
  exclude?: string[];
  onPick: (exercise: CatalogExercise) => void;
}) {
  const { t } = useTranslation();
  const catalog = useCatalog();
  const [query, setQuery] = useState("");
  const listId = useId();
  const exercises = catalog.data?.exercises;
  const index = useMemo(() => buildIndex(exercises ?? []), [exercises]);
  const hits = useMemo(() => {
    if (!query.trim()) return [];
    return searchCatalog(index, query, null)
      .filter((hit) => !exclude.includes(hit.exercise.id))
      .slice(0, SHOWN);
  }, [index, query, exclude]);

  return (
    <div className="flex flex-col gap-2">
      <input
        type="search"
        className="field"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("exercises.search")}
        aria-label={label}
        aria-controls={listId}
        autoComplete="off"
      />
      <ul id={listId} aria-label={label} className="flex flex-col divide-y divide-border">
        {hits.map(({ exercise, alias }) => (
          <li key={exercise.id}>
            <button
              type="button"
              className="flex w-full flex-col items-start py-2 text-left"
              onClick={() => {
                setQuery("");
                onPick(exercise);
              }}
            >
              <span className="font-medium first-letter:uppercase">{exercise.name}</span>
              {alias && <span className="text-sm text-muted">{alias}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
