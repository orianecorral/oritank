import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { localDb } from "../db/local";
import { type ProgramView, useProgramWrite } from "../programs/hooks";
import { type PlacedSession, setPlannedDays } from "../programs/repo";
import { useWorkoutList } from "../workouts/hooks";
import { startWorkout } from "../workouts/repo";
import "./calendar.css";
import { DaySheet } from "./DaySheet";
import { useCalendar, useItemTitle } from "./hooks";
import { ItemSheet } from "./ItemSheet";
import { type Calendar, type CalendarItem, type DayChanges, addDays, mondayOf, moveTo, planNext, shiftFrom, warningFor } from "./logic";
import { shake, useCalendarMotion } from "./motion";
import { Rack } from "./Rack";
import { ToPlace } from "./ToPlace";
import * as repo from "./repo";
import { countdown, longDay, sessionName, shortDay, weekRange } from "./text";
import { Wall } from "./Wall";

const TOAST_MS = 9000;

type Props = {
  view: ProgramView;
  mode: "week" | "wall";
  /** Start or resume a Session. */
  onStart: (sessionId: string, day?: string) => void;
  /** Show the rack (the wall's Weeks lead to it). */
  onWeekMode: () => void;
};

export function CalendarView(props: Props) {
  const { t } = useTranslation();
  const calendar = useCalendar(props.view);
  if (!calendar) return <p className="text-muted">{t("common.loading")}</p>;
  return <Loaded {...props} calendar={calendar} />;
}

type Toast = { text: string; warning: string | null; undo: (() => Promise<unknown>) | null };

/**
 * The Program on real days, as a rack (one Week) or a wall (all of them). Moving a Session only
 * changes its day. The calendar points out what looks wrong and always offers to undo; it never
 * moves anything by itself.
 */
