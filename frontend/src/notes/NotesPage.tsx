import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { normalise } from "../catalog/normalise";
import { localDb } from "../db/local";
import { LOG_KEY, useExerciseLookup } from "../workouts/hooks";
import { NoteList, TagToggles } from "./parts";
import { allNotes } from "./repo";
import { longDay, tagName } from "./text";

const PAGE = 50;

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="lift-name">{title}</h2>
      {children}
    </section>
  );
}

/** Every note the Athlete wrote, searched by word, Exercise or tag, ignoring accents. */
export function NotesPage() {
  const { t, i18n } = useTranslation();
  const exercises = useExerciseLookup();
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const deferred = useDeferredValue(query);
  const notes = useQuery({
    queryKey: [...LOG_KEY, "notes"],
    queryFn: () => allNotes(localDb),
    networkMode: "always", // reads IndexedDB, never the network
  });

  const found = useMemo(() => {
    if (!notes.data) return null;
    const words = normalise(deferred).split(" ").filter(Boolean);
    const matches = (...texts: (string | null | undefined)[]) => {
      const text = normalise(texts.filter(Boolean).join(" "));
      return words.every((w) => text.includes(w));
    };
    const nameOf = (id: string) => exercises.get(id)?.name ?? t("workout.unknownExercise");
    return {
      nameOf,
      cues: tag ? [] : notes.data.cues.filter((c) => matches(c.text, nameOf(c.exercise_id))),
      entries: notes.data.entries.filter(
        (e) =>
          (tag === null || e.tags.includes(tag)) &&
          matches(e.text, nameOf(e.exerciseId), e.coach, ...e.sets.map((s) => s.text), ...e.tags.map((x) => tagName(x, t))),
      ),
      workouts: tag ? [] : notes.data.workouts.filter((w) => matches(w.text, w.workout.competition_name)),
    };
  }, [notes.data, deferred, tag, exercises, t]);

  const longest = found ? Math.max(found.cues.length, found.entries.length, found.workouts.length) : 0;
  return (
    <section className="flex flex-col gap-4 pt-2">
      <Link to="/history" className="text-sm text-muted">
        {t("history.back")}
      </Link>
      <h1 className="title">{t("notes.title")}</h1>
      <input
        type="search"
        className="field"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("notes.search")}
        aria-label={t("notes.search")}
        autoComplete="off"
        enterKeyHint="search"
      />
      <TagToggles pressed={(name) => tag === name} onToggle={(name) => setTag(tag === name ? null : name)} />
      {found && longest === 0 && <p className="text-muted">{t(query || tag ? "notes.noMatch" : "notes.none")}</p>}
      {found && found.cues.length > 0 && (
        <Group title={t("notes.cues")}>
          <ul aria-label={t("notes.cues")} className="flex flex-col divide-y divide-border border-y border-border">
            {found.cues.slice(0, shown).map((cue) => (
              <li key={cue.id}>
                <Link to={`/exercises/${encodeURIComponent(cue.exercise_id)}`} className="flex flex-col gap-1 py-3">
                  <span className="font-semibold first-letter:uppercase">{found.nameOf(cue.exercise_id)}</span>
                  <span className="text-sm whitespace-pre-line">{cue.text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Group>
      )}
      {found && found.entries.length > 0 && (
        <Group title={t("notes.byExercise")}>
          <NoteList entries={found.entries.slice(0, shown)} label={t("notes.byExercise")} nameOf={found.nameOf} />
        </Group>
      )}
      {found && found.workouts.length > 0 && (
        <Group title={t("notes.byWorkout")}>
          <ul aria-label={t("notes.byWorkout")} className="flex flex-col divide-y divide-border border-y border-border">
            {found.workouts.slice(0, shown).map((w) => (
              <li key={w.id}>
                <Link to={`/workout/${w.id}`} className="flex flex-col gap-1 py-3">
                  <span className="text-xs text-muted first-letter:uppercase">{longDay(w.day, i18n.language)}</span>
                  <span className="text-sm whitespace-pre-line">{w.text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Group>
      )}
      {longest > shown && (
        <button type="button" className="btn-secondary" onClick={() => setShown(shown + PAGE)}>
          {t("notes.more")}
        </button>
      )}
    </section>
  );
}
