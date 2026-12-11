import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import type { CatalogExercise } from "../catalog/types";
import { localDb } from "../db/local";
import { describePrescription, formatTarget } from "../programs/format";
import { useTargets } from "../programs/hooks";
import { repsText } from "../programs/logic";
import { type BlockTarget, BlockNode } from "./BlockNode";
import { ConfirmButton } from "./ConfirmButton";
import { ExercisePicker } from "./ExercisePicker";
import { formatNumber } from "./format";
import { useExerciseLookup, useLatestWeighIn, useLogWrite, useWorkout } from "./hooks";
import { nextOpenBlock } from "./logic";
import * as repo from "./repo";
import type { WorkoutSet } from "./types";

/**
 * One Workout as a vertical timeline of Exercise blocks (layout D). The open block is a
 * logbook table; the others are chips. Ticking the last set of a block opens the next one.
 */
export function WorkoutPage() {
  const { workoutId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const view = useWorkout(workoutId);
  const weighIn = useLatestWeighIn();
  const exercises = useExerciseLookup();
  const write = useLogWrite();
  /** undefined: follow the first block not done; null: everything closed. */
  const [chosenOpen, setChosenOpen] = useState<string | null | undefined>(undefined);
  const bodyweight = weighIn.data?.bodyweight_kg ?? null;
  const targetOf = useTargets(view.data?.maxes, bodyweight);

  if (view.isPending) return <p className="pt-4 text-muted">{t("common.loading")}</p>;
  if (!view.data) {
    return (
      <section className="flex flex-col gap-3 pt-4">
        <p>{t("workout.notFound")}</p>
        <Link to="/workout" className="text-accent underline">
          {t("workout.back")}
        </Link>
      </section>
    );
  }

  const { workout, blocks, lastTime } = view.data;
  const order = blocks.map((b) => b.block.id);
  const setsByBlock = new Map(blocks.map((b) => [b.block.id, b.sets]));
  const openId = chosenOpen === undefined ? nextOpenBlock(order, setsByBlock) : chosenOpen;
  const now = () => new Date();

  /** Target vs actual: what the block's Prescription asks for, in the block's load semantics. */
  function blockTarget(prescriptionId: string | null, exercise: CatalogExercise | undefined): BlockTarget | null {
    const rx = prescriptionId ? view.data?.prescriptions.get(prescriptionId) : undefined;
    if (!rx) return null;
    const kind = exercise?.load_kind ?? "external";
    const load = targetOf(rx);
    return {
      line: describePrescription(rx, kind, load, t, i18n.language),
      load: load ? formatTarget(kind, load, t, i18n.language) : null,
      reps: repsText(rx),
    };
  }

  async function tick(blockId: string, set: WorkoutSet, exercise: CatalogExercise | undefined) {
    await write(() => repo.tickSet(localDb, set.id, exercise?.load_kind ?? "external", now()));
    if (set.done_at !== null) return; // unticking never moves the open block
    const after = (setsByBlock.get(blockId) ?? []).map((s) => (s.id === set.id ? { ...s, done_at: "now" } : s));
    if (after.every((s) => s.done_at !== null)) {
      setChosenOpen(nextOpenBlock(order, new Map(setsByBlock).set(blockId, after)));
    }
  }

  async function add(exercise: CatalogExercise) {
    const block = await write(() => repo.addBlock(localDb, workout.id, exercise.id, now()));
    setChosenOpen(block.id);
  }

  async function finish() {
    if (workout.finished_at === null) await write(() => repo.finishWorkout(localDb, workout.id, now()));
    navigate("/workout");
  }

  async function remove() {
    await write(() => repo.deleteWorkout(localDb, workout.id, now()));
    navigate("/workout", { replace: true });
  }

  const started = new Intl.DateTimeFormat(i18n.language, { dateStyle: "full", timeStyle: "short" }).format(
    new Date(workout.started_at),
  );

  return (
    <section className="flex flex-col gap-4 pt-2">
      <div>
        <Link to="/workout" className="text-sm text-muted">
          {t("workout.back")}
        </Link>
        <h1 className="text-2xl font-bold first-letter:uppercase">{started}</h1>
        <p className="text-sm text-muted">
          {workout.finished_at ? t("workout.finished") : t("workout.inProgress")}
          {bodyweight !== null && ` · ${t("workout.bodyweightNow", { kg: formatNumber(bodyweight, i18n.language) })}`}
        </p>
      </div>

      {blocks.length === 0 ? (
        <p className="text-muted">{t("workout.noExercises")}</p>
      ) : (
        <ol aria-label={t("workout.timeline")} className="relative before:absolute before:top-2 before:bottom-2 before:left-[6px] before:w-0.5 before:bg-border">
          {blocks.map((loaded) => {
            const { block } = loaded;
            const exercise = exercises.get(block.exercise_id);
            const open = openId === block.id;
            return (
              <BlockNode
                key={block.id}
                loaded={loaded}
                exercise={exercise}
                open={open}
                lastTime={lastTime.get(block.exercise_id) ?? []}
                bodyweightKg={bodyweight}
                target={blockTarget(block.prescription_id, exercise)}
                actions={{
                  toggleOpen: () => setChosenOpen(open ? null : block.id),
                  update: (set, changes) => void write(() => repo.updateSet(localDb, set.id, changes, now())),
                  tick: (set) => void tick(block.id, set, exercise),
                  addSet: () => void write(() => repo.addSet(localDb, block.id, now())),
                  deleteSet: (set) => void write(() => repo.deleteSet(localDb, set.id, now())),
                  setPerSide: (perSide) => void write(() => repo.setPerSide(localDb, block.id, perSide, now())),
                  deleteBlock: () => void write(() => repo.deleteBlock(localDb, block.id, now())),
                }}
              />
            );
          })}
        </ol>
      )}

      <ExercisePicker onPick={(exercise) => void add(exercise)} />

      <div className="flex flex-col gap-2 pt-2">
        <button type="button" className="btn-primary" onClick={() => void finish()}>
          {workout.finished_at ? t("workout.save") : t("workout.finish")}
        </button>
        <ConfirmButton
          className="min-h-12 rounded-lg border border-border px-4 font-semibold"
          label={t("workout.delete")}
          confirmLabel={t("workout.confirmDelete")}
          onConfirm={() => void remove()}
        />
      </div>
    </section>
  );
}
