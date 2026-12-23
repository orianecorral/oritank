import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { useCalendar, useItemTitle } from "../calendar/hooks";
import { type Calendar, type CalendarItem, addDays, mondayOf } from "../calendar/logic";
import { dayNumber, longDay, sessionName, weekName, weekdayShort } from "../calendar/text";
import { localDb } from "../db/local";
import { RowArrow } from "../shell/PageTitle";
import { describePrescription } from "./format";
import { type ProgramView, useExerciseLookup, useProgramWrite } from "./hooks";
import { isDated } from "./logic";
import { type PlacedSession, startSession } from "./repo";
import { StatusBadge } from "./StatusBadge";

/**
 * The top of the Workout tab: what is there to do today, in one card. The strip above it is this
 * week, day by day, or the Week's Sessions in a Program without days; a tap shows another one.
 * The rest of the Program is on its own tab.
 */
export function TodayPlan({ view }: { view: ProgramView }) {
  const calendar = useCalendar(view);
  if (!isDated(view.sessions.map((s) => s.session))) return <BySession view={view} />;
  return calendar && <ByDay view={view} calendar={calendar} />;
}

type Mark = "done" | "planned" | "missed" | null;
type Cell = { id: string; top: string; main: string; label: string; mark: Mark; now: boolean };

const MARKS: Record<Exclude<Mark, null>, string> = {
  done: "bg-text",
  planned: "bg-hot",
  missed: "border border-text/50",
};

function Strip({ label, cells, shown, onShow }: { label: string; cells: Cell[]; shown: string | undefined; onShow: (id: string) => void }) {
  return (
    <div role="group" aria-label={label} className="flex border border-border">
      {cells.map((cell) => (
        <button
          key={cell.id}
          type="button"
          aria-label={cell.label}
          aria-pressed={cell.id === shown}
          className={`flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 border-l border-border first:border-l-0 ${cell.id === shown ? "bg-text/12" : ""}`}
          onClick={() => onShow(cell.id)}
        >
          <span className={`text-xs ${cell.now ? "font-bold text-accent" : "text-muted"}`}>{cell.top}</span>
          <span className="figure text-xl leading-none">{cell.main}</span>
          <span aria-hidden="true" className={`h-1.5 w-5 ${cell.mark ? MARKS[cell.mark] : ""}`} />
        </button>
      ))}
    </div>
  );
}

const markOf = (items: readonly CalendarItem[]): Mark => {
  if (items.some((i) => i.status === "planned" || i.status === "inProgress")) return "planned";
  if (items.some((i) => i.workout)) return "done";
  return items.some((i) => i.status === "missed") ? "missed" : items.length > 0 ? "planned" : null;
};

function ByDay({ view, calendar }: { view: ProgramView; calendar: Calendar }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { today } = calendar;
  const [chosen, setChosen] = useState<string | null>(null);
  const titleOf = useItemTitle(view.loaded.program.competition_name);
  const day = chosen ?? today;
  const itemsOn = (d: string) => calendar.byDay.get(d) ?? [];
  const items = itemsOn(day);
  const title = day === today ? t("today.today") : longDay(day, lang);
  const next = view.next;
  /** The last Session has no day yet: the Program goes on. */
  const waiting = calendar.undated.includes(view.sessions.at(-1) as PlacedSession);
  const cells = Array.from({ length: 7 }, (_, i) => addDays(mondayOf(today), i)).map((d): Cell => {
    const names = itemsOn(d).map(titleOf);
    return {
      id: d,
      top: weekdayShort(d, lang),
      main: String(dayNumber(d)),
      label: `${longDay(d, lang)} : ${names.length > 0 ? names.join(", ") : t("today.rest")}`,
      mark: markOf(itemsOn(d)),
      now: d === today,
    };
  });

  return (
    <section aria-label={t("today.week")} className="flex flex-col gap-3">
      <Strip label={t("today.days")} cells={cells} shown={day} onShow={setChosen} />
      {items.map((item) =>
        item.placed ? (
          <SessionCard key={item.id} view={view} placed={item.placed} eyebrow={title} hot={day === today} />
        ) : (
          <Other key={item.id} eyebrow={title} title={titleOf(item)} to={item.workout && `/workout/${item.workout.id}`} />
        ),
      )}
      {items.length === 0 && (
        <div className="panel flex flex-col gap-1 p-4">
          <p className="text-sm font-semibold text-muted first-letter:uppercase">{title}</p>
          <p className="title">{t("today.rest")}</p>
        </div>
      )}
      {!next && !waiting && <p className="text-muted">{t("program.finished")}</p>}
      {!next && waiting && (
        <Link to="/program" className="panel flex items-center justify-between gap-3 border-l-4 border-l-hot p-4">
          <span className="font-semibold">{t("calendar.toPlace.title", { count: calendar.undated.length })}</span>
          <RowArrow />
        </Link>
      )}
      {next?.session.planned_on && next.session.planned_on > today && day === today && (
        <Link to={plannedPage(view, next)} className="flex items-center justify-between gap-3 border-b border-border py-3">
          <span className="min-w-0">
            <span className="block text-sm text-muted">
              {t("today.nextOn", { date: next.session.planned_on === addDays(today, 1) ? t("today.tomorrow") : longDay(next.session.planned_on, lang) })}
            </span>
            <span className="font-semibold">{sessionName(next.session, t)}</span>
          </span>
          <RowArrow />
        </Link>
      )}
    </section>
  );
}

