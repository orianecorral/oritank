import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { NoteEntry, SetNote } from "./repo";
import { NOTE_TAGS } from "./tags";
import { longDay, tagName } from "./text";

export function NoteTags({ tags }: { tags: readonly string[] }) {
  const { t } = useTranslation();
  if (tags.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <span
          key={tag}
          className={`border px-1.5 text-xs font-semibold ${tag === "pain" ? "border-danger text-danger" : "border-border text-muted"}`}
        >
          {tagName(tag, t)}
        </span>
      ))}
    </span>
  );
}

/** The quick tags as buttons, to tag a note or to filter by one. */
export function TagToggles({ pressed, onToggle }: { pressed: (tag: string) => boolean; onToggle: (tag: string) => void }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("notes.tags")} className="flex flex-wrap gap-1.5">
      {NOTE_TAGS.map((tag) => (
        <button
          key={tag}
          type="button"
          aria-pressed={pressed(tag)}
          onClick={() => onToggle(tag)}
          className={`min-h-10 border px-3 text-sm font-medium ${
            pressed(tag) ? "border-hot bg-hot-fill text-accent-text" : "border-border text-muted"
          }`}
        >
          {tagName(tag, t)}
        </button>
      ))}
    </div>
  );
}

/** "S2 G  trop vite". */
export function SetNoteLine({ note }: { note: SetNote }) {
  const { t } = useTranslation();
  const side = note.side ? ` ${t(`workout.side.${note.side}`)}` : "";
  return (
    <p className="text-sm whitespace-pre-line">
      <span className="mr-1.5 font-bold">{t("notes.setShort", { n: note.number, side })}</span>
      {note.text}
    </p>
  );
}

type ListProps = {
  entries: readonly NoteEntry[];
  label: string;
  /** Titles each entry with its Exercise, when the list mixes several. */
  nameOf?: (exerciseId: string) => string;
};

/** Notes on Exercises, day by day; each opens its Workout. */
export function NoteList({ entries, label, nameOf }: ListProps) {
  const { t, i18n } = useTranslation();
  return (
    <ul aria-label={label} className="flex flex-col divide-y divide-border border-y border-border">
      {entries.map((entry) => (
        <li key={entry.id}>
          <Link to={`/workout/${entry.workout.id}`} className="flex flex-col gap-1 py-3">
            {nameOf && <span className="font-semibold first-letter:uppercase">{nameOf(entry.exerciseId)}</span>}
            <span className="text-xs text-muted first-letter:uppercase">
              {longDay(entry.day, i18n.language)}
              {entry.clips > 0 && ` · ${t("notes.videos", { count: entry.clips })}`}
            </span>
            {entry.text && <span className="text-sm whitespace-pre-line">{entry.text}</span>}
            <NoteTags tags={entry.tags} />
            {entry.sets.map((s) => (
              <SetNoteLine key={s.id} note={s} />
            ))}
            {entry.coach && <span className="text-xs text-muted">{t("notes.coachAsked", { text: entry.coach })}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
