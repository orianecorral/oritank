import { useTranslation } from "react-i18next";
import type { CatalogExercise } from "../catalog/types";
import { localDb } from "../db/local";
import type { LiftVideo } from "../videos/types";
import { formatNumber } from "../workouts/format";
import { MAX_LOAD_KG, parseDecimal } from "../workouts/logic";
import { NumberField } from "../workouts/NumberField";
import * as repo from "../workouts/repo";
import type { AttemptResult, Workout, WorkoutSet } from "../workouts/types";
import { useCompetitionExtras } from "./hooks";
import { attemptPlanFor, attemptsOf, newCompetitionPrs, plannedLoads, totalOf } from "./logic";
import { liftOf, rulesetById } from "./rulesets";

type Props = {
  workout: Workout;
  blocks: repo.LoadedBlock[];
  exercises: ReadonlyMap<string, CatalogExercise>;
  clips: Map<string, LiftVideo[]>;
  write: <T>(fn: () => Promise<T>) => Promise<T>;
  openVideos: (set: WorkoutSet) => void;
};

/**
 * A Competition's lifts (#39): per Competition Lift, the Attempt Plan as written (never applied),
 * its three Attempts with their load and Good Lift / No Lift, and the best Good Lift; then the
 * Total. New Competition PRs are marked. The Athlete judges every Attempt; nothing else does.
 */
export function CompetitionLifts({ workout, blocks, exercises, clips, write, openVideos }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const extras = useCompetitionExtras(workout);
  const ruleset = rulesetById(workout.ruleset);
  if (!ruleset) return null;
  const allSets = blocks.flatMap((b) => b.sets);
  const total = totalOf(ruleset, allSets);
  const prs = newCompetitionPrs(allSets, extras.data?.before ?? new Map());
  const kg = (value: number | null) => (value === null ? "—" : formatNumber(value, lang));
  const now = () => new Date();

  function judge(set: WorkoutSet, result: AttemptResult) {
    const kind = exercises.get(set.exercise_id)?.load_kind ?? "external";
    const next = set.attempt_result === result ? null : result; // tapping again clears it
    void write(() => repo.setAttemptResult(localDb, set.id, next, kind, now()));
  }

  return (
    <div className="flex flex-col gap-4">
      <ol aria-label={t("competition.lifts")} className="flex flex-col gap-3">
        {blocks.map(({ block, sets }) => {
          const lift = liftOf(ruleset, block.exercise_id);
          const name = exercises.get(block.exercise_id)?.name ?? t("workout.unknownExercise");
          const liftName = lift ? t(`competition.lift.${lift.key}`) : name;
          const attempts = attemptsOf(sets);
          const plan = lift ? attemptPlanFor(extras.data?.plans ?? [], lift.exerciseIds) : undefined;
          const best = lift ? total.lifts[ruleset.lifts.indexOf(lift)] : null;
          const canSwitch = lift !== undefined && lift.exerciseIds.length > 1 && attempts.every((a) => a.attempt_result === null);
          return (
            <li key={block.id} aria-label={liftName} className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3">
              <h2 className="text-lg font-bold">
                {liftName}
                {liftName !== name && <span className="ml-2 text-sm font-normal text-muted">{name}</span>}
              </h2>
              {canSwitch && (
                <label className="flex flex-col gap-1 text-sm">
                  <span>{t("competition.exercise", { lift: liftName })}</span>
                  <select
                    className="field"
                    value={block.exercise_id}
                    onChange={(e) => void write(() => repo.switchLiftExercise(localDb, block.id, e.target.value, now()))}
                  >
                    {lift.exerciseIds.map((id) => (
                      <option key={id} value={id}>
                        {exercises.get(id)?.name ?? t("workout.unknownExercise")}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {plan && (
                <div className="rounded-lg bg-bg p-2 text-sm">
                  <p>{t("competition.plan", { loads: plannedLoads(plan).map(kg).join(" / ") })}</p>
                  {plan.rules && (
                    <p className="whitespace-pre-line text-muted" aria-label={t("competition.rules")}>
                      {plan.rules}
                    </p>
                  )}
                </div>
              )}
              <ul className="flex flex-col gap-2">
                {attempts.map((set) => {
                  const n = t(`competition.attempt_${set.position}`);
                  const clipCount = clips.get(set.id)?.length ?? 0;
                  return (
                    <li key={set.id} className="flex flex-wrap items-center gap-2">
                      <span className="w-8 font-semibold">{n}</span>
                      <NumberField
                        key={`${set.id}:${set.load_kg}`}
                        value={set.load_kg}
                        parse={(text) => parseDecimal(text, MAX_LOAD_KG)}
                        onSave={(load_kg) => void write(() => repo.updateSet(localDb, set.id, { load_kg }, now()))}
                        label={t("competition.attemptLoad", { n, name })}
                        className="w-16"
                      />
                      <button
                        type="button"
                        aria-pressed={set.attempt_result === "good"}
                        aria-label={t("competition.goodOf", { n, name })}
                        className={`min-h-10 rounded-lg border px-3 text-sm font-semibold ${set.attempt_result === "good" ? "border-accent bg-accent text-accent-text" : "border-border"}`}
                        onClick={() => judge(set, "good")}
                      >
                        {t("competition.good")}
                      </button>
                      <button
                        type="button"
                        aria-pressed={set.attempt_result === "no"}
                        aria-label={t("competition.noOf", { n, name })}
                        className={`min-h-10 rounded-lg border px-3 text-sm font-semibold ${set.attempt_result === "no" ? "border-danger bg-danger text-accent-text" : "border-border"}`}
                        onClick={() => judge(set, "no")}
                      >
                        {t("competition.no")}
                      </button>
                      <button
                        type="button"
                        aria-label={t("competition.videosOf", { n, name })}
                        className="min-h-10 rounded-lg border border-border px-2 text-sm"
                        onClick={() => openVideos(set)}
                      >
                        {t("workout.table.videos")}
                        {clipCount > 0 && ` (${clipCount})`}
                      </button>
                      {prs.has(set.id) && <span className="rounded bg-accent/20 px-2 text-xs font-semibold text-accent">{t("competition.newPr")}</span>}
                    </li>
                  );
                })}
              </ul>
              <p className="text-sm text-muted">{best ? t("competition.best", { kg: kg(best.load_kg) }) : t("competition.noBest")}</p>
            </li>
          );
        })}
      </ol>
      <p role="status" className="rounded-xl border border-border bg-surface p-3 text-lg font-bold">
        {total.total_kg === null ? t("competition.noTotal") : t("competition.total", { kg: kg(total.total_kg) })}
      </p>
    </div>
  );
}
