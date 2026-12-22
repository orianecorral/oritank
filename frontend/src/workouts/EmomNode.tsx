import { useTranslation } from "react-i18next";
import type { CatalogExercise } from "../catalog/types";
import { MyNote, NoteContext } from "../notes/BlockNotes";
import type { ExerciseMemory } from "../notes/repo";
import { ConfirmButton } from "./ConfirmButton";
import { type EmomMinute, type MinuteState, type TimelineItem, emomMinutes, isItemDone, nextMinuteState, supersetLetter } from "./groups";
import { MAX_LOAD_KG, parseDecimal, parseReps } from "./logic";
import { NumberField } from "./NumberField";
import type { SetPatch } from "./repo";
import type { WorkoutBlock } from "./types";
import { useEmomClock } from "./useEmomClock";

type Props = {
  item: TimelineItem;
  open: boolean;
  exercises: ReadonlyMap<string, CatalogExercise>;
  /** The coach's note on the block's Prescription. */
  coachFor?: (block: WorkoutBlock) => string | null;
  memory?: ReadonlyMap<string, ExerciseMemory>;
  toggleOpen: () => void;
  setMinute: (minute: EmomMinute, state: MinuteState) => void;
  updateMinute: (minute: EmomMinute, changes: SetPatch) => void;
  deleteGroup: () => void;
};

const STATE_STYLE: Record<MinuteState, string> = {
  done: "border-hot bg-ok bg-hot-fill text-accent-text",
  missed: "border-danger text-danger line-through decoration-2",
  blank: "border-dashed border-muted text-muted",
};

