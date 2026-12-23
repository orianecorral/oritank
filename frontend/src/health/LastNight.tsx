import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { RowArrow } from "../shell/PageTitle";
import { localDate } from "../workouts/logic";
import { nightText } from "./format";
import { useHealthDays } from "./hooks";

/** The Workout tab's line about last night. Absent without a watch, or until it sent the night. */
export function LastNight() {
  const { t } = useTranslation();
  const days = useHealthDays().data;
  const last = days?.at(-1);
  if (!last || last.day !== localDate(new Date()) || last.sleep_s === null) return null;
  return (
    <Link to="/progress?part=health" className="flex items-center justify-between gap-3 border-t border-border pt-3 -mb-1">
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{t("health.lastNight")}</span>
        <span className="block text-sm text-muted">{nightText(last, t)}</span>
      </span>
      <RowArrow />
    </Link>
  );
}
