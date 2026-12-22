import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { localDb } from "../db/local";
import { useLogWrite } from "../workouts/hooks";
import { setRows } from "../workouts/logic";
import type { LoadedBlock } from "../workouts/repo";
import { AutoText } from "./AutoText";
import { Cues } from "./Cues";
import { NoteTags, SetNoteLine, TagToggles } from "./parts";
import * as repo from "./repo";
import type { ExerciseMemory } from "./repo";
import { shortDay } from "./text";

/** A line of context, named at its start: the coach's words, last time's note. */
function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="text-sm whitespace-pre-line">
      <span className="mr-1.5 text-xs font-bold tracking-wide text-accent uppercase">{label}</span>
      {children}
    </p>
  );
}

/** Above an Exercise's sets: its Cues, the coach's note, last time's note, and repeated pain. */
export function NoteContext({ coach, memory, open }: { coach: string | null; memory: ExerciseMemory | undefined; open: boolean }) {
  const { t, i18n } = useTranslation();
  if (!open) return coach ? <div className="mt-1 line-clamp-2"><Line label={t("notes.coach")}>{coach}</Line></div> : null;
  const last = memory?.last;
  if (!coach && !last && !memory?.pain && !memory?.cues.length) return null;
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      {memory && <Cues cues={memory.cues} />}
      {coach && <Line label={t("notes.coach")}>{coach}</Line>}
      {last && (
        <div className="flex flex-col gap-1">
          <Line label={t("notes.lastTime", { date: shortDay(last.day, i18n.language) })}>{last.text}</Line>
          <NoteTags tags={last.tags} />
          {last.sets.map((s) => (
            <SetNoteLine key={s.id} note={s} />
          ))}
        </div>
      )}
      {memory?.pain && <p className="text-sm font-semibold text-danger">{t("notes.pain", memory.pain)}</p>}
    </div>
  );
}

type Props = {
  loaded: LoadedBlock;
  /** The Exercise Cues are pinned to: the kept one after a merge. */
  exerciseId: string;
  name: string;
  open: boolean;
  /** False in an EMOM, whose minutes are not offered one by one. */
  perSet?: boolean;
};

/**
 * Under an Exercise's sets: the Athlete's note of the day. Closed, only what is written; open, a
 * button, then a box that saves by itself, a choice between the whole Exercise and one set, and
 * quick tags.
 */
export function MyNote({ loaded, exerciseId, name, open, perSet = true }: Props) {
  const { t } = useTranslation();
  const write = useLogWrite();
  const [editing, setEditing] = useState(false);
  const [pinning, setPinning] = useState(false);
  const [scopeId, setScopeId] = useState<string | null>(null);
  const { block, sets } = loaded;
  const notes = repo.setNotes(sets);
  const empty = !block.note && block.tags.length === 0 && notes.length === 0;

  const written = !empty && (
    <div className="flex flex-col gap-1 border-l-2 border-accent pl-2">
      {block.note && <p className="text-sm whitespace-pre-line">{block.note}</p>}
      <NoteTags tags={block.tags} />
      {notes.map((n) => (
        <SetNoteLine key={n.id} note={n} />
      ))}
    </div>
  );
  if (!open) return written ? <div className="mt-2">{written}</div> : null;

  const rows = perSet ? setRows(sets).filter(({ set }) => set.drop_step === 0) : [];
  const scope = rows.find(({ set }) => set.id === scopeId);
  const short = ({ set, number }: (typeof rows)[number]) => ({ n: number, side: set.side ? ` ${t(`workout.side.${set.side}`)}` : "" });
  const chip = (pressed: boolean) =>
    `min-h-10 min-w-10 border px-3 text-sm font-medium ${pressed ? "border-hot bg-hot-fill text-accent-text" : "border-border text-muted"}`;

  return (
    <div className="mt-3 flex flex-col gap-2">
      {editing ? (
        <div className="unfold flex flex-col gap-2">
          {rows.length > 0 && (
            <div role="group" aria-label={t("notes.about")} className="flex flex-wrap gap-1.5">
              <button type="button" aria-pressed={!scope} className={chip(!scope)} onClick={() => setScopeId(null)}>
                {t("notes.wholeExercise")}
              </button>
              {rows.map((row) => (
                <button key={row.set.id} type="button" aria-pressed={scope === row} className={chip(scope === row)} onClick={() => setScopeId(row.set.id)}>
                  {t("notes.setShort", short(row))}
                </button>
              ))}
            </div>
          )}
          <AutoText
            key={scope?.set.id ?? "block"}
            autoFocus
            value={(scope ? scope.set.note : block.note) ?? ""}
            label={scope ? t("notes.setLabel", { ...short(scope), name }) : t("notes.label", { name })}
            placeholder={t("notes.placeholder")}
            target={scope ? { kind: "set", id: scope.set.id } : { kind: "block", id: block.id }}
          />
          {!scope && (
            <TagToggles
              pressed={(tag) => block.tags.includes(tag)}
              onToggle={(tag) => void write(() => repo.toggleTag(localDb, block.id, tag, new Date()))}
            />
          )}
        </div>
      ) : (
        written
      )}
      {pinning && (
        <Cues
          cues={[]}
          onAdd={(text) => write(() => repo.addCue(localDb, exerciseId, text, new Date()))}
          onClose={() => setPinning(false)}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary min-h-10 text-sm" aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {editing ? t("notes.done") : empty ? t("notes.add") : t("notes.edit")}
        </button>
        {!pinning && (
          <button type="button" className="min-h-10 px-2 text-sm font-semibold text-muted" onClick={() => setPinning(true)}>
            {t("notes.pin")}
          </button>
        )}
      </div>
    </div>
  );
}
