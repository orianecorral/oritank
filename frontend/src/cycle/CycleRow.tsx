import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { longDay, shortDay } from "../calendar/text";
import { RowArrow } from "../shell/PageTitle";
import { localDate } from "../workouts/logic";
import { useCycle } from "./hooks";
import { type CycleState, cycleDay, cycleState } from "./logic";

/** The estimate in words: one day, or a range when the cycles are uneven. */
export function nextText({ from, to }: NonNullable<CycleState["next"]>, key: "cycle.next" | "cycle.nextLong", t: TFunction, language: string): string {
  return from === to ? t(key, { date: longDay(from, language) }) : t(`${key}Between`, { from: shortDay(from, language), to: shortDay(to, language) });
}

/** "Jour 12 du cycle · prochaines règles vers le 8 janvier". */
export function stateText({ day, last, next }: CycleState, t: TFunction, language: string): string {
  if (!last) return t("cycle.nothing");
  if (day === null) return t("cycle.old", { date: longDay(last.start_on, language) });
  return [t("cycle.day", { n: day }), next && nextText(next, "cycle.next", t, language)].filter(Boolean).join(" · ");
}

/** Today's line about the cycle. Absent unless the Athlete turned it on. */
export function CycleRow() {
  const { t, i18n } = useTranslation();
  const cycle = useCycle();
  if (!cycle?.on) return null;
  return (
    <Link to="/cycle" className="-mt-1 flex items-center justify-between gap-3 border-b border-border pb-3">
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{t("cycle.title")}</span>
        <span className="block text-sm text-muted">{stateText(cycleState(cycle.periods, localDate(new Date())), t, i18n.language)}</span>
      </span>
      <RowArrow />
    </Link>
  );
}

/** The day of the cycle a finished Workout was done on. */
export function WorkoutCycleDay({ day }: { day: string }) {
  const { t } = useTranslation();
  const cycle = useCycle();
  const n = cycle?.on ? cycleDay(cycle.periods, day) : null;
  return n === null ? null : <p className="text-sm text-muted">{t("cycle.day", { n })}</p>;
}
