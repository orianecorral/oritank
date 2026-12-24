import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { CatalogExercise } from "../catalog/types";
import type { ExerciseMemory } from "../notes/repo";
import { describeSet } from "../workouts/format";
import { supersetLetter } from "../workouts/groups";
import { MAX_LOAD_KG, parseDecimal, parseReps } from "../workouts/logic";
import type { SetPatch } from "../workouts/repo";
import type { WorkoutSet } from "../workouts/types";
import { PlatesSheet, PlatesToLoad } from "./PlatesView";
import { type PlateSet, loadingFor } from "./plates";
import type { Proposal, SetStep } from "./steps";
import { Stepper } from "./Stepper";

type Props = {
  step: SetStep;
  exercise: CatalogExercise | undefined;
  parent: CatalogExercise | undefined;
  proposal: Proposal;
  /** Every set of the block, for the pips. */
  siblings: SetStep[];
  /** What the Program asks, in words. */
  target: string | null;
  /** The Program gives a % but there is no Reference Max to work it out from. */
  noMax: boolean;
  last: WorkoutSet | undefined;
  coach: string | null;
  memory: ExerciseMemory | undefined;
  plates: PlateSet;
  onPlates: (value: PlateSet) => void;
  update: (set: WorkoutSet, changes: SetPatch) => void;
  /** Changes when a dictated number was written: the steppers show it instead of their own. */
  heard: number;
  /** Add warm-ups before this Exercise; null once its working sets have begun. */
  onWarmup: (() => void) | null;
  /** Take this warm-up out; null for any other set. */
  onRemove: (() => void) | null;
};

