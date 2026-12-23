import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { PlacedSession } from "../programs/repo";
import { sessionName, shortDay, weekName } from "./text";

type Props = {
  programId: string;
  sessions: readonly PlacedSession[];
  /** The day offered for each. */
  days: ReadonlyMap<string, string>;
  onPlace: () => void;
};

/**
 * Sessions that came after the calendar was made, such as a Week the coach just wrote. Without a
 * day they are on no Week of the calendar, so they show here, each with the day it could take.
 */
export function ToPlace({ programId, sessions, days, onPlace }: Props) {
  const { t, i18n } = useTranslation();
  const weeks = [...new Set(sessions.map((s) => s.week))];
  return (
    <section aria-labelledby="to-place" className="panel flex flex-col gap-3 border-l-4 border-l-hot p-4">
      <h2 id="to-place" className="font-semibold">
        {t("calendar.toPlace.title", { count: sessions.length })}
      </h2>
      {weeks.map((week) => {
        const own = sessions.filter((s) => s.week === week);
        return (
          <div key={week.id} className="flex flex-col">
            <h3 className="text-sm font-semibold text-muted">{weekName(own[0] as PlacedSession, t)}</h3>
            <ul className="flex flex-col divide-y divide-border">
              {own.map((s) => (
                <li key={s.session.id}>
                  <Link to={`/program/${programId}/sessions/${s.session.id}`} className="flex min-h-11 items-center justify-between gap-3 py-2">
                    <span className="min-w-0 font-semibold">{sessionName(s.session, t)}</span>
                    <span className="shrink-0 text-sm text-muted">{shortDay(days.get(s.session.id) as string, i18n.language)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <button type="button" className="btn-primary" onClick={onPlace}>
        {t("calendar.toPlace.place")}
      </button>
      <Link to="/program?view=plan" className="btn-secondary">
        {t("calendar.toPlace.other")}
      </Link>
    </section>
  );
}
