import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { rulesetById } from "../competitions/rulesets";
import { localDb } from "../db/local";
import { useExerciseLookup, useLogWrite, useWorkoutList } from "./hooks";
import { startWorkout } from "./repo";
import { WeighInCard } from "./WeighInCard";

/**
 * The Workout tab: the Weigh-in, buttons to start an empty Workout or a Competition, and past
 * Workouts (a Competition shows its name and federation).
 */
export function WorkoutTab() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const write = useLogWrite();
  const list = useWorkoutList();
  const exercises = useExerciseLookup();
  const dateFormat = new Intl.DateTimeFormat(i18n.language, { dateStyle: "full", timeStyle: "short" });

  async function start() {
    const workout = await write(() => startWorkout(localDb, new Date()));
    navigate(`/workout/${workout.id}`);
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <h1 className="text-2xl font-bold">{t("nav.workout")}</h1>
      <WeighInCard />
      <button type="button" className="btn-primary" onClick={() => void start()}>
        {t("workout.start")}
      </button>
      <Link to="/workout/new-competition" className="btn-secondary flex items-center justify-center">
        {t("competition.new")}
      </Link>
      <Link to="/workout/import-hevy" className="text-sm text-accent underline">
        {t("workout.importHevy")}
      </Link>
      <h2 className="pt-2 font-semibold">{t("workout.history")}</h2>
      {list.data && list.data.length === 0 && <p className="text-muted">{t("workout.noWorkouts")}</p>}
      {list.data && list.data.length > 0 && (
        <ul aria-label={t("workout.history")} className="flex flex-col divide-y divide-border">
          {list.data.map(({ workout, exerciseIds, doneSets }) => (
            <li key={workout.id}>
              <Link to={`/workout/${workout.id}`} className="flex flex-col gap-0.5 py-3">
                <span className="font-semibold first-letter:uppercase">
                  {workout.ruleset !== null
                    ? t("competition.listed", { name: workout.competition_name, federation: rulesetById(workout.ruleset)?.name ?? "" })
                    : dateFormat.format(new Date(workout.started_at))}
                </span>
                <span className="text-sm text-muted first-letter:uppercase">
                  {exerciseIds.length === 0
                    ? t("workout.noExercises")
                    : exerciseIds.map((id) => exercises.get(id)?.name ?? t("workout.unknownExercise")).join(" · ")}
                </span>
                <span className="text-xs text-muted">
                  {t("workout.doneSets", { count: doneSets })}
                  {workout.finished_at === null && ` · ${t("workout.inProgress")}`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