/** One set, readable from the floor: the load, the plates to put on, the reps, and what to remember. */
export function SetScreen({ step, exercise, parent, proposal, siblings, target, noMax, last, coach, memory, plates, onPlates, update, heard, onWarmup, onRemove }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [choosing, setChoosing] = useState(false);
  const { set } = step;
  const kind = exercise?.load_kind ?? "external";
  const timed = kind === "timed";
  const loading = loadingFor(exercise, parent, proposal.load, plates);
  const name = exercise?.name ?? t("workout.unknownExercise");
  const loadStep = exercise?.load_step || 2.5;
  const what = [
    t(set.set_type === "warmup" ? "gym.warmupOf" : "gym.setOf", { n: step.number, total: step.total }),
    step.set.side && t(`gym.side.${step.set.side}`),
    set.set_type !== "working" && set.set_type !== "warmup" && t(`workout.setType.${set.set_type as "amrap" | "drop"}`),
  ].filter(Boolean);
  const from = proposal.from === null || proposal.from === "set" ? null : t(`gym.from.${proposal.from}`);

  return (
    <div className="flex flex-1 flex-col gap-4 px-4 pt-3 pb-4">
      <div className="flex flex-col gap-2">
        {step.item.kind === "superset" && (
          <p className="text-xs font-bold tracking-wide text-accent uppercase">
            {t("workout.group.superset")} · {supersetLetter(step.blockIndex)}
          </p>
        )}
        <h1 className="lift-name text-3xl first-letter:uppercase">{name}</h1>
        <div className="flex min-h-11 items-center justify-between gap-2">
          <p className="font-semibold">{what.join(" · ")}</p>
          <span className="flex shrink-0 gap-2">
            {onRemove && (
              <button type="button" className="min-h-11 px-2 text-sm text-muted underline" onClick={onRemove}>
                {t("warmup.remove")}
              </button>
            )}
            {onWarmup && (
              <button type="button" className="min-h-11 border border-text/35 px-3 text-sm font-semibold active:bg-text/15" onClick={onWarmup}>
                {t("warmup.open")}
              </button>
            )}
          </span>
        </div>
        <span aria-hidden="true" className="flex gap-1">
          {siblings.map((s) => (
            <span key={s.id} className={`h-1.5 flex-1 ${s.done ? "bg-hot-fill" : s.id === step.id ? "bg-text" : "bg-text/20"}`} />
          ))}
        </span>
        {target && <p className="text-sm text-muted">{t("workout.target.line", { target })}</p>}
        {noMax && <p className="text-sm text-accent">{t("gym.noMax")}</p>}
      </div>

      <div key={set.id} className="gym-in my-auto flex flex-col gap-3">
        {kind === "bodyweight" ? (
          <p className="figure text-center text-7xl">{t("workout.bodyweightShort")}</p>
        ) : (
          <div>
            <Stepper
              key={`load${heard}`}
              size={timed ? "small" : "huge"}
              lang={lang}
              label={t("gym.load")}
              less={t("gym.lessLoad")}
              more={t("gym.moreLoad")}
              unit={t(kind === "weighted_bodyweight" ? "gym.unit.added" : kind === "assisted" ? "gym.unit.assist" : "gym.unit.kg")}
              sign={kind === "weighted_bodyweight" ? "+" : kind === "assisted" ? "−" : ""}
              value={proposal.load}
              step={loadStep}
              max={MAX_LOAD_KG}
              parse={parseDecimal}
              onSave={(load_kg) => update(set, { load_kg })}
            />
            {from && <p className="mt-1 text-center text-sm text-muted">{from}</p>}
          </div>
        )}
        {timed ? (
          <Stepper
            key={`seconds${heard}`}
            size="huge"
            lang={lang}
            label={t("gym.seconds")}
            less={t("gym.lessSeconds")}
            more={t("gym.moreSeconds")}
            unit={t("gym.seconds")}
            value={proposal.seconds}
            step={5}
            max={MAX_LOAD_KG}
            parse={parseDecimal}
            onSave={(duration_s) => update(set, { duration_s })}
          />
        ) : (
          <Stepper
            key={`reps${heard}`}
            size="big"
            lang={lang}
            label={t("gym.reps")}
            less={t("gym.lessReps")}
            more={t("gym.moreReps")}
            unit={t("gym.reps")}
            value={proposal.reps}
            step={1}
            max={999}
            parse={parseReps}
            inputMode="numeric"
            onSave={(reps) => update(set, { reps })}
          />
        )}
        {step.drops.map((drop) => (
          <div key={drop.id} role="group" aria-label={t("gym.drop", { n: drop.drop_step })} className="border-t border-border pt-2">
            <p className="text-sm font-semibold">{t("gym.drop", { n: drop.drop_step })}</p>
            <div className="grid grid-cols-2 gap-3">
              <Stepper size="small" lang={lang} label={t("gym.load")} less={t("gym.lessLoad")} more={t("gym.moreLoad")} unit={t("gym.unit.kg")} value={drop.load_kg} step={loadStep} max={MAX_LOAD_KG} parse={parseDecimal} onSave={(load_kg) => update(drop, { load_kg })} />
              <Stepper size="small" lang={lang} label={t("gym.reps")} less={t("gym.lessReps")} more={t("gym.moreReps")} unit={t("gym.reps")} value={drop.reps} step={1} max={999} parse={parseReps} inputMode="numeric" onSave={(reps) => update(drop, { reps })} />
            </div>
          </div>
        ))}
        {loading && <PlatesToLoad loading={loading} onOpen={() => setChoosing(true)} />}
      </div>

      <div className="flex flex-col gap-2">
        {last && (
          <p className="flex items-baseline justify-between gap-3 text-sm text-muted">
            {t("gym.last")}
            <span className="figure text-lg text-text">{describeSet(kind, last, t, lang)}</span>
          </p>
        )}
        {[...(memory?.cues.map((c) => c.text) ?? []), ...(coach ? [t("gym.coach", { text: coach })] : [])].map((text, i) => (
          <p key={i} className="border-l-4 border-hot pl-3 font-semibold">
            {text}
          </p>
        ))}
        {memory?.last?.text && <p className="border-l-4 border-border pl-3 text-sm text-muted">{memory.last.text}</p>}
      </div>

      {choosing && <PlatesSheet value={plates} onChange={onPlates} onClose={() => setChoosing(false)} />}
    </div>
  );
}
