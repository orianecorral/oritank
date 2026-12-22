import { useState } from "react";
import { useTranslation } from "react-i18next";
import { addDays } from "../calendar/logic";
import { Sheet } from "../calendar/Sheet";
import { longDay } from "../calendar/text";
import { localDate } from "./logic";

const OLDEST = "2000-01-01";

type Props = {
  title: string;
  hint: string;
  /** The day proposed first, YYYY-MM-DD; yesterday when there is none. */
  initial?: string | null;
  /** The button, given the day in words. */
  action: (day: string) => string;
  onPick: (day: string) => void;
  onClose: () => void;
};

/** Pick the day a Workout was done: a tap for the usual ones, any other from the calendar, never later than today. */
export function DateSheet({ title, hint, initial, action, onPick, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const [today] = useState(() => localDate(new Date()));
  const [day, setDay] = useState(initial && initial <= today ? initial : addDays(today, -1));
  const valid = day >= OLDEST && day <= today;
  return (
    <Sheet title={title} subtitle={hint} onClose={onClose}>
      <div className="grid grid-cols-3 gap-2">
        {([0, -1, -2] as const).map((by) => {
          const at = addDays(today, by);
          return (
            <button
              key={by}
              type="button"
              aria-pressed={day === at}
              className={`min-h-12 border text-sm font-semibold ${day === at ? "border-hot bg-hot-fill text-accent-text" : "border-border"}`}
              onClick={() => setDay(at)}
            >
              {t(by === 0 ? "calendar.today" : by === -1 ? "past.yesterday" : "past.dayBefore")}
            </button>
          );
        })}
      </div>
      <label className="flex items-center justify-between gap-3 text-sm">
        {t("past.otherDay")}
        <input type="date" className="field" min={OLDEST} max={today} value={day} onChange={(e) => setDay(e.target.value)} />
      </label>
      <button type="button" className="btn-primary min-h-14" disabled={!valid} onClick={() => onPick(day)}>
        {valid ? action(longDay(day, i18n.language)) : t("past.badDay")}
      </button>
    </Sheet>
  );
}
