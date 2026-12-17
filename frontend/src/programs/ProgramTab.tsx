import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { localDb } from "../db/local";
import { describePrescription, sessionTitle } from "./format";
import { useExerciseLookup, useProgramView, useProgramWrite } from "./hooks";
import type { SessionStatus } from "./logic";
import { type PlacedSession, startSession } from "./repo";
import { PageTitle, RowArrow } from "../shell/PageTitle";
import { useWarmSchemas } from "./warmSchemas";

const STATUS_STYLE: Record<SessionStatus, string> = {
  done: "border-text bg-text text-bg",
  modified: "border-accent text-accent",
  inProgress: "border-hot bg-hot-fill text-accent-text",
  missed: "border-danger text-danger",
  upcoming: "border-border text-muted",
};

export function StatusBadge({ status }: { status: SessionStatus }) {
  const { t } = useTranslation();
  return (
    <span className={`shrink-0 border px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[status]}`}>
      {t(`program.status.${status}`)}
    </span>
  );
}

/**
 * The Program tab: the active Program's Session of the day, ready to start, and every
 * Week with each Session's status. Everything is read from the phone, so it works offline.
 */
export function ProgramTab() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const write = useProgramWrite();
  const exercises = useExerciseLookup();
  const { isPending, view } = useProgramView("active");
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
      </section>
    );
  }

  const { loaded, today, statusOf, logs, targetOf } = view;
  const program = loaded.program;

  async function start(today: PlacedSession) {
    const open = logs.get(today.session.id);
    if (open && open.workout.finished_at === null) {
      navigate(`/workout/${open.workout.id}`);
      return;
    }
    const workout = await write(() => startSession(localDb, today.session.id, exercises, new Date()));
    navigate(`/workout/${workout.id}`);
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <div className="flex flex-col gap-1">
        <PageTitle as="p">{t("nav.program")}</PageTitle>
        <h1 className="title">{program.name}</h1>
        {program.competition_name && (
          <p className="text-sm text-muted">
            {t("program.competitionOn", {
              name: program.competition_name,
              date: program.competition_date ?? "—",
            })}
          </p>
        )}
        <div className="flex gap-4 text-sm">
          <Link to={`/program/${program.id}/edit`} className="text-accent underline">
            {t("program.edit")}
          </Link>
          <Link to="/program/list" className="text-accent underline">
            {t("program.list.title")}
          </Link>
        </div>
      </div>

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
            <button type="button" className="btn-primary" onClick={() => void start(today)}>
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
                <li key={session.id}>
                  <Link
                    to={`/program/${program.id}/sessions/${session.id}`}
                    className="flex min-h-12 items-center justify-between gap-2 py-2"
                  >
                    <span className="font-semibold">
                      {t("program.day", { n: session.position + 1 })}
                      {session.name && ` · ${session.name}`}
                    </span>
                    <span className="flex items-center gap-3">
                      <StatusBadge status={statusOf(session.id)} />
                      <RowArrow />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </section>
  );
}