const clockText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * An EMOM (#30): a big clock with Pause/Resume, a beep each minute and the screen kept on, a
 * big "Minute N done ✓" button, and every minute listed: tapping one cycles done → missed →
 * blank. The clock never logs anything; each done minute is a set.
 */
export function EmomNode({ item, open, exercises, coachFor, memory, toggleOpen, setMinute, updateMinute, deleteGroup }: Props) {
  const { t } = useTranslation();
  const length = item.minutes ?? 0;
  const clock = useEmomClock(item.id, length);
  const minutes = emomMinutes(item);
  const done = isItemDone(item);
  const nameOf = (m: EmomMinute) => {
    const name = exercises.get(m.block.exercise_id)?.name ?? t("workout.unknownExercise");
    return item.blocks.length > 1 ? t("workout.group.member", { letter: supersetLetter(m.blockIndex), name }) : name;
  };
  const names = item.blocks.map(({ block }, i) => {
    const name = exercises.get(block.exercise_id)?.name ?? t("workout.unknownExercise");
    return item.blocks.length > 1 ? t("workout.group.member", { letter: supersetLetter(i), name }) : name;
  });
  const { view } = clock;
  const current = minutes[view.minute - 1];

  return (
    <li className="relative pb-6 pl-6">
      <span
        aria-hidden="true"
        className={`absolute top-1.5 left-0 h-3.5 w-3.5 border-[3px] ${done ? "border-hot bg-hot-fill" : "border-accent bg-bg"}`}
      />
      <button type="button" onClick={toggleOpen} aria-expanded={open} className="flex w-full items-center justify-between gap-2 text-left">
        <span className="flex flex-col">
          <span className="text-xs font-bold tracking-wide text-accent uppercase">{t("workout.group.emom", { minutes: length })}</span>
          <span className="lift-name first-letter:uppercase">{names.join(" / ")}</span>
        </span>
        <span className="shrink-0 bg-bg px-2 py-0.5 text-xs font-semibold text-muted">
          {open ? t("workout.block.close") : done ? t("workout.block.edit") : t("workout.block.log")}
        </span>
      </button>

      {item.blocks.map(({ block }) => (
        <NoteContext key={block.id} coach={coachFor?.(block) ?? null} memory={memory?.get(block.exercise_id)} open={open} />
      ))}
      {open ? (
        <div className="mt-2 flex flex-col gap-3 border-l-4 border-accent pl-3">
          <div className="flex flex-col items-center gap-2 panel p-4">
            <p className="text-sm font-semibold text-muted">{t("workout.emom.minute", { minute: view.minute, minutes: length })}</p>
            <p role="timer" aria-label={t("workout.emom.clock")} className="figure text-8xl leading-none">
              {clockText(view.secondsLeft)}
            </p>
            {view.finished ? (
              <p className="font-bold font-semibold text-text">{t("workout.emom.finished")}</p>
            ) : !view.started ? (
              <button type="button" className="btn-secondary min-h-12 w-full" onClick={clock.start}>
                {t("workout.emom.start")}
              </button>
            ) : view.running ? (
              <button type="button" className="btn-secondary min-h-12 w-full" onClick={clock.pause}>
                {t("workout.emom.pause")}
              </button>
            ) : (
              <button type="button" className="btn-secondary min-h-12 w-full" onClick={clock.resume}>
                {t("workout.emom.resume")}
              </button>
            )}
            {view.started && current && (
              <button
                type="button"
                className="btn-primary min-h-16 w-full text-xl"
                disabled={current.state === "done"}
                onClick={() => setMinute(current, "done")}
              >
                {current.state === "done"
                  ? t("workout.emom.alreadyDone", { minute: current.minute })
                  : t("workout.emom.markDone", { minute: current.minute })}
              </button>
            )}
            <p className="text-center text-xs text-muted">{t("workout.emom.never")}</p>
          </div>

          <ol aria-label={t("workout.emom.minutes")} className="flex flex-col divide-y divide-border">
            {minutes.map((m) => {
              const first = m.sets[0];
              const kind = exercises.get(m.block.exercise_id)?.load_kind ?? "external";
              return (
                <li key={m.minute} className={`flex items-center gap-2 py-1 ${m.minute === view.minute && view.started ? "bg-accent/10" : ""}`}>
                  <button
                    type="button"
                    className={`min-h-10 min-w-10 rounded-lg border-2 px-2 text-sm font-extrabold ${STATE_STYLE[m.state]}`}
                    aria-label={t("workout.emom.minuteOf", { minute: m.minute, name: nameOf(m), state: t(`workout.emom.state.${m.state}`) })}
                    onClick={() => setMinute(m, nextMinuteState(m.state))}
                  >
                    {m.minute}
                  </button>
                  <span className="min-w-0 flex-1 truncate text-sm first-letter:uppercase">{nameOf(m)}</span>
                  {first && kind !== "bodyweight" && kind !== "timed" && (
                    <NumberField
                      value={first.load_kg}
                      parse={(text) => parseDecimal(text, MAX_LOAD_KG)}
                      onSave={(load_kg) => updateMinute(m, { load_kg })}
                      label={t("workout.emom.loadOf", { minute: m.minute })}
                    />
                  )}
                  {first && (
                    <NumberField
                      value={first.reps}
                      parse={parseReps}
                      onSave={(reps) => updateMinute(m, { reps })}
                      label={t("workout.emom.repsOf", { minute: m.minute })}
                      inputMode="numeric"
                    />
                  )}
                </li>
              );
            })}
          </ol>
          <ConfirmButton
            className="min-h-10 self-end rounded-lg border border-border px-3 text-sm"
            label={t("workout.group.delete")}
            confirmLabel={t("workout.group.confirmDelete")}
            onConfirm={deleteGroup}
          />
        </div>
      ) : (
        <ul aria-label={t("workout.emom.chips")} className="mt-2 flex flex-wrap gap-1.5">
          {minutes.map((m) => (
            <li key={m.minute} className={`min-h-9 min-w-9 rounded-lg border px-2 py-1 text-center text-sm font-bold ${STATE_STYLE[m.state]}`}>
              {m.minute}
            </li>
          ))}
        </ul>
      )}
      {item.blocks.map((loaded, i) => (
        <div key={loaded.block.id}>
          {open && item.blocks.length > 1 && <h4 className="mt-3 text-sm font-bold first-letter:uppercase">{names[i]}</h4>}
          <MyNote
            loaded={loaded}
            exerciseId={exercises.get(loaded.block.exercise_id)?.id ?? loaded.block.exercise_id}
            name={names[i]!}
            open={open}
            perSet={false}
          />
        </div>
      ))}
    </li>
  );
}
