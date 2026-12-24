import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router";
import { Sheet } from "../calendar/Sheet";
import { longDay, shortDay } from "../calendar/text";
import { localDb } from "../db/local";
import { sleepText } from "../health/format";
import { useHealthDays } from "../health/hooks";
import { Card } from "../progress/ProgressTab";
import { ConfirmButton } from "../workouts/ConfirmButton";
import { useLogWrite, useWorkoutList } from "../workouts/hooks";
import { localDate } from "../workouts/logic";
import { nextText } from "./CycleRow";
import { useCycle } from "./hooks";
import { byPart, cycleLengths, cycleState, inOrder, type Problem, problemWith } from "./logic";
import { PasteSheet } from "./PasteSheet";
import { deletePeriods, savePeriod } from "./repo";
import type { Period } from "./types";

/** The menstrual cycle: where it stands, one tap to note a period, past ones, and training next to it. */
export function CyclePage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const write = useLogWrite();
  const cycle = useCycle();
  const [today] = useState(() => localDate(new Date()));
  const [day, setDay] = useState(today);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [editing, setEditing] = useState<Period | "new" | null>(null);
  const [pasting, setPasting] = useState(false);
  if (!cycle) return <p className="pt-4 text-muted">{t("common.loading")}</p>;
  if (!cycle.on) return <Navigate to="/settings" replace />;
  const { periods } = cycle;
  const state = cycleState(periods, today);
  const lengths = cycleLengths(periods);
  const { open } = state;

  async function note() {
    const dates = open ? { start_on: open.start_on, end_on: day } : { start_on: day, end_on: null };
    const wrong = problemWith(periods, dates.start_on, dates.end_on, today, open?.id);
    setProblem(wrong);
    if (!wrong) await write(() => savePeriod(localDb, dates, new Date(), open?.id));
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <Link to="/workout" className="text-sm text-muted">
        {t("workout.back")}
      </Link>
      <h1 className="title">{t("cycle.title")}</h1>

      <div className="panel flex flex-col gap-3 p-4">
        {state.day !== null && (
          <p className="flex items-baseline gap-2">
            <span className="text-sm">{t("cycle.dayWord")}</span>
            <span className="figure text-5xl leading-none">{state.day}</span>
            {state.usual !== null && <span className="text-sm text-muted">{t("cycle.ofUsual", { n: state.usual })}</span>}
          </p>
        )}
        {state.day === null && <p className="text-sm">{state.last ? t("cycle.old", { date: longDay(state.last.start_on, lang) }) : t("cycle.first")}</p>}
        {state.next && (
          <p className="text-sm">
            {nextText(state.next, "cycle.nextLong", t, lang)} <span className="text-muted">{t("cycle.estimate")}</span>
          </p>
        )}
        <label className="flex items-center justify-between gap-3 text-sm font-medium">
          {t(open ? "cycle.lastDay" : "cycle.firstDay")}
          <input type="date" className="field" max={today} value={day} onChange={(e) => setDay(e.target.value)} />
        </label>
        {problem && <Wrong problem={problem} />}
        <button type="button" className="btn-primary" onClick={() => void note()}>
          {t(open ? "cycle.noteEnd" : "cycle.noteStart")}
        </button>
      </div>

      {lengths.size > 0 && <Parts periods={periods} />}

      <Card title={t("cycle.past")}>
        {periods.length === 0 && <p className="text-sm text-muted">{t("cycle.pastHint")}</p>}
        <ul className="flex flex-col">
          {inOrder(periods)
            .reverse()
            .map((p) => {
              const length = lengths.get(p.id);
              return (
                <li key={p.id} className="border-t border-border first:border-t-0">
                  <button type="button" className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left text-sm" onClick={() => setEditing(p)}>
                    <span className="font-semibold">
                      {p.end_on ? t("cycle.fromTo", { from: shortDay(p.start_on, lang), to: shortDay(p.end_on, lang) }) : t("cycle.from", { from: shortDay(p.start_on, lang) })}
                    </span>
                    {length !== undefined && <span className="shrink-0 text-muted">{t("cycle.length", { count: length })}</span>}
                  </button>
                </li>
              );
            })}
        </ul>
        <button type="button" className="btn-secondary" onClick={() => setEditing("new")}>
          {t("cycle.addPast")}
        </button>
        <button type="button" className="btn-secondary" onClick={() => setPasting(true)}>
          {t("cycle.paste")}
        </button>
      </Card>
      {pasting && <PasteSheet periods={periods} today={today} onClose={() => setPasting(false)} />}
      {editing && <PeriodSheet key={editing === "new" ? "new" : editing.id} period={editing === "new" ? null : editing} periods={periods} today={today} onClose={() => setEditing(null)} />}
    </section>
  );
}