function Loaded({ view, mode, calendar, onStart, onWeekMode }: Props & { calendar: Calendar }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const navigate = useNavigate();
  const write = useProgramWrite();
  const { today } = calendar;
  const workouts = useWorkoutList().data;
  const toPlace = planNext(view.sessions, view.logs, (workouts ?? []).map((w) => w.workout), today);
  const goal = view.loaded.program.competition_date;
  const titleOf = useItemTitle(view.loaded.program.competition_name);
  const [monday, setMonday] = useState<string | null>(null);
  const [open, setOpen] = useState<{ item: string } | { day: string } | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(id);
  }, [toast]);

  const items = [...calendar.byDay.values()].flat();
  const week = calendar.weeks.find((w) => w.monday === (monday ?? mondayOf(today))) ?? calendar.weeks[0]!;
  const index = calendar.weeks.indexOf(week);
  const count = countdown(today, goal, t);
  const signature = items.map((i) => i.id + i.day).join() + calendar.undated.map((s) => s.session.id).join();
  const { root, remember } = useCalendarMotion(signature, { grab, drop, week: setMonday });

  // --- changes: each says what it did, what to watch, and how to undo it ---

  function change(changes: DayChanges, text: string, hint: string | null = null): Promise<void> {
    const warning = warningFor(view.sessions, view.logs, calendar, changes, goal);
    return write(() => setPlannedDays(localDb, changes, new Date())).then((before) => {
      setToast({
        text,
        // On a day gone by there is one thing to do: say it was done.
        warning: hint ?? (warning && say(warning)),
        undo: () => {
          remember();
          return write(() => setPlannedDays(localDb, before, new Date()));
        },
      });
    });
  }

  function say(warning: NonNullable<ReturnType<typeof warningFor>>): string {
    if (warning.kind === "heavy") return t("calendar.warning.heavy", { name: sessionName(warning.other.session, t) });
    if (warning.kind === "afterGoal") return t("calendar.warning.afterGoal", { count: warning.count });
    return t(`calendar.warning.${warning.kind}`);
  }

  function move(placed: PlacedSession, day: string): Promise<void> {
    const { changes, swapped } = moveTo(calendar, placed, day);
    return change(
      changes,
      swapped
        ? t("calendar.swapped", { a: sessionName(placed.session, t), b: sessionName(swapped.session, t) })
        : t("calendar.moved", { name: sessionName(placed.session, t), date: longDay(day, lang) }),
      day < today ? t("past.tapToLog") : null,
    );
  }

  function shift(from: string, by: number): Promise<void> {
    const changes = shiftFrom(view.sessions, view.logs, from, by);
    return change(changes, t("calendar.shifted", { count: changes.size }));
  }

  /** Give the Sessions that just came the days shown, and go to the first one. */
  function place() {
    const first = [...toPlace.days.values()].sort()[0] as string;
    fromSheet(first, () => change(toPlace.days, t("calendar.toPlace.done", { count: toPlace.days.size })));
  }

  async function moveActivity(id: string, day: string) {
    const from = items.find((i) => i.id === id)?.day;
    await write(() => repo.moveEntry(localDb, id, day, new Date()));
    if (from) {
      setToast({
        text: t("calendar.activityMoved", { date: longDay(day, lang) }),
        warning: null,
        undo: () => write(() => repo.moveEntry(localDb, id, from, new Date())),
      });
    }
  }

  /** After a change from a sheet: show the Week it happened in, sliding things to their place. */
  function fromSheet(day: string, run: () => Promise<unknown>) {
    setMonday(mondayOf(day));
    remember();
    void run();
  }

  // --- dragging ---

  function refuse(id: string, text: string) {
    setToast({ text, warning: null, undo: null });
    shake(root.current, id);
  }

  function grab(id: string): boolean {
    if (calendar.undated.some((s) => s.session.id === id)) return true;
    const item = items.find((i) => i.id === id);
    if (!item) return false;
    if (item.kind === "goal") refuse(id, t("calendar.refused.goal"));
    else if (item.workout) refuse(id, t("calendar.refused.done"));
    else {
      setToast(null);
      return true;
    }
    return false;
  }

  function drop(id: string, day: string): Promise<unknown> | null {
    const item = items.find((i) => i.id === id);
    if (item?.day === day) return null;
    if (item?.entry) return moveActivity(id, day);
    const placed = view.sessions.find((s) => s.session.id === id);
    return placed ? move(placed, day) : null;
  }

  // --- what is shown ---

  const opened = open && "item" in open ? items.find((i) => i.id === open.item) : undefined;
  const close = () => setOpen(null);
  const showItem = (item: CalendarItem) => setOpen({ item: item.id });
  const next = view.next;
  const nextOpen = next !== null && view.statusOf(next.session.id) === "inProgress";
  const program = view.loaded;
  const current = calendar.weeks.find((w) => w.monday === mondayOf(today))?.number ?? null;

  return (
    <div ref={root} className="cal flex flex-col gap-3">
      {toPlace.sessions.length > 0 && (
        <ToPlace programId={view.loaded.program.id} sessions={toPlace.sessions} days={toPlace.days} onPlace={place} />
      )}
      <div className="flex items-center justify-between gap-2">
        {mode === "week" && (
          <Arrow label={t("program.planned.previousWeek")} path="M15 5l-7 7 7 7" to={calendar.weeks[index - 1]?.monday} onWeek={setMonday} />
        )}
        <div className={`min-w-0 flex-1 ${mode === "week" ? "text-center" : ""}`}>
          <h2 className="lift-name text-2xl">
            {mode === "wall"
              ? t("calendar.wholeProgram")
              : week.number === null
                ? t("calendar.noProgramWeek")
                : t("program.week", { n: week.number })}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {mode === "wall"
              ? current !== null && t("calendar.youAreHere", { n: current, total: program.weeks.at(-1)!.week.position + 1 })
              : [week.phase, weekRange(week.monday, addDays(week.monday, 6), lang)].filter(Boolean).join(" · ")}
          </p>
        </div>
        {mode === "week" && (
          <Arrow label={t("program.planned.nextWeek")} path="M9 5l7 7-7 7" to={calendar.weeks[index + 1]?.monday} onWeek={setMonday} />
        )}
        {count && goal && (
          <p className="shrink-0 text-right">
            <span className="figure block text-4xl leading-[0.8] text-accent">{count}</span>
            <span className="mt-1.5 block max-w-28 truncate text-xs text-muted">
              {shortDay(goal, lang)}
            </span>
          </p>
        )}
      </div>

      {mode === "week" && (
        <>
          <Rack calendar={calendar} week={week} titleOf={titleOf} onOpen={showItem} onDay={(day) => setOpen({ day })} onWeek={setMonday} />
          {week.monday !== mondayOf(today) && (
            <button type="button" className="min-h-11 self-center px-3 text-sm text-accent underline" onClick={() => setMonday(null)}>
              {t("calendar.backToToday")}
            </button>
          )}
        </>
      )}
      {mode === "wall" && (
        <Wall
          calendar={calendar}
          titleOf={titleOf}
          onOpen={showItem}
          onDay={(day) => setOpen({ day })}
          onWeek={(m) => {
            setMonday(m);
            onWeekMode();
          }}
        />
      )}

      {calendar.undated.length > 0 && (
        <details className="panel p-3">
          <summary className="min-h-6 text-sm font-semibold">{t("calendar.undated", { count: calendar.undated.length })}</summary>
          <p className="py-2 text-sm text-muted">{t("calendar.undatedHint")}</p>
          <ul className="flex flex-wrap gap-2">
            {calendar.undated.map((s) => (
              <li key={s.session.id}>
                <span data-item={s.session.id} data-look="chip" className="flex min-h-11 cursor-grab items-center border border-border bg-surface px-3 text-sm font-semibold">
                  {t("calendar.weekShort", { n: s.week.position + 1 })} · {sessionName(s.session, t)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {next && (
        <button type="button" className="btn-primary min-h-14 text-lg" onClick={() => onStart(next.session.id)}>
          {t(nextOpen ? "calendar.resumeNamed" : "calendar.startNamed", { name: sessionName(next.session, t) })}
        </button>
      )}

      {opened && (
        <ItemSheet
          item={opened}
          title={titleOf(opened)}
          calendar={calendar}
          programId={program.program.id}
          onClose={close}
          actions={{
            start: onStart,
            move: (placed, day) => fromSheet(day, () => move(placed, day)),
            swap: (a, b) =>
              fromSheet(b.session.planned_on!, () =>
                change(
                  new Map([
                    [a.session.id, b.session.planned_on],
                    // A missed Session cannot send the other into the past: it takes today.
                    [b.session.id, a.session.planned_on! < today ? today : a.session.planned_on],
                  ]),
                  t("calendar.swapped", { a: sessionName(a.session, t), b: sessionName(b.session, t) }),
                ),
              ),
            shift: (from, by) => fromSheet(addDays(from, by), () => shift(from, by)),
            unplan: (placed) => void change(new Map([[placed.session.id, null]]), t("calendar.unplanned", { name: sessionName(placed.session, t) })),
            moveActivity: (id, day) => fromSheet(day, () => moveActivity(id, day)),
            removeEntries,
          }}
        />
      )}
      {open && "day" in open && (
        <DaySheet
          key={open.day}
          day={open.day}
          calendar={calendar}
          onClose={close}
          actions={{
            log: onStart,
            startFree: (day) => void write(() => startWorkout(localDb, new Date(), day)).then((w) => navigate(`/workout/${w.id}`)),
            move: (placed, day) => fromSheet(day, () => move(placed, day)),
            addActivity: (day, title) => void write(() => repo.addActivity(localDb, day, title, new Date())),
            markOff: async (from, to, reason) => void (await write(() => repo.markOff(localDb, from, to, reason, new Date()))),
            removeEntries,
            shift: (from, by) => fromSheet(addDays(from, by), () => shift(from, by)),
          }}
        />
      )}

      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--bottom-bar)+env(safe-area-inset-bottom)+0.75rem)] z-20 mx-auto max-w-xl px-3">
        {toast && (
          <div className="unfold pointer-events-auto flex items-center justify-between gap-3 border-l-4 border-hot bg-[#0b0a0a] px-3 py-2 text-sm text-white shadow-xl dark:bg-[#2a2323]">
            <span>
              {toast.text}
              {toast.warning && <span className="block text-[#ff9b8f]">{toast.warning}</span>}
            </span>
            {toast.undo && (
              <button
                type="button"
                className="min-h-11 shrink-0 px-2 font-bold underline"
                onClick={() => {
                  void toast.undo!();
                  setToast(null);
                }}
              >
                {t("calendar.undo")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );

  function removeEntries(ids: string[]) {
    void write(() => repo.removeEntries(localDb, ids, new Date()));
  }
}

function Arrow({ label, path, to, onWeek }: { label: string; path: string; to: string | undefined; onWeek: (monday: string) => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={to === undefined}
      onClick={() => to && onWeek(to)}
      className="flex h-11 w-11 shrink-0 items-center justify-center border border-border disabled:opacity-30"
    >
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
        <path d={path} />
      </svg>
    </button>
  );
}
