import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { localDb } from "../db/local";
import { sessionTitle } from "../programs/format";
import { type ProgramView, useProgramWrite } from "../programs/hooks";
import { setPlannedDays } from "../programs/repo";
import type { Workout } from "../workouts/types";
import { addDays, daysBetween, planDays, usualWeekdays } from "./logic";
import { longDay, weekdayShort } from "./text";

type Props = { view: ProgramView; workouts: readonly Workout[]; onDone: () => void };

const A_MONDAY = "2024-01-01";

/**
 * Put a Program on the calendar: which Session comes next, from what day, on which weekdays. It
 * shows where that ends before anything is saved. Sessions before the next one are left out, so
 * a Program already under way starts from where the Athlete is.
 */
export function PlanForm({ view, workouts, onDone }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const write = useProgramWrite();
  const { sessions, logs, today, loaded } = view;
  const open = sessions.filter((s) => !logs.has(s.session.id));
  const [nextId, setNextId] = useState(view.next?.session.id ?? open[0]?.session.id ?? "");
  const [start, setStart] = useState(today);
  const [weekdays, setWeekdays] = useState(() => usualWeekdays(sessions, workouts, today));

  const plan = useMemo(() => {
    const at = sessions.findIndex((s) => s.session.id === nextId);
    return planDays(
      sessions.slice(Math.max(at, 0)).filter((s) => !logs.has(s.session.id)),
      start,
      weekdays,
    );
  }, [sessions, logs, nextId, start, weekdays]);
  const last = [...plan.values()].sort().at(-1);
  const goal = loaded.program.competition_date;
  const late = goal ? [...plan.values()].filter((d) => d >= goal).length : 0;
  const dated = sessions.some((s) => s.session.planned_on !== null);

  if (open.length === 0) return <p className="text-muted">{t("program.finished")}</p>;

  async function save(days: Map<string, string | null>) {
    await write(() => setPlannedDays(localDb, days, new Date()));
    onDone();
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        // Sessions left out lose the day they may have had.
        void save(new Map(open.map((s) => [s.session.id, plan.get(s.session.id) ?? null])));
      }}
    >
      <label className="flex flex-col gap-1 text-sm font-semibold">
        {t("calendar.plan.next")}
        <select className="field font-normal" value={nextId} onChange={(e) => setNextId(e.target.value)}>
          {open.map((s) => (
            <option key={s.session.id} value={s.session.id}>
              {sessionTitle(t, s.week.position, s.session.position, s.session.name)}
            </option>
          ))}
        </select>
        <span className="font-normal text-muted">{t("calendar.plan.nextHint")}</span>
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        {t("calendar.plan.from")}
        <input type="date" className="field font-normal" min={today} value={start} onChange={(e) => setStart(e.target.value >= today ? e.target.value : today)} />
      </label>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-semibold">{t("calendar.plan.weekdays")}</legend>
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: 7 }, (_, d) => {
            const on = weekdays.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                className={`min-h-12 border text-sm font-bold ${on ? "border-transparent bg-hot-fill text-accent-text" : "border-border bg-surface text-muted"}`}
                onClick={() => setWeekdays(on ? weekdays.filter((w) => w !== d) : [...weekdays, d].sort((a, b) => a - b))}
              >
                {weekdayShort(addDays(A_MONDAY, d), lang)}
              </button>
            );
          })}
        </div>
      </fieldset>
      <p role="status" className="panel p-3 text-sm">
        {last === undefined ? (
          t("calendar.plan.noDays")
        ) : (
          <>
            {t("calendar.plan.result", { count: plan.size, date: longDay(last, lang) })}{" "}
            {goal &&
              (late > 0 ? (
                <strong className="text-danger">{t("calendar.plan.late", { count: late })}</strong>
              ) : (
                t("calendar.plan.before", { count: daysBetween(last, goal) })
              ))}
          </>
        )}
      </p>
      <button type="submit" className="btn-primary" disabled={last === undefined}>
        {t("calendar.plan.save")}
      </button>
      <p className="text-sm text-muted">{t("calendar.plan.promise")}</p>
      {dated && (
        <button
          type="button"
          className="min-h-11 self-start text-sm text-muted underline"
          onClick={() => void save(new Map(sessions.map((s) => [s.session.id, null])))}
        >
          {t("calendar.plan.clear")}
        </button>
      )}
    </form>
  );
}
