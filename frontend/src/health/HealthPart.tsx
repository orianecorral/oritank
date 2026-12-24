import { useState } from "react";
import { useTranslation } from "react-i18next";
import { shortDay } from "../calendar/text";
import { Card } from "../progress/ProgressTab";
import { localDate } from "../workouts/logic";
import { sleepText } from "./format";
import type { HealthDay } from "./types";

const PAGE = 14;

/** The Progress part on sleep: the average over the chosen period, then the hours of each night, latest first. */
export function HealthPart({ days, start }: { days: readonly HealthDay[]; start: Date | null }) {
  const { t, i18n } = useTranslation();
  const [count, setCount] = useState(PAGE);
  const from = start === null ? "" : localDate(start);
  const nights = days.flatMap((d) => (d.day >= from && d.sleep_s !== null ? [{ ...d, sleep_s: d.sleep_s }] : [])).reverse();
  if (nights.length === 0) return <p className="text-muted">{t("health.none")}</p>;
  const average = nights.reduce((sum, n) => sum + n.sleep_s, 0) / nights.length;
  return (
    <Card title={t("health.hours")}>
      <p className="flex items-baseline gap-2">
        <span className="figure text-5xl leading-none">{sleepText(average, t)}</span>
        <span className="text-sm text-muted">{t("health.average", { count: nights.length })}</span>
      </p>
      <ul aria-label={t("health.nights")} className="mt-2 flex flex-col">
        {nights.slice(0, count).map((night) => (
          <li key={night.id} className="flex min-h-12 items-center justify-between gap-3 border-t border-border py-2">
            <span className="min-w-0">
              <span className="block text-sm font-semibold first-letter:uppercase">{shortDay(night.day, i18n.language)}</span>
              {night.sleep_score !== null && <span className="block text-xs text-muted">{t("health.score", { n: night.sleep_score })}</span>}
            </span>
            <span className="figure text-2xl leading-none">{sleepText(night.sleep_s, t)}</span>
          </li>
        ))}
      </ul>
      {nights.length > count && (
        <button type="button" className="btn-secondary" onClick={() => setCount(count + PAGE)}>
          {t("notes.more")}
        </button>
      )}
    </Card>
  );
}
