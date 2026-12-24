import { useTranslation } from "react-i18next";
import { usePeriodDays } from "../cycle/hooks";
import type { Calendar, CalendarItem } from "./logic";
import { dayNumber, longDay, shortDay, shortName, weekName, weekTag, weekdayShort } from "./text";

type Props = {
  calendar: Calendar;
  titleOf: (item: CalendarItem) => string;
  onOpen: (item: CalendarItem) => void;
  onDay: (day: string) => void;
  onWeek: (monday: string) => void;
};

/** Harder is taller; several on one day share the room under the date, 2 px apart. */
const blockPx = (level: number, count: number) => Math.min(28 + level * 8, (70 - 2 * (count - 1)) / count);
/** Whole lines only: 3 px of padding, then 11 px a line (`.cal-block`). */
const linesIn = (px: number) => Math.floor((px - 3) / 11);

/**
 * The whole Program down to the Competition: a row per Week, a block per Session, taller when
 * the Session is harder, so the load is seen rising and coming down.
 */
export function Wall({ calendar, titleOf, onOpen, onDay, onWeek }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const periods = usePeriodDays();
  const short = (item: CalendarItem) => (item.placed ? shortName(item.placed.session) : titleOf(item));
  return (
    <div className="isolate flex flex-col">
      <div aria-hidden="true" className="cal-row border-b-0 text-center text-[11px] text-muted">
        <span />
        {(calendar.weeks[0]?.days ?? []).map((day) => (
          <span key={day}>{weekdayShort(day, lang)}</span>
        ))}
      </div>
      {calendar.weeks.map((week) => (
        <div key={week.monday} className="cal-row">
          <button
            type="button"
            className="flex min-w-0 flex-col items-start justify-end pb-1 text-left"
            aria-label={
              week.number === null
                ? t("calendar.weekOf", { date: shortDay(week.monday, lang) })
                : `${t("program.week", { n: week.number })}, ${shortDay(week.monday, lang)}`
            }
            onClick={() => onWeek(week.monday)}
          >
            {week.number !== null && <span className="figure text-xl leading-none">{t("calendar.weekShort", { n: week.number })}</span>}
            {week.phase && <span className="w-full overflow-hidden text-[10px] leading-tight text-muted [overflow-wrap:anywhere]">{week.phase}</span>}
          </button>
          {week.days.map((day) => {
            const items = calendar.byDay.get(day) ?? [];
            return (
              <div
                key={day}
                data-day={day}
                className="cal-cell"
                data-now={day === calendar.today || undefined}
                data-off={calendar.off.has(day) ? "" : undefined}
              >
                <button type="button" className="absolute inset-0" aria-label={longDay(day, lang)} aria-description={periods.has(day) ? t("cycle.mark") : undefined} onClick={() => onDay(day)} />
                <span aria-hidden="true" className="cal-date">
                  {dayNumber(day)}
                </span>
                {periods.has(day) && <span aria-hidden="true" className="cal-period top-1 right-0.5" />}
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-item={item.id}
                    data-look="block"
                    data-status={item.status}
                    className="cal-block"
                    style={{ height: item.kind === "goal" ? "calc(100% - 16px)" : blockPx(item.level, items.length) }}
                    aria-label={`${titleOf(item)}, ${t(`calendar.status.${item.status}`)}, ${longDay(day, lang)}`}
                    aria-description={item.placed ? weekName(item.placed, t) : undefined}
                    onClick={() => onOpen(item)}
                  >
                    {item.kind === "goal" ? (
                      <span aria-hidden="true">{t("calendar.goalShort")}</span>
                    ) : (
                      <span aria-hidden="true" className="cal-block-name" style={{ maxHeight: linesIn(blockPx(item.level, items.length)) * 11 }}>
                        {item.placed && <span className="cal-tag">{weekTag(item.placed, t)}</span>}
                        {short(item)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
