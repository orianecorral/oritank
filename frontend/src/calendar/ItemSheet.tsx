import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { PlacedSession } from "../programs/repo";
import { useExerciseLookup } from "../workouts/hooks";
import { type Calendar, type CalendarItem, addDays } from "./logic";
import { Sheet } from "./Sheet";
import { longDay, sessionName, shortDay, weekName, weekTag } from "./text";

/** What a sheet can ask the calendar to do; each closes the sheet. */
export type ItemActions = {
  /** Do it now, or say it was done on an earlier `day`. */
  start: (sessionId: string, day?: string) => void;
  move: (placed: PlacedSession, day: string) => void;
  swap: (a: PlacedSession, b: PlacedSession) => void;
  shift: (from: string, by: number) => void;
  unplan: (placed: PlacedSession) => void;
  moveActivity: (id: string, day: string) => void;
  removeEntries: (ids: string[]) => void;
};

type Props = { item: CalendarItem; title: string; calendar: Calendar; programId: string; actions: ItemActions; onClose: () => void };

/** One thing on the calendar, and every way to move it without dragging. */
export function ItemSheet({ item, title, calendar, programId, actions, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const exercises = useExerciseLookup();
  const lang = i18n.language;
  const { placed, workout, day } = item;
  const free = placed !== null && workout === null;
  const others = free
    ? [...calendar.byDay.values()].flat().filter((i) => i.status === "planned" && i.placed && i.id !== item.id).sort((a, b) => a.day.localeCompare(b.day))
    : [];
  const act = (run: () => void) => () => {
    onClose();
    run();
  };

  return (
    <Sheet title={title} subtitle={`${t(`calendar.status.${item.status}`)} · ${longDay(day, lang)}${placed ? ` · ${weekName(placed, t)}` : ""}`} onClose={onClose}>
      {placed && placed.prescriptions.length > 0 && (
        <p className="text-sm text-muted">
          {placed.prescriptions.map((rx) => exercises.get(rx.exercise_id)?.name ?? t("workout.unknownExercise")).join(" · ")}
        </p>
      )}
      {free && day < calendar.today && (
        <button type="button" className="btn-primary" onClick={act(() => actions.start(item.id, day))}>
          {t("past.doneThatDay")}
        </button>
      )}
      {free && (
        <button type="button" className={day < calendar.today ? "btn-secondary" : "btn-primary"} onClick={act(() => actions.start(item.id))}>
          {t(item.status === "missed" ? "calendar.catchUp" : "calendar.start")}
        </button>
      )}
      {workout && (
        <Link to={`/workout/${workout.id}`} className={item.status === "inProgress" ? "btn-primary" : "btn-secondary"}>
          {t(item.status === "inProgress" ? "program.resume" : "program.session.openWorkout")}
        </Link>
      )}
      {placed && (
        <Link to={`/program/${programId}/sessions/${item.id}`} className="self-start py-1 text-sm text-accent underline">
          {t("calendar.seeSession")}
        </Link>
      )}
      {workout && item.status !== "inProgress" && <p className="text-sm text-muted">{t("calendar.doneStays")}</p>}
      {item.kind === "goal" && (
        <Link to={`/program/${programId}/edit`} className="btn-secondary">
          {t("calendar.editGoal")}
        </Link>
      )}

      {(free || item.kind === "activity") && (
        <section className="flex flex-col gap-2 border-t border-border pt-3">
          <h3 className="text-sm font-semibold">{t("calendar.move")}</h3>
          <div className="grid grid-cols-2 gap-2">
            {([-1, 1] as const).map((by) => (
              <button
                key={by}
                type="button"
                className="btn-secondary text-sm"
                onClick={act(() => moveDay(addDays(day, by)))}
              >
                {t(by < 0 ? "calendar.dayEarlier" : "calendar.dayLater")}
              </button>
            ))}
          </div>
          <label className="flex items-center justify-between gap-3 text-sm">
            {t("calendar.moveTo")}
            <input
              type="date"
              className="field"
              min={calendar.weeks[0]!.monday}
              defaultValue={day}
              // A year typed digit by digit goes through 0002: only a day the calendar can reach counts.
              onChange={(e) => e.target.value >= calendar.weeks[0]!.monday && act(() => moveDay(e.target.value))()}
            />
          </label>
          {others.length > 0 && (
            <label className="flex items-center justify-between gap-3 text-sm">
              {t("calendar.swapWith")}
              <select
                className="field min-w-0 flex-1"
                value=""
                onChange={(e) => {
                  const other = others.find((o) => o.id === e.target.value)?.placed;
                  if (placed && other) act(() => actions.swap(placed, other))();
                }}
              >
                <option value="">{t("calendar.choose")}</option>
                {others.map((o) => (
                  <option key={o.id} value={o.id}>
                    {`${shortDay(o.day, lang)} · ${weekTag(o.placed!, t)} · ${sessionName(o.placed!.session, t)}`}
                  </option>
                ))}
              </select>
            </label>
          )}
        </section>
      )}

      {free && (
        <section className="flex flex-col gap-2 border-t border-border pt-3">
          <h3 className="text-sm font-semibold">{t("calendar.shiftAll")}</h3>
          <p className="text-sm text-muted">{t("calendar.shiftAllHint")}</p>
          <div className="grid grid-cols-3 gap-2">
            {[-1, 1, 7].map((by) => (
              <button
                key={by}
                type="button"
                className="btn-secondary px-2 text-sm"
                disabled={addDays(day, by) < calendar.today}
                onClick={act(() => actions.shift(day, by))}
              >
                {by === 7 ? t("calendar.plusWeek") : t("calendar.byDays", { count: by, sign: by > 0 ? "+" : "−", n: Math.abs(by) })}
              </button>
            ))}
          </div>
          <button type="button" className="min-h-11 self-start text-sm text-muted underline" onClick={act(() => actions.unplan(placed))}>
            {t("calendar.unplan")}
          </button>
        </section>
      )}
      {item.entry && (
        <button type="button" className="min-h-11 self-start text-sm text-danger" onClick={act(() => actions.removeEntries([item.id]))}>
          {t("calendar.removeActivity")}
        </button>
      )}
    </Sheet>
  );

  function moveDay(to: string) {
    if (placed) actions.move(placed, to);
    else actions.moveActivity(item.id, to);
  }
}
