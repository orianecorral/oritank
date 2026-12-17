import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useTargets } from "../programs/hooks";
import { formatNumber } from "../workouts/format";
import { useExerciseLookup } from "../workouts/hooks";
import { localDate } from "../workouts/logic";
import type { Workout } from "../workouts/types";
import { round1, showLoad } from "./format";
import { useProgress } from "./hooks";
import { nearestWeighIn, type NewPr, workoutSummary } from "./logic";
import { Card } from "./ProgressTab";

/**
 * The summary on a finished Workout (decision D4): new Training PRs, the e1RM change on each
 * Exercise trained, and sets done against the Session's Prescriptions.
 */
export function WorkoutSummary({ workout }: { workout: Workout }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const progress = useProgress();
  const lookup = useExerciseLookup();
  const data = progress.data?.data;
  const bodyweight = data ? (nearestWeighIn(data.weighIns, localDate(new Date(workout.started_at)))?.bodyweight_kg ?? null) : null;
  const targetOf = useTargets(data?.maxes, bodyweight);
  const summary = useMemo(
    () => (data ? workoutSummary(workout.id, data, lookup, targetOf) : null),
    [data, lookup, targetOf, workout.id],
  );
  if (!summary || summary.exercises.length === 0) return null;

  const prText = (kind: Parameters<typeof showLoad>[0], pr: NewPr): string => {
    if (pr.kind === "hold") {
      const now = t("workout.seconds", { value: formatNumber(pr.duration_s, language) });
      return pr.previous_s === null
        ? t("progress.summary.holdFirst", { hold: now })
        : t("progress.summary.hold", { hold: now, before: t("workout.seconds", { value: formatNumber(pr.previous_s, language) }) });
    }
    const set = t("progress.repMax", { load: showLoad(kind, pr.load_kg, t, language), reps: pr.reps });
    return pr.previous_kg === null
      ? t("progress.summary.prFirst", { set })
      : t("progress.summary.pr", { set, before: showLoad(kind, pr.previous_kg, t, language) });
  };

  const prCount = summary.exercises.reduce((n, e) => n + e.newPrs.length, 0);
  return (
    <Card tone="panel-hot" title={t("progress.summary.title")}>
      <p className="text-sm">{prCount === 0 ? t("progress.summary.prNone") : t("progress.summary.prCount", { count: prCount })}</p>
      <ul className="flex flex-col gap-2 text-sm">
        {summary.exercises.map(({ exercise, newPrs, e1rm }) => {
          const kind = exercise.load_kind;
          const delta = e1rm?.before ? round1(e1rm.after.total_kg - e1rm.before.total_kg) : null;
          return (
            <li key={exercise.id} className="flex flex-col gap-0.5">
              <span className="font-medium first-letter:uppercase">{exercise.name}</span>
              {newPrs.map((pr, i) => (
                <span key={i} className="stamp origin-left figure text-2xl leading-tight text-accent">
                  {prText(kind, pr)}
                </span>
              ))}
              {e1rm && (
                <span className="text-muted">
                  {t("progress.summary.e1rm", { load: showLoad(kind, e1rm.after.load_kg, t, language) })}
                  {delta === null
                    ? ` · ${t("progress.summary.e1rmFirst")}`
                    : ` · ${t("progress.summary.e1rmDelta", { delta: `${delta > 0 ? "+" : delta < 0 ? "−" : "±"}${formatNumber(Math.abs(delta), language)}` })}`}
                  {e1rm.newBest && e1rm.before && ` · ${t("progress.summary.e1rmBest")}`}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {summary.prescribed.length > 0 && (
        <>
          <h3 className="text-sm font-semibold">{t("progress.summary.prescribed")}</h3>
          <ul className="flex flex-col gap-0.5 text-sm">
            {summary.prescribed.map((rx, i) => (
              <li key={i} className={rx.asWritten ? "font-semibold text-text" : undefined}>
                {t("progress.summary.setsDone", {
                  name: lookup.get(rx.exercise_id)?.name ?? t("workout.unknownExercise"),
                  done: rx.done,
                  prescribed: rx.prescribed,
                })}
                {rx.asWritten && ` · ${t("progress.summary.asWritten")}`}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
