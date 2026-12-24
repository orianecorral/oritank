import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { usePeriodDays } from "../cycle/hooks";
import type { Calendar, CalendarItem, CalendarWeek } from "./logic";
import { dayNumber, longDay, shortDay, weekName, weekdayShort } from "./text";

type Props = {
  calendar: Calendar;
  week: CalendarWeek;
  titleOf: (item: CalendarItem) => string;
  onOpen: (item: CalendarItem) => void;
  onDay: (day: string) => void;
  onWeek: (monday: string) => void;
};

/** The look of an item: `done`, `planned`, `missed`, `extra`, `goal`, `inProgress`. */
const PLATE_PX = (level: number, i: number) => 38 - (level - 1 - i) * 4;

/**
 * One Week as a power rack: a rung per day, a loaded bar per Session, heavier when the Session
 * is harder. Done bars carry red plates; a missed one has slipped off its pins.
 */
export function Rack({ calendar, week, titleOf, onOpen, onDay, onWeek }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const periods = usePeriodDays();
  return (
    <>
      <div data-rack className="cal-rack isolate">
        {week.days.map((day) => {
          const items = calendar.byDay.get(day) ?? [];
          const off = calendar.off.get(day);
          return (
            <div key={day} data-day={day} className="cal-rung" data-now={day === calendar.today || undefined} data-off={off ? "" : undefined}>
              <button type="button" className="absolute inset-0" aria-label={longDay(day, lang)} aria-description={periods.has(day) ? t("cycle.mark") : undefined} onClick={() => onDay(day)} />
              <span aria-hidden="true" className="cal-day">
                {day === calendar.today ? t("calendar.todayShort") : weekdayShort(day, lang)}
                <b>{dayNumber(day)}</b>
              </span>
              {periods.has(day) && <span aria-hidden="true" className="cal-period top-1.5 left-1" />}
              <span aria-hidden="true" className="cal-pin left-11" />
              <span aria-hidden="true" className="cal-pin right-11" />
              {off && <span className="cal-off">{off.title ?? t("calendar.off")}</span>}
              {items.map((item) => (
                <Bar key={item.id} item={item} title={titleOf(item)} onOpen={() => onOpen(item)} />
              ))}
            </div>
          );
        })}
      </div>
      <WeekStrip calendar={calendar} current={week.monday} onWeek={onWeek} />
    </>
  );
}

function Bar({ item, title, onOpen }: { item: CalendarItem; title: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const week = item.placed ? weekName(item.placed, t) : undefined;
  const plates = Array.from({ length: item.level }, (_, i) => <i key={i} style={{ height: PLATE_PX(item.level, i) }} />);
  return (
    <button
      type="button"
      data-item={item.id}
      data-look="bar"
      data-status={item.status}
      className="cal-bar"
      aria-label={`${title}, ${t(`calendar.status.${item.status}`)}, ${longDay(item.day, i18n.language)}`}
      aria-description={week}
      onClick={onOpen}
    >
      {item.level > 0 && (
        <span aria-hidden="true" className="contents">
          <span className="cal-shaft" />
          <span className="cal-plates left-0.5">{plates}</span>
          <span className="cal-plates right-0.5 flex-row-reverse">{plates}</span>
        </span>
      )}
      <span className="cal-name">{title}</span>
      {week && (
        <span aria-hidden="true" className="cal-week">
          {week}
        </span>
      )}
    </button>
  );
}

/** Every Week in miniature. Tapping one shows it; resting a dragged Session on one opens it to drop there. */
function WeekStrip({ calendar, current, onWeek }: { calendar: Calendar; current: string; onWeek: (monday: string) => void }) {
  const { t, i18n } = useTranslation();
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current;
    const chosen = el?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (el && chosen) el.scrollLeft = chosen.offsetLeft - (el.clientWidth - chosen.offsetWidth) / 2;
  }, [current]);
  return (
    <div ref={strip} data-strip role="group" aria-label={t("calendar.weeks")} className="cal-strip">
      {calendar.weeks.map((week) => (
        <button
          key={week.monday}
          type="button"
          data-monday={week.monday}
          aria-pressed={week.monday === current}
          aria-label={
            week.number === null
              ? t("calendar.weekOf", { date: shortDay(week.monday, i18n.language) })
              : `${t("program.week", { n: week.number })}, ${shortDay(week.monday, i18n.language)}`
          }
          onClick={() => onWeek(week.monday)}
        >
          <span aria-hidden="true" className="flex h-4 items-end justify-center gap-[1.5px]">
            {week.days.map((day) => {
              const items = calendar.byDay.get(day) ?? [];
              const level = Math.max(0, ...items.map((i) => i.level || 1));
              return <i key={day} data-done={items.some((i) => i.status === "done") || undefined} style={{ height: Math.max(1, level * 3) }} />;
            })}
          </span>
          <span aria-hidden="true">{week.number === null ? `${dayNumber(week.monday)}/${Number(week.monday.slice(5, 7))}` : t("calendar.weekShort", { n: week.number })}</span>
        </button>
      ))}
    </div>
  );
}