/** A Program without days: its current Week, Session by Session, the next one shown first. */
function BySession({ view }: { view: ProgramView }) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<string | null>(null);
  const { loaded, next, sessions, statusOf } = view;
  const week = loaded.weeks.find((w) => w.week.id === next?.week.id) ?? loaded.weeks.at(-1);
  const shown = week?.sessions.find((s) => s.session.id === chosen)?.session.id ?? next?.session.id;
  const placed = sessions.find((s) => s.session.id === shown);
  const MARK: Partial<Record<ReturnType<typeof statusOf>, Mark>> = { done: "done", modified: "done", missed: "missed" };
  const cells = (week?.sessions ?? []).map(({ session }): Cell => ({
    id: session.id,
    top: t("today.session"),
    main: String(session.position + 1),
    label: sessionName(session, t),
    mark: MARK[statusOf(session.id)] ?? "planned",
    now: session.id === next?.session.id,
  }));
  return (
    <section aria-label={t("today.week")} className="flex flex-col gap-3">
      {!next && <p className="text-muted">{t("program.finished")}</p>}
      {next && cells.length > 1 && <Strip label={weekName(next, t)} cells={cells} shown={shown} onShow={setChosen} />}
      {placed && <SessionCard view={view} placed={placed} eyebrow={placed === next ? t("program.planned.next") : null} hot={placed === next} />}
    </section>
  );
}

const plannedPage = (view: ProgramView, placed: PlacedSession) => `/workout/planned/${view.loaded.program.id}/${placed.session.id}`;

/** One Session: its Exercises as prescribed and the button that starts it. */
function SessionCard({ view, placed, eyebrow, hot }: { view: ProgramView; placed: PlacedSession; eyebrow: string | null; hot: boolean }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const write = useProgramWrite();
  const exercises = useExerciseLookup();
  const { session, prescriptions } = placed;
  const log = view.logs.get(session.id);

  async function start() {
    const workout = await write(() => startSession(localDb, session.id, exercises, new Date()));
    navigate(`/workout/${workout.id}`);
  }

  let action: ReactNode;
  if (!log) {
    action = (
      <button type="button" className={hot ? "btn-primary" : "btn-secondary"} onClick={() => void start()}>
        {t("calendar.start")}
      </button>
    );
  } else {
    action = (
      <Link to={`/workout/${log.workout.id}`} className={log.workout.finished_at === null ? "btn-primary" : "btn-secondary"}>
        {t(log.workout.finished_at === null ? "program.resume" : "today.see")}
      </Link>
    );
  }

  return (
    <article aria-label={sessionName(session, t)} className={`flex flex-col gap-3 p-4 ${hot && log?.workout.finished_at == null ? "panel-hot" : "panel"}`}>
      <div className="flex flex-col items-start gap-1.5">
        <p className="text-sm font-semibold text-muted first-letter:uppercase">{[eyebrow, weekName(placed, t)].filter(Boolean).join(" · ")}</p>
        <h2 className="title">{sessionName(session, t)}</h2>
        {log && <StatusBadge status={view.statusOf(session.id)} />}
      </div>
      {prescriptions.length === 0 ? (
        <p className="text-sm text-muted">{t("program.emptySession")}</p>
      ) : (
        <ul className="flex flex-col gap-1.5 text-sm">
          {prescriptions.map((rx) => {
            const exercise = exercises.get(rx.exercise_id);
            return (
              <li key={rx.id} className="flex flex-wrap justify-between gap-x-3">
                <span className="font-semibold first-letter:uppercase">{exercise?.name ?? t("workout.unknownExercise")}</span>
                <span className="text-muted">{describePrescription(rx, exercise?.load_kind ?? "external", view.targetOf(rx), t, i18n.language)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {action}
      {!log && (
        <Link to={plannedPage(view, placed)} className="self-center py-1 text-sm underline">
          {t("today.details")}
        </Link>
      )}
    </article>
  );
}

/** A Workout started on its own, an activity or the Competition. */
function Other({ eyebrow, title, to }: { eyebrow: string; title: string; to: string | null }) {
  const body = (
    <span className="min-w-0">
      <span className="block text-sm font-semibold text-muted first-letter:uppercase">{eyebrow}</span>
      <span className="lift-name">{title}</span>
    </span>
  );
  const look = "panel flex items-center justify-between gap-3 p-4";
  if (!to) return <div className={look}>{body}</div>;
  return (
    <Link to={to} className={look}>
      {body}
      <RowArrow />
    </Link>
  );
}
