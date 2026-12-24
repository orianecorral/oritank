import { useState } from "react";
import { useTranslation } from "react-i18next";
import { shortDay } from "../calendar/text";
import { Card } from "../progress/ProgressTab";
import { localDate } from "../workouts/logic";
import { averageOf, isMeasured, MEASURES, type Measure, measureText } from "./measures";
import type { HealthDay } from "./types";

const PAGE = 14;

/** The Progress part on sleep, resting heart rate and steps: averages over the chosen period, then each day, latest first. */
export function HealthPart({ days, start }: { days: readonly HealthDay[]; start: Date | null }) {
  const { t, i18n } = useTranslation();
  const [count, setCount] = useState(PAGE);
  const today = localDate(new Date());
  const from = start === null ? "" : localDate(start);
  const shown = days.filter((d) => d.day >= from && isMeasured(d)).reverse();
  if (shown.length === 0) return <p className="text-muted">{t("health.none")}</p>;

  const show = (measure: Measure, n: number | null | undefined) => measureText(measure, n, t, i18n.language);

  return (
    <>
      <Card title={t("health.averages")}>
        <dl className="grid grid-cols-3 gap-3">
          {MEASURES.map((measure) => (
            <div key={measure} className="flex flex-col-reverse justify-end gap-1">
              <dt className="text-xs text-muted">{t(`health.measure.${measure}`)}</dt>
              <dd className="figure whitespace-nowrap text-3xl leading-none">{show(measure, averageOf(measure, shown, today))}</dd>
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
