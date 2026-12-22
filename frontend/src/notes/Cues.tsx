import { useState } from "react";
import { useTranslation } from "react-i18next";
import { localDb } from "../db/local";
import { useLogWrite } from "../workouts/hooks";
import type { ExerciseNote } from "../workouts/types";
import { updateCue } from "./repo";
import { MAX_NOTE } from "./tags";

type Props = {
  cues: readonly ExerciseNote[];
  /** Given with `onClose`, shows the form for a new Cue. */
  onAdd?: (text: string) => Promise<unknown>;
  onClose?: () => void;
};

/** An Exercise's Cues, shown each time it is done. Tapping one edits it; emptied, it goes. */
export function Cues({ cues, onAdd, onClose }: Props) {
  const { t } = useTranslation();
  const write = useLogWrite();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <>
      {cues.length > 0 && (
        <ul aria-label={t("notes.cues")} className="flex flex-col gap-1">
          {cues.map((cue) => (
            <li key={cue.id}>
              {editing === cue.id ? (
                <CueForm
                  initial={cue.text}
                  hint={t("notes.cueEmpty")}
                  onSubmit={(text) => write(() => updateCue(localDb, cue.id, text, new Date()))}
                  onClose={() => setEditing(null)}
                />
              ) : (
                <button
                  type="button"
                  className="panel flex min-h-10 w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm font-semibold"
                  aria-label={t("notes.editCue", { text: cue.text })}
                  onClick={() => setEditing(cue.id)}
                >
                  <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rotate-45 bg-hot-fill" />
                  <span className="whitespace-pre-line">{cue.text}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {onAdd && onClose && <CueForm initial="" hint={t("notes.cueHint")} onSubmit={onAdd} onClose={onClose} />}
    </>
  );
}

type FormProps = { initial: string; hint: string; onSubmit: (text: string) => Promise<unknown>; onClose: () => void };

function CueForm({ initial, hint, onSubmit, onClose }: FormProps) {
  const { t } = useTranslation();
  const [text, setText] = useState(initial);
  return (
    <form
      className="unfold flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit(text).then(onClose);
      }}
    >
      <div className="flex gap-2">
        <input
          className="field min-w-0 flex-1"
          autoFocus
          autoComplete="off"
          maxLength={MAX_NOTE}
          value={text}
          aria-label={t("notes.cueLabel")}
          placeholder={t("notes.cuePlaceholder")}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="btn-secondary">
          {t("notes.cueSave")}
        </button>
      </div>
      <p className="text-xs text-muted">{hint}</p>
    </form>
  );
}
