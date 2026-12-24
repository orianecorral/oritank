import { useState } from "react";
import { useTranslation } from "react-i18next";
import { shortDay } from "../calendar/text";
import { Card } from "../progress/ProgressTab";
import { formatNumber } from "../workouts/format";
import { localDate } from "../workouts/logic";
import { sleepText } from "./format";
import type { HealthDay } from "./types";

const PAGE = 14;
const MEASURES = ["sleep_s", "resting_bpm", "steps"] as const;
type Measure = (typeof MEASURES)[number];

/** The Progress part on sleep, resting heart rate and steps: averages over the chosen period, then each day, latest first. */
export function HealthPart({ days, start }: { days: readonly HealthDay[]; start: Date | null }) {
  const { t, i18n } = useTranslation();
  const [count, setCount] = useState(PAGE);
  const today = localDate(new Date());
  const from = start === null ? "" : localDate(start);
  // `== null`: a day kept on the phone from before steps were read has no such field.
  const shown = days.filter((d) => d.day >= from && MEASURES.some((m) => d[m] != null)).reverse();
  if (shown.length === 0) return <p className="text-muted">{t("health.none")}</p>;

  const show = (measure: Measure, n: number | null | undefined) =>
    n == null ? "—" : measure === "sleep_s" ? sleepText(n, t) : formatNumber(Math.round(n), i18n.language);
  function average(measure: Measure): number | null {
    // Today's steps are still being walked.
    const values = shown.flatMap((d) => (d[measure] == null || (measure === "steps" && d.day === today) ? [] : [d[measure]]));
    return values.length === 0 ? null : values.reduce((sum, n) => sum + n, 0) / values.length;
  }

  return (
    <>
      <Card title={t("health.averages")}>
        <dl className="grid grid-cols-3 gap-3">
          {MEASURES.map((measure) => (
            <div key={measure} className="flex flex-col-reverse justify-end gap-1">
              <dt className="text-xs text-muted">{t(`health.measure.${measure}`)}</dt>
              <dd className="figure whitespace-nowrap text-3xl leading-none">{show(measure, average(measure))}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card title={t("health.days")}>
        <table className="w-full text-right">
          <thead>
            <tr className="text-xs text-muted">
              <th scope="col" className="pb-2 text-left font-normal">
                {t("health.day")}
              </th>
              {MEASURES.map((measure) => (
                <th key={measure} scope="col" className="pb-2 pl-2 font-normal">
                  {t(`health.column.${measure}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, count).map((day) => (
              <tr key={day.id} className="h-12 border-t border-border">
                <th scope="row" className="text-left text-sm font-semibold first-letter:uppercase">
                  {shortDay(day.day, i18n.language)}
                </th>
                {MEASURES.map((measure) => (
                  <td key={measure} className="figure whitespace-nowrap pl-2 text-xl leading-none">
                    {show(measure, day[measure])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length > count && (
          <button type="button" className="btn-secondary" onClick={() => setCount(count + PAGE)}>
            {t("notes.more")}
          </button>
        )}
      </Card>
    </>
  );
}
