import { useTranslation } from "react-i18next";
import { LineChart } from "../progress/charts";
import { Card } from "../progress/ProgressTab";
import { localDate } from "../workouts/logic";
import type { Workout } from "../workouts/types";
import { nightText } from "./format";
import { useHealthDays, useWorkoutHeart } from "./hooks";

/** What the watch says about a finished Workout: the heart rate during it, and the night before. */
export function HeartCard({ workout }: { workout: Workout }) {
  const { t } = useTranslation();
  const heart = useWorkoutHeart(workout.id).data;
  const day = localDate(new Date(workout.started_at));
  const night = useHealthDays().data?.find((d) => d.day === day && d.sleep_s !== null);
  const measured = heart && heart.avg_bpm !== null && heart.max_bpm !== null;
  if (!measured && !night) return null;
  return (
    <Card title={t("health.watch")}>
      {measured && (
        <>
          <dl className="grid grid-cols-2 gap-3">
            {([["avg", heart.avg_bpm], ["max", heart.max_bpm]] as const).map(([key, bpm]) => (
              <div key={key}>
                <dt className="text-sm text-muted">{t(`health.${key}`)}</dt>
                <dd className="figure text-3xl leading-none">{t("health.bpm", { n: bpm })}</dd>
              </div>
            ))}
          </dl>
          <LineChart
            label={t("health.heartChart", { avg: heart.avg_bpm, max: heart.max_bpm })}
            points={heart.samples.map(([x, y]) => ({ x, y, marked: false }))}
          />
        </>
      )}
      {night && (
        <p className="text-sm">
          <span className="text-muted">{t("health.nightBefore")}</span> {nightText(night, t)}
        </p>
      )}
    </Card>
  );
}
