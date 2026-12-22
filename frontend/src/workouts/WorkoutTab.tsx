import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { federationName } from "../competitions/rulesets";
import { localDb } from "../db/local";
import { useProgramView } from "../programs/hooks";
import { PlannedSessions } from "../programs/PlannedSessions";
import { PageTitle, RowArrow } from "../shell/PageTitle";
import { DateSheet } from "./DateSheet";
import { durationText, isBackfilled, startedText } from "./elapsed";
import { useExerciseLookup, useLogWrite, useWorkoutList } from "./hooks";
import { startWorkout } from "./repo";
import { WeighInCard } from "./WeighInCard";

/**
 * The Workout tab: the Week's planned Sessions, the Weigh-in, buttons to start an empty Workout or a Competition, and past
 * Workouts (a Competition shows its name and federation).
 */
export function WorkoutTab() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const write = useLogWrite();
  const list = useWorkoutList();
  const exercises = useExerciseLookup();
  const program = useProgramView("active").view;
  const [dating, setDating] = useState(false);

  async function start(day?: string) {
    const workout = await write(() => startWorkout(localDb, new Date(), day));
    navigate(`/workout/${workout.id}`);
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <PageTitle>{t("nav.workout")}</PageTitle>
      <PlannedSessions />
      <WeighInCard />
      <button type="button" className={program ? "btn-secondary" : "btn-primary"} onClick={() => void start()}>
        {t("workout.start")}
      </button>
      <button type="button" className="btn-secondary" onClick={() => setDating(true)}>
        {t("past.log")}
      </button>
      {dating && (
        <DateSheet
          title={t("past.log")}
          hint={t("past.logHint")}
          action={(date) => t("past.logOn", { date })}
          onPick={(day) => void start(day)}
          onClose={() => setDating(false)}
        />
      )}
      <Link to="/workout/new-competition" className="btn-secondary flex items-center justify-center">
        {t("competition.new")}
      </Link>
      <Link to="/workout/import-hevy" className="text-sm text-accent underline">
        {t("workout.importHevy")}
      </Link>
      <div className="flex items-baseline justify-between gap-3 pt-4">
        <h2 className="lift-name">{t("workout.history")}</h2>
        <Link to="/workout/notes" className="text-sm text-accent underline">
          {t("notes.title")}
        </Link>
      </div>
      {list.data && list.data.length === 0 && <p className="text-muted">{t("workout.noWorkouts")}</p>}
      {list.data && list.data.length > 0 && (
        <ul aria-label={t("workout.history")} className="stagger flex flex-col divide-y divide-border border-y border-border">
          {list.data.map(({ workout, exerciseIds, doneSets }) => (
            <li key={workout.id}>
              <Link to={`/workout/${workout.id}`} className="flex items-center justify-between gap-3 py-3">
                <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-semibold first-letter:uppercase">
                  {workout.ruleset !== null
                    ? t("competition.listed", { name: workout.competition_name, federation: federationName(workout.ruleset) })
                    : startedText(workout, i18n.language)}
                </span>
                <span className="text-sm text-muted first-letter:uppercase">
                  {exerciseIds.length === 0
                    ? t("workout.noExercises")
                    : exerciseIds.map((id) => exercises.get(id)?.name ?? t("workout.unknownExercise")).join(" · ")}
                </span>
                {workout.note && <span className="line-clamp-1 text-sm">{workout.note}</span>}
                <span className="text-xs text-muted">
                  {t("workout.doneSets", { count: doneSets })}
                  {durationText(workout, t) && ` · ${durationText(workout, t)}`}
                  {workout.finished_at === null && ` · ${t(isBackfilled(workout) ? "past.toFill" : "workout.inProgress")}`}
                </span>
                </span>
                <RowArrow />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
