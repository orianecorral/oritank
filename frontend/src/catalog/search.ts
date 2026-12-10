import { normalise } from "./normalise";
import type { CatalogExercise } from "./types";

type Indexed = { exercise: CatalogExercise; name: string; aliases: { raw: string; key: string }[] };

export type SearchHit = {
  exercise: CatalogExercise;
  /** The Alias that matched, when the name itself did not match as well. */
  alias: string | null;
};

/** Normalise names and Aliases once per catalog version, not per keystroke. */
export function buildIndex(exercises: CatalogExercise[]): Indexed[] {
  return exercises.map((exercise) => ({
    exercise,
    name: normalise(exercise.name),
    aliases: exercise.aliases.map((raw) => ({ raw, key: normalise(raw) })),
  }));
}

/** Lower is better: exact, starts with, a word starts with, contains, has every word. */
function rank(key: string, query: string, words: string[]): number | null {
  if (key === query) return 0;
  if (key.startsWith(query)) return 1;
  if (` ${key}`.includes(` ${query}`)) return 2;
  if (key.includes(query)) return 3;
  if (words.every((word) => key.includes(word))) return 4;
  return null;
}

function byDefaultOrder(a: CatalogExercise, b: CatalogExercise): number {
  if (a.is_competition_lift !== b.is_competition_lift) return a.is_competition_lift ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

export function searchCatalog(index: Indexed[], query: string, tag: string | null): SearchHit[] {
  const q = normalise(query);
  const words = q.split(" ");
  const scored: { hit: SearchHit; score: number }[] = [];
  for (const entry of index) {
    if (tag && !entry.exercise.tags.includes(tag)) continue;
    if (!q) {
      scored.push({ hit: { exercise: entry.exercise, alias: null }, score: 0 });
      continue;
    }
    let score = rank(entry.name, q, words);
    let alias: string | null = null;
    for (const candidate of entry.aliases) {
      const r = rank(candidate.key, q, words);
      if (r !== null && (score === null || r < score)) {
        score = r;
        alias = candidate.raw;
      }
    }
    if (score !== null) scored.push({ hit: { exercise: entry.exercise, alias }, score });
  }
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.hit.exercise.name.length - b.hit.exercise.name.length ||
      byDefaultOrder(a.hit.exercise, b.hit.exercise),
  );
  if (!q) scored.sort((a, b) => byDefaultOrder(a.hit.exercise, b.hit.exercise));
  return scored.map((s) => s.hit);
}
