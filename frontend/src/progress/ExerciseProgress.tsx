import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { CatalogExercise } from "../catalog/types";
import { describeSet, formatNumber } from "../workouts/format";
import { LineChart } from "./charts";
import { dayOf, showDate, showLoad } from "./format";
import { useProgress } from "./hooks";
import { DEFAULT_RANGE, e1rmCurve, exerciseHistory, pastSets, type Range, rangeStart, repMaxTable } from "./logic";
import { RangePicker } from "./RangePicker";

type Scale = "total" | "load";

/**
 * The Progress section of an Exercise Sheet: the e1RM curve (total mass ⇄ added load) with PRs
 * marked, the 1–10 rep-max table (Training vs Competition) and the list of past sets, where
 * Uncounted Sets are greyed out.
 */
export function ExerciseProgress({ exercise }: { exercise: CatalogExercise }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const [range, setRange] = useState<Range>(DEFAULT_RANGE);
  const [scale, setScale] = useState<Scale>("load");
  const progress = useProgress();
  const data = progress.data?.data;
  const kind = exercise.load_kind;

  const view = useMemo(() => {
    if (!data) return null;
    const start = rangeStart(range, new Date());
    const history = exerciseHistory(exercise, data);
    return { curve: e1rmCurve(exercise, history, start), table: repMaxTable(exercise, history), past: pastSets(exercise, data, start) };
  }, [data, exercise, range]);

  if (!view) return <p className="text-muted">{t("common.loading")}</p>;
  const toggles = kind !== "external" && kind !== "timed";
  const scaleName = (s: Scale) => t(`progress.sheet.scale.${s}`);
  const kgOf = (n: number) =>
    scale === "total" ? t("progress.kg", { value: formatNumber(Math.round(n * 10) / 10, language) }) : showLoad(kind, n, t, language);

  return (
    <div className="flex flex-col gap-4">
      <RangePicker value={range} onChange={setRange} />

      {kind !== "timed" && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">{t("progress.sheet.curve")}</h3>
            {toggles && (
              <div role="group" aria-label={t("progress.sheet.scale.label")} className="flex gap-1 text-xs">
                {(["load", "total"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={scale === s}
                    onClick={() => setScale(s)}
                    className={`min-h-8 rounded-md border border-border px-2 ${scale === s ? "bg-hot-fill text-accent-text" : "text-muted"}`}
                  >
                    {scaleName(s)}
                  </button>
                ))}
              </div>
            )}
          </div>
          {view.curve.length === 0 ? (
            <p className="text-sm text-muted">{t("progress.sheet.noCurve")}</p>
          ) : (
            <>
              <LineChart
                label={t("progress.sheet.curveLabel", {
                  scale: scaleName(scale),
                  n: view.curve.length,
                  prs: view.curve.filter((p) => p.pr).length,
                })}
                points={view.curve.map((p) => ({ x: dayOf(p.date), y: scale === "total" ? p.total_kg : p.load_kg, marked: p.pr }))}
                format={kgOf}
              />
              <p className="text-xs text-muted">{t("progress.sheet.prMarks")}</p>
            </>
          )}

          <table className="w-full text-sm">
            <caption className="text-left font-semibold">{t("progress.sheet.repMaxes")}</caption>
            <thead>
              <tr className="text-muted">
                <th scope="col" className="text-left font-normal">
                  {t("progress.sheet.reps")}
                </th>
                <th scope="col" className="text-right font-normal">
                  {t("progress.sheet.training")}
                </th>
                <th scope="col" className="text-right font-normal">
                  {t("progress.sheet.competition")}
                </th>
              </tr>
            </thead>
            <tbody>
              {view.table.map((row) => (
                <tr key={row.reps} className="border-t border-border">
                  <th scope="row" className="py-1 text-left font-normal">
                    {row.reps}
                  </th>
                  <td className="text-right" title={row.training ? showDate(row.training.date, language) : undefined}>
                    {row.training ? showLoad(kind, row.training.load_kg, t, language) : "—"}
                  </td>
                  <td className="text-right" title={row.competition ? showDate(row.competition.date, language) : undefined}>
                    {row.competition ? showLoad(kind, row.competition.load_kg, t, language) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <h3 className="font-semibold">{t("progress.sheet.pastSets")}</h3>
        {view.past.length === 0 ? (
          <p className="text-sm text-muted">{t("progress.sheet.noSets")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {view.past.map(({ workout, date, sets }) => (
              <li key={workout.id} className="flex flex-col gap-0.5">
                <Link to={`/workout/${encodeURIComponent(workout.id)}`} className="text-sm text-muted underline">
                  {showDate(date, language)}
                </Link>
                <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm">
                  {sets.map((s) => (
                    <li key={s.id} data-uncounted={s.uncounted ? "" : undefined} className={s.uncounted ? "text-muted line-through opacity-60" : undefined}>
                      {describeSet(kind, s, t, language)}
                      {s.side && ` ${t(`workout.side.${s.side}`)}`}
                      {s.set_type !== "working" && ` · ${t(`workout.setType.${s.set_type}`)}`}
                      {s.uncounted && ` · ${t("progress.sheet.uncounted")}`}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
