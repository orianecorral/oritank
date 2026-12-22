import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { RowArrow } from "../shell/PageTitle";
import { longDay } from "../calendar/text";
import { dayTitle } from "./format";
import { useExerciseLookup, useProgramView } from "./hooks";
import { StatusBadge } from "./StatusBadge";

/**
 * On the Workout tab: one Week of the active Program, one card per Session, today's
 * Session lit. It opens on the current Week; the arrows show the others. A card opens the Session's own page, where its Exercises are listed and the
 * Workout starts. Renders nothing without an active Program.
 */
export function PlannedSessions() {
  const { t, i18n } = useTranslation();
  const exercises = useExerciseLookup();
  /** The Week chosen with the arrows; null follows the current one. */
  const [chosen, setChosen] = useState<number | null>(null);
  const { view } = useProgramView("active");
  if (!view) return null;
  const { loaded, next: today, statusOf } = view;
  const last = loaded.weeks.length - 1;
  const current = loaded.weeks.findIndex((w) => w.week.id === today?.week.id);
  const index = Math.min(chosen ?? (current < 0 ? last : current), last);
  const week = loaded.weeks[index];
  const arrow = (to: number, label: string, path: string) => (
    <button
      type="button"
      aria-label={label}
      disabled={to < 0 || to > last}
      onClick={() => setChosen(to)}
      className="flex h-11 w-11 items-center justify-center border border-border disabled:opacity-30"
    >
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
        <path d={path} />
      </svg>
    </button>
  );

  return (
    <section aria-labelledby="planned" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="planned" className="lift-name">
          {week ? t("program.week", { n: week.week.position + 1 }) : loaded.program.name}
          {week?.week.phase && ` · ${week.week.phase}`}
        </h2>
        <Link to="/program" className="shrink-0 text-sm text-accent underline">
          {t("program.planned.all")}
        </Link>
      </div>
      {last > 0 && (
        <div className="flex justify-between">
          {arrow(index - 1, t("program.planned.previousWeek"), "M15 5l-7 7 7 7")}
          {arrow(index + 1, t("program.planned.nextWeek"), "M9 5l7 7-7 7")}
        </div>
      )}
      {!today && <p className="text-muted">{t("program.finished")}</p>}
      {week && (
        <ul key={week.week.id} className="stagger flex flex-col gap-2">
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
                      {dayTitle(t, session.position, session.name)}
                    </span>
                    {session.planned_on && !view.logs.has(session.id) && (
                      <span className="text-sm font-semibold first-letter:uppercase">
                        {session.planned_on === view.today ? t("calendar.today") : longDay(session.planned_on, i18n.language)}
                      </span>
                    )}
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
