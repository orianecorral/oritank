import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { shellVersion } from "../banner/shell";
import type { CatalogExercise } from "../catalog/types";
import { type Beeper, vibrate } from "../workouts/device";
import { formatClock } from "../workouts/elapsed";
import { describeSet, formatNumber } from "../workouts/format";
import { MAX_LOAD_KG, RPE_OPTIONS, parseDecimal, parseReps } from "../workouts/logic";
import type { SetPatch } from "../workouts/repo";
import type { WorkoutSet } from "../workouts/types";
import { REST_STEP, type Rest } from "./rest";
import { Stepper } from "./Stepper";

type Props = {
  rest: Rest;
  /** The sets just done, as they are now. */
  sets: WorkoutSet[];
  exercises: ReadonlyMap<string, CatalogExercise>;
  beeper: Beeper;
  /** What comes next, in words; null after the last set. */
  next: { name: string; line: string } | null;
  update: (set: WorkoutSet, changes: SetPatch) => void;
  onChange: (by: number) => void;
  onUndo: () => void;
  onGo: () => void;
  /** Changes when a dictated number was written: the steppers show it instead of their own. */
  heard: number;
  /** The microphone, and what it heard; null where the browser has none. */
  voice: { button: ReactNode; panel: ReactNode } | null;
};

/** A finger still tapping "set done" must not skip the rest that takes its place. */
export const TAP_GUARD_MS = 400;

/** Between two sets: the countdown, how the set really went, and what is next. */
export function RestScreen({ rest, sets, exercises, beeper, next, update, onChange, onUndo, onGo, heard, voice }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [now, setNow] = useState(() => Date.now());
  const [shownAt] = useState(() => Date.now());
  const left = rest.seconds === null ? null : rest.seconds * 1000 - (now - rest.startedAt);
  const over = left !== null && left <= 0;
  /** Already over when this screen opened: no late alarm. */
  const alerted = useRef(over);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!over) alerted.current = false;
    if (!over || alerted.current) return;
    alerted.current = true;
    // Out of sight in the Android app: its banner sounds instead.
    if (document.visibilityState === "hidden" && shellVersion() !== null) return;
    beeper.beep();
    vibrate([250, 120, 250, 120, 400]);
  }, [over, beeper]);

  const guarded = (action: () => void) => () => {
    if (Date.now() - shownAt >= TAP_GUARD_MS) action();
  };
  const step = "figure min-h-14 border border-white/40 px-4 text-2xl active:bg-white/20";
  return (
    <section aria-label={t("gym.rest.title")} className="panel-hot gym-rest flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-3 pb-4">
        {left !== null && rest.seconds !== null && (
          <div className="flex flex-col gap-2">
            <p role="status" className="lift-name text-center text-xl">
              {t(over ? "gym.rest.over" : "gym.rest.title")}
            </p>
            <time
              role="timer"
              aria-label={t("gym.rest.left")}
              className={`figure block text-center text-[8.5rem] leading-[0.85] [@media(max-height:700px)]:text-[6rem] ${over ? "gym-over" : ""}`}
            >
              {over ? `+${formatClock(-left)}` : formatClock(left + 999)}
            </time>
            {rest.planned !== undefined && (
              <p className="text-center text-sm">{t("gym.rest.planned", { time: formatClock(rest.planned * 1000) })}</p>
            )}
            <span aria-hidden="true" className="block h-1.5 bg-white/20">
              <span className="block h-full bg-white" style={{ width: `${over ? 0 : Math.min(100, (left / (rest.seconds * 1000)) * 100)}%` }} />
            </span>
            <div className="flex items-center justify-center gap-3">
              <button type="button" className={step} onClick={() => onChange(-REST_STEP)}>
                {t("gym.rest.less")}
              </button>
              <button type="button" className={step} onClick={() => onChange(REST_STEP)}>
                {t("gym.rest.more")}
              </button>
            </div>
          </div>
        )}

        {sets.map((set) => {
          const exercise = exercises.get(set.exercise_id);
          const kind = exercise?.load_kind ?? "external";
          const name = exercise?.name ?? t("workout.unknownExercise");
          const side = set.side ? ` · ${t(`gym.side.${set.side}`)}` : "";
          const timed = kind === "timed";
          const about = t("gym.rest.about", { name: `${name}${side}` });
          return (
            <div key={set.id} role="group" aria-label={about} className="flex flex-col gap-2 border-t border-white/30 pt-3">
              <p className="flex items-baseline justify-between gap-2 text-sm">
                <span className="font-semibold first-letter:uppercase">
                  {name}
                  {side}
                </span>
                <span className="figure shrink-0 text-lg">{describeSet(kind, { ...set, rpe: null }, t, lang)}</span>
              </p>
              <Stepper
                key={`${timed ? "s" : "r"}${heard}`}
                size="small"
                lang={lang}
                label={t(timed ? "gym.rest.secondsDone" : "gym.rest.repsDone")}
                less={t(timed ? "gym.lessSeconds" : "gym.lessReps")}
                more={t(timed ? "gym.moreSeconds" : "gym.moreReps")}
                unit={t(timed ? "gym.rest.secondsDone" : "gym.rest.repsDone")}
                value={timed ? set.duration_s : set.reps}
                step={timed ? 5 : 1}
                max={timed ? MAX_LOAD_KG : 999}
                parse={timed ? parseDecimal : parseReps}
                inputMode="numeric"
                onSave={(n) => update(set, timed ? { duration_s: n } : { reps: n })}
              />
              <div role="group" aria-label={t("gym.rest.rpe")} className="grid grid-cols-9 border border-white/40">
                {RPE_OPTIONS.map((rpe) => {
                  const on = set.rpe === rpe;
                  return (
                    <button
                      key={rpe}
                      type="button"
                      aria-label={t("gym.rest.rpeOf", { rpe: formatNumber(rpe, lang) })}
                      aria-pressed={on}
                      className={`figure min-h-13 border-l border-white/25 text-xl first:border-l-0 ${on ? "bg-white text-black" : "active:bg-white/25"} ${Number.isInteger(rpe) ? "" : "text-base opacity-80"}`}
                      onClick={() => update(set, { rpe: on ? null : rpe })}
                    >
                      {formatNumber(rpe, lang)}
                    </button>
                  );
                })}
              </div>
              <p className="text-center text-sm text-muted">
                {set.rpe === null ? t("gym.rest.howHard") : t(`gym.rest.feel.${String(set.rpe).replace(".", "_")}`)}
              </p>
            </div>
          );
        })}
      </div>

      <div className="flex shrink-0 flex-col gap-2 bg-[#4a0805] px-4 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
        {voice?.panel}
        <p className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-sm">
            {next ? t("gym.rest.next", { name: next.name }) : t("gym.rest.last")}
          </span>
          {next && <span className="figure shrink-0 text-xl">{next.line}</span>}
        </p>
        <div className="flex gap-2">
          <button type="button" className="min-h-16 border border-white/40 px-4 text-sm font-semibold active:bg-white/20" onClick={guarded(onUndo)}>
            {t("gym.undo")}
          </button>
          {voice?.button}
          <button type="button" className="btn-primary min-h-16 flex-1 text-xl" onClick={guarded(onGo)}>
            {t(next ? "gym.rest.go" : "gym.rest.end")}
          </button>
        </div>
      </div>
    </section>
  );
}
