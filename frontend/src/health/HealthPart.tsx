import { useTranslation } from "react-i18next";
import { LineChart } from "../progress/charts";
import { dayOf } from "../progress/format";
import { Card } from "../progress/ProgressTab";
import { localDate } from "../workouts/logic";
import { sleepText } from "./format";
import type { HealthDay } from "./types";

const MEASURES = ["sleep_s", "sleep_score", "resting_bpm", "body_battery"] as const;

/** The Progress part on sleep and recovery: each measure over the chosen period, with its average. */
export function HealthPart({ days, start }: { days: readonly HealthDay[]; start: Date | null }) {
  const { t } = useTranslation();
  const from = start === null ? "" : localDate(start);
  const shown = days.filter((d) => d.day >= from);
  const cards = MEASURES.map((measure) => ({
    measure,
    points: shown.flatMap((d) => (d[measure] === null ? [] : [{ x: dayOf(d.day), y: d[measure], marked: false }])),
  })).filter((card) => card.points.length > 0);
  if (cards.length === 0) return <p className="text-muted">{t("health.none")}</p>;
  return cards.map(({ measure, points }) => {
    const show = (n: number) => (measure === "sleep_s" ? sleepText(n, t) : t(`health.unit.${measure}`, { n: Math.round(n) }));
    const average = show(points.reduce((sum, p) => sum + p.y, 0) / points.length);
    return (
      <Card key={measure} title={t(`health.measure.${measure}`)}>
        <p className="flex items-baseline gap-2">
          <span className="figure text-3xl leading-none">{average}</span>
          <span className="text-sm text-muted">{t("health.average")}</span>
        </p>
        <LineChart label={t("health.chart", { name: t(`health.measure.${measure}`), average, count: points.length })} points={points} format={show} />
      </Card>
    );
  });
}
