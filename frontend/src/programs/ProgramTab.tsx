import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router";
import { CalendarView } from "../calendar/CalendarView";
import { PlanForm } from "../calendar/PlanForm";
import { shortDay } from "../calendar/text";
import { localDb } from "../db/local";
import { DriveNews } from "../drive/DriveNews";
import { dayTitle, describePrescription, sessionTitle } from "./format";
import { useExerciseLookup, useProgramView, useProgramWrite } from "./hooks";
import { useWorkoutList } from "../workouts/hooks";
import { isDated } from "./logic";
import { startSession } from "./repo";
import { PageTitle, RowArrow } from "../shell/PageTitle";
import { StatusBadge } from "./StatusBadge";
import { useWarmSchemas } from "./warmSchemas";

const VIEWS = ["week", "wall", "list"] as const;

/**
 * The Program tab. On the calendar, the active Program shows as a rack (one Week), a wall (all of
 * it) or the list. Without days yet, only the list: the Session of the day, ready to start, and
 * every Week with each Session's status. Any Session not logged yet can be started from its row;
 * the Session of the day then follows on from it. Everything is read from the phone, so it works offline.
 */
export function ProgramTab() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const write = useProgramWrite();
  const exercises = useExerciseLookup();
  const { isPending, view } = useProgramView("active");
  const workouts = useWorkoutList().data;
  const [params, setParams] = useSearchParams();
  const exerciseIds = view?.sessions.flatMap((s) => s.prescriptions.map((p) => p.exercise_id)) ?? [];
  useWarmSchemas(exerciseIds, exercises);

  if (isPending) return <p className="pt-4 text-muted">{t("common.loading")}</p>;
  if (!view) {
    return (
      <section className="flex flex-col gap-3 pt-2">
        <PageTitle>{t("nav.program")}</PageTitle>
        <p className="text-muted">{t("program.noActive")}</p>
        <Link to="/program/list" className="btn-primary text-center">
          {t("program.list.title")}
        </Link>
        <Link to="/exercises" className="btn-secondary">
          {t("nav.exercises")}
        </Link>
      </section>
    );
  }

  const { loaded, next: today, statusOf, logs, targetOf } = view;
  const program = loaded.program;
  const dated = isDated(view.sessions.map((s) => s.session));
  const asked = params.get("view");
  const planning = asked === "plan";
  const shown = dated ? (VIEWS.find((v) => v === asked) ?? "week") : "list";
  const show = (next: string) => setParams(next === "week" ? {} : { view: next }, { replace: true });

  async function start(sessionId: string, day?: string) {
    const open = logs.get(sessionId);
    if (open && open.workout.finished_at === null) {
      navigate(`/workout/${open.workout.id}`);
      return;
    }
    const workout = await write(() => startSession(localDb, sessionId, exercises, new Date(), day));
    navigate(`/workout/${workout.id}`);
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <div className="flex flex-col gap-1">
        {/* The rack fits one screen with the days in reach: no poster title over it. */}
        {shown === "list" && <PageTitle as="p">{t("nav.program")}</PageTitle>}
        <h1 className={shown === "list" ? "title" : "lift-name text-xl"}>{program.name}</h1>
        {shown === "list" && program.competition_name && (
          <p className="text-sm text-muted">
            {t("program.competitionOn", {
              name: program.competition_name,
              date: program.competition_date ?? "—",
            })}
          </p>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <Link to={`/program/${program.id}/edit`} className="text-accent underline">
            {t("program.edit")}
          </Link>
          <Link to="/program/list" className="text-accent underline">
            {t("program.list.title")}
          </Link>
          <Link to="/exercises" className="text-accent underline">
            {t("nav.exercises")}
          </Link>
          {dated && !planning && (
            <Link to="/program?view=plan" className="text-accent underline">
              {t("calendar.plan.again")}
            </Link>
          )}
        </div>
      </div>

      <DriveNews programId={program.id} />

      {planning ? (
        <section aria-labelledby="plan" className="flex flex-col gap-3">
          <h2 id="plan" className="lift-name text-xl">
            {t("calendar.plan.title")}
          </h2>
          {workouts && <PlanForm view={view} workouts={workouts.map((w) => w.workout)} onDone={() => show("week")} />}
          <button type="button" className="btn-secondary" onClick={() => show("week")}>
            {t("calendar.plan.cancel")}
          </button>
        </section>
      ) : dated ? (
        <div role="group" aria-label={t("calendar.views")} className="grid grid-cols-3 border border-border">
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={shown === v}
              className={`min-h-11 text-sm font-bold ${shown === v ? "bg-hot-fill text-accent-text" : "text-muted"}`}
              onClick={() => show(v)}
            >
              {t(`calendar.view.${v}`)}
            </button>
          ))}
        </div>
      ) : (
        <Link to="/program?view=plan" className="btn-secondary">
          {t("calendar.plan.open")}
        </Link>
      )}
      {!planning && shown !== "list" && (
        <CalendarView view={view} mode={shown} onStart={(id, day) => void start(id, day)} onWeekMode={() => show("week")} />
      )}
      {!planning && shown === "list" && list()}
    </section>
  );

  function list() {
    return (
      <>

      <section aria-labelledby="today" className="panel-hot flex flex-col gap-3 p-4">
        <h2 id="today" className="text-sm font-semibold">
          {t("program.today")}
        </h2>
        {today ? (
          <>
            <p className="title pr-16">
              {sessionTitle(t, today.week.position, today.session.position, today.session.name)}
            </p>
            {today.prescriptions.length === 0 ? (
              <p className="text-sm text-muted">{t("program.emptySession")}</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {today.prescriptions.map((rx) => {
                  const exercise = exercises.get(rx.exercise_id);
                  return (
                    <li key={rx.id}>
                      <span className="font-semibold first-letter:uppercase">
                        {exercise?.name ?? t("workout.unknownExercise")}
                      </span>{" "}
                      <span className="text-muted">
                        {describePrescription(rx, exercise?.load_kind ?? "external", targetOf(rx), t, i18n.language)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            <button type="button" className="btn-primary" onClick={() => void start(today.session.id)}>
              {statusOf(today.session.id) === "inProgress" ? t("program.resume") : t("program.start")}
            </button>
          </>
        ) : (
          <p className="text-muted">{t("program.finished")}</p>
        )}
      </section>

      {loaded.weeks.map(({ week, sessions }) => (
        <section key={week.id} aria-label={t("program.week", { n: week.position + 1 })} className="flex flex-col gap-1">
          <h2 className="sr-only">
            {t("program.week", { n: week.position + 1 })}
            {week.phase && ` · ${week.phase}`}
          </h2>
          <div aria-hidden="true" className="scroll-in flex items-center gap-3 pt-3 pb-2">
            <span className="chapter-number">{String(week.position + 1).padStart(2, "0")}</span>
            <span className="chapter-bar" />
            <span className="flex flex-col">
              <span className="lift-name">{t("program.weekWord")}</span>
              {week.phase && <span className="text-sm text-muted">{week.phase}</span>}
            </span>
          </div>
          <ul className="flex flex-col divide-y divide-border">
            {sessions.map(({ session }) => {
              return (
                <li key={session.id} className="flex items-center gap-3">
                  <Link
                    to={`/program/${program.id}/sessions/${session.id}`}
                    className="flex min-h-12 min-w-0 flex-1 items-center justify-between gap-2 py-3"
                  >
                    <span className="flex min-w-0 flex-col items-start gap-1.5">
                      <span className="font-semibold">
                        {dayTitle(t, session.position, session.name)}
                      </span>
                      <span className="flex items-center gap-2">
                        <StatusBadge status={statusOf(session.id)} />
                        {session.planned_on && !logs.has(session.id) && (
                          <span className="text-sm text-muted">{shortDay(session.planned_on, i18n.language)}</span>
                        )}
                      </span>
                    </span>
                    {logs.has(session.id) && <RowArrow />}
                  </Link>
                  {!logs.has(session.id) && (
                    <button
                      type="button"
                      className="btn-secondary shrink-0 text-sm"
                      aria-label={t("program.startOf", {
                        title: sessionTitle(t, week.position, session.position, session.name),
                      })}
                      onClick={() => void start(session.id)}
                    >
                      {t("program.startRow")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      </>
    );
  }
}
