import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { localDb } from "../db/local";
import { FilePicker } from "../lib/FilePicker";
import { AutoText } from "../notes/AutoText";
import { ConfirmButton } from "../workouts/ConfirmButton";
import { describeSet } from "../workouts/format";
import { useExerciseLookup, useLogWrite, useWorkout } from "../workouts/hooks";
import { setRows } from "../workouts/logic";
import { useWakeLock } from "../workouts/useWakeLock";
import { FilmError, type FilmProblem, readFilm } from "./film";
import { useSetReps } from "./hooks";
import { movementOf } from "./movement";
import { Reps } from "./Reps";
import { deleteReview, keepFilm, saveReview } from "./repo";
import { MOVEMENTS, type Movement } from "./types";

/** The reps of one set, from its video: analyse it, then compare them moment by moment. */
export function RepsPage() {
  const { workoutId = "", setId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const lookup = useExerciseLookup();
  const workout = useWorkout(workoutId);
  const data = useSetReps(setId);
  const write = useLogWrite();
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<FilmProblem | "other" | null>(null);
  /** For an Exercise whose name does not tell its movement. */
  const [chosen, setChosen] = useState<Movement | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  useWakeLock(progress !== null);

  const loaded = workout.data?.blocks.find((b) => b.sets.some((s) => s.id === setId));
  const row = loaded && setRows(loaded.sets).find(({ set }) => set.id === setId);
  const exercise = lookup.get(loaded?.block.exercise_id ?? "");
  const kind = exercise?.load_kind ?? "external";
  const review = data.data?.review ?? null;
  const known = review?.movement ?? movementOf(exercise, lookup);
  const movement = known ?? chosen;
  const back = (
    <Link to={`/workout/${workoutId}`} className="text-sm text-muted">
      {t("reps.back")}
    </Link>
  );
  if (workout.isPending || data.isPending) return <p className="pt-4 text-muted">{t("common.loading")}</p>;
  if (!row) {
    return (
      <section className="flex flex-col gap-3 pt-4">
        <p>{t("reps.missing")}</p>
        {back}
      </section>
    );
  }

  async function analyse(file: File, as: Movement) {
    const run = new AbortController();
    running.current = run;
    setProblem(null);
    setProgress(0);
    try {
      const film = await readFilm(file, as, { onProgress: setProgress, signal: run.signal });
      await write(() => saveReview(localDb, setId, as, film, new Date()));
      keepFilm(setId, file);
    } catch (error) {
      if (!run.signal.aborted) setProblem(error instanceof FilmError ? error.problem : "other");
    }
    if (running.current === run) setProgress(null);
  }

  function cancel() {
    running.current?.abort();
    running.current = null;
    setProgress(null);
  }

  const images = data.data?.images ?? [];
  const side = row.set.side ? ` ${t(`workout.side.${row.set.side}`)}` : "";
  const percent = Math.round((progress ?? 0) * 100);
  const pick = { label: t("reps.video"), hideLabel: true, accept: "video/*" };

  return (
    <section className="flex flex-col gap-4 pt-2">
      <div>
        {back}
        <h1 className="title first-letter:uppercase">{exercise?.name ?? t("workout.unknownExercise")}</h1>
        <p className="text-xl font-semibold">{t("reps.set", { n: row.number, side, load: describeSet(kind, row.set, t, i18n.language) })}</p>
      </div>

      {problem && (
        <p role="alert" className="border-l-2 border-danger pl-3">
          {t(`reps.problem.${problem}`)}
        </p>
      )}

      {progress !== null ? (
        <div className="panel flex flex-col gap-3 p-4">
          <p className="flex items-baseline justify-between gap-2">
            <span className="lift-name">{t(progress === 0 ? "reps.preparing" : "reps.working")}</span>
            <span className="figure text-4xl leading-none">{t("reps.percent", { n: percent })}</span>
          </p>
          <div role="progressbar" aria-label={t("reps.working")} aria-valuenow={percent} className="h-2 bg-border">
            <div className="h-full origin-left bg-hot" style={{ transform: `scaleX(${progress})` }} />
          </div>
          <p className="text-sm text-muted">{t("reps.stay")}</p>
          <button type="button" className="btn-secondary" onClick={cancel}>
            {t("reps.cancel")}
          </button>
        </div>
      ) : (
        <>
          {review && <Reps key={`${review.id} ${images.length}`} review={review} images={images} earlier={data.data?.earlier ?? []} kind={kind} />}
          {!known && (
            <div role="group" aria-label={t("reps.movement.which")} className="flex flex-col gap-2">
              <p>{t("reps.movement.which")}</p>
              <div className="grid grid-cols-2 gap-2">
                {MOVEMENTS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={movement === m}
                    className={`min-h-12 border px-2 font-medium ${movement === m ? "border-hot bg-hot-fill text-accent-text" : "border-border"}`}
                    onClick={() => setChosen(m)}
                  >
                    {t(`reps.movement.${m}`)}
                  </button>
                ))}
              </div>
            </div>
          )}
          {movement && images.length === 0 && (
            <div className="panel flex flex-col gap-3 p-4">
              {review && <p>{t("reps.noImages")}</p>}
              <h2 className="lift-name">{t("reps.tips.title")}</h2>
              <p>{t(`reps.tips.${movement}`)}</p>
              <FilePicker {...pick} button={t("reps.choose")} onFile={(file) => void analyse(file, movement)} />
              <p className="text-sm text-muted">{t("reps.private")}</p>
            </div>
          )}
          {review && (
            <>
              <section className="flex flex-col gap-2">
                <h2 className="lift-name">{t("reps.note")}</h2>
                <AutoText value={row.set.note ?? ""} label={t("reps.note")} placeholder={t("reps.notePlaceholder")} target={{ kind: "set", id: setId }} />
              </section>
              {movement && images.length > 0 && <FilePicker {...pick} button={t("reps.again")} onFile={(file) => void analyse(file, movement)} />}
              <ConfirmButton
                className="min-h-12 rounded-lg border border-border px-4 font-semibold"
                label={t("reps.delete")}
                confirmLabel={t("reps.confirmDelete")}
                onConfirm={() => void write(() => deleteReview(localDb, setId, new Date()))}
              />
            </>
          )}
        </>
      )}
    </section>
  );
}