function Wrong({ problem }: { problem: Problem }) {
  const { t } = useTranslation();
  return (
    <p role="alert" className="text-sm text-danger">
      {t(`cycle.problem.${problem}`)}
    </p>
  );
}

/** Correct a period, or add past ones: it stays open after each, for a whole history in one go. */
function PeriodSheet({ period, periods, today, onClose }: { period: Period | null; periods: readonly Period[]; today: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const write = useLogWrite();
  const [start, setStart] = useState(period?.start_on ?? "");
  const [end, setEnd] = useState(period?.end_on ?? "");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  async function save() {
    const wrong = problemWith(periods, start, end || null, today, period?.id);
    setProblem(wrong);
    setAdded(null);
    if (wrong) return;
    await write(() => savePeriod(localDb, { start_on: start, end_on: end || null }, new Date(), period?.id));
    if (period) return onClose();
    setAdded(start);
    setStart("");
    setEnd("");
  }

  return (
    <Sheet title={t(period ? "cycle.edit" : "cycle.addPast")} subtitle={period ? undefined : t("cycle.addHint")} onClose={onClose}>
      <label className="flex items-center justify-between gap-3 text-sm font-medium">
        {t("cycle.firstDay")}
        <input type="date" className="field" max={today} value={start} onChange={(e) => setStart(e.target.value)} />
      </label>
      <label className="flex items-center justify-between gap-3 text-sm font-medium">
        {t("cycle.lastDayOptional")}
        <input type="date" className="field" min={start || undefined} max={today} value={end} onChange={(e) => setEnd(e.target.value)} />
      </label>
      {problem && <Wrong problem={problem} />}
      {added && (
        <p role="status" className="text-sm font-semibold">
          {t("cycle.added", { date: longDay(added, i18n.language) })}
        </p>
      )}
      <button type="button" className="btn-primary" onClick={() => void save()}>
        {t(period ? "cycle.save" : "cycle.add")}
      </button>
      {period && (
        <ConfirmButton
          className="btn-secondary"
          label={t("cycle.delete")}
          confirmLabel={t("cycle.confirmDelete")}
          onConfirm={() => void write(() => deletePeriods(localDb, new Date(), period.id)).then(onClose)}
        />
      )}
    </Sheet>
  );
}

/** What was logged and measured in each week of the cycle: facts side by side, no advice. */
function Parts({ periods }: { periods: readonly Period[] }) {
  const { t, i18n } = useTranslation();
  const workouts = useWorkoutList().data;
  const health = useHealthDays().data;
  if (!workouts || !health) return null;
  const parts = byPart(periods, workouts.filter((w) => w.workout.finished_at !== null).map((w) => localDate(new Date(w.workout.started_at))), health);
  const watch = parts.some((p) => p.sleep_s !== null || p.resting_bpm !== null);
  if (!watch && parts.every((p) => p.workouts === 0)) return null;
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 });
  return (
    <Card title={t("cycle.parts")}>
      <table className="w-full text-right">
        <thead>
          <tr className="text-xs text-muted">
            <th scope="col" className="pb-2 text-left font-normal">
              {t("cycle.days")}
            </th>
            <th scope="col" className="pb-2 pl-2 font-normal">
              {t("cycle.workouts")}
            </th>
            {watch && (
              <>
                <th scope="col" className="pb-2 pl-2 font-normal">
                  {t("health.column.sleep_s")}
                </th>
                <th scope="col" className="pb-2 pl-2 font-normal">
                  {t("health.column.resting_bpm")}
                </th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {parts.map((p) => (
            <tr key={p.from} className="h-11 border-t border-border">
              <th scope="row" className="text-left text-sm font-semibold">
                {p.from === 22 ? t("cycle.partLast", { from: p.from }) : t("cycle.part", { from: p.from, to: p.from + 6 })}
              </th>
              <td className="figure pl-2 text-xl leading-none">{p.workouts}</td>
              {watch && (
                <>
                  <td className="figure pl-2 text-xl leading-none whitespace-nowrap">{p.sleep_s === null ? "—" : sleepText(p.sleep_s, t)}</td>
                  <td className="figure pl-2 text-xl leading-none">{p.resting_bpm === null ? "—" : number.format(p.resting_bpm)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted">{t("cycle.partsHint")}</p>
    </Card>
  );
}
