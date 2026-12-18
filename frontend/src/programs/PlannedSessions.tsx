import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { RowArrow } from "../shell/PageTitle";
import { useExerciseLookup, useProgramView } from "./hooks";
import { StatusBadge } from "./StatusBadge";

/**
 * On the Workout tab: the current Week of the active Program, one card per Session, today's
 * Session lit. A card opens the Session's own page, where its Exercises are listed and the
 * Workout starts. Renders nothing without an active Program.
 */
export function PlannedSessions() {
  const { t } = useTranslation();
  const exercises = useExerciseLookup();
  const { view } = useProgramView("active");
  if (!view) return null;
  const { loaded, today, statusOf } = view;
  const week = loaded.weeks.find((w) => w.week.id === today?.week.id);

  return (
    <section aria-labelledby="planned" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="planned" className="lift-name">
          {week ? t("program.week", { n: week.week.position + 1 }) : loaded.program.name}
        </h2>
        <Link to="/program" className="shrink-0 text-sm text-accent underline">
          {t("program.planned.all")}
        </Link>
      </div>
      {!week && <p className="text-muted">{t("program.finished")}</p>}
      {week && (
        <ul className="stagger flex flex-col gap-2">
          {week.sessions.map(({ session, prescriptions }) => {
            const next = session.id === today?.session.id;
            const names = prescriptions.map((rx) => exercises.get(rx.exercise_id)?.name ?? t("workout.unknownExercise"));
            return (
              <li key={session.id}>
                <Link
                  to={`/workout/planned/${loaded.program.id}/${session.id}`}
                  className={`flex items-center justify-between gap-3 p-4 ${next ? "panel-hot" : "panel"}`}
                >
                  <span className="flex min-w-0 flex-col items-start gap-1.5">
                    <span className="lift-name">
                      {t("program.day", { n: session.position + 1 })}
                      {session.name && ` · ${session.name}`}
                    </span>
                    <span className="line-clamp-2 text-sm text-muted">
                      {names.length === 0 ? t("program.emptySession") : names.join(" · ")}
                    </span>
                    {next && statusOf(session.id) === "upcoming" ? (
                      <span className="text-xs font-semibold">{t("program.planned.next")}</span>
                    ) : (
                      <StatusBadge status={statusOf(session.id)} />
                    )}
                  </span>
                  <RowArrow />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
