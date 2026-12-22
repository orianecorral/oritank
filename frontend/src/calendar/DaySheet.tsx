import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { PlacedSession } from "../programs/repo";
import { type Calendar, addDays, daysBetween, unlogged } from "./logic";
import { MAX_OFF_DAYS, MAX_TITLE } from "./repo";
import { Sheet } from "./Sheet";
import { longDay, sessionName, weekTag } from "./text";

export type DayActions = {
  /** An empty Workout, on `day`. */
  startFree: (day: string) => void;
  /** A Session of the Program done on an earlier `day`. */
  log: (sessionId: string, day: string) => void;
  move: (placed: PlacedSession, day: string) => void;
  addActivity: (day: string, title: string) => void;
  markOff: (from: string, to: string, reason: string) => Promise<void>;
  removeEntries: (ids: string[]) => void;
  shift: (from: string, by: number) => void;
};

type Props = { day: string; calendar: Calendar; actions: DayActions; onClose: () => void };

/** A day: start something, add an activity, or say it is not available, with what that would move. */
export function DaySheet({ day, calendar, actions, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState("");
  const [until, setUntil] = useState(day);
  /** Once days are marked off with Sessions on them: the choice of what to do with those. */
  const [asked, setAsked] = useState<{ count: number; from: string; by: number[] } | null>(null);
  const off = calendar.off.get(day);
  const past = day < calendar.today;
  const last = until < day ? day : until;

  if (asked) {
    return (
      <Sheet title={t("calendar.offConflict", { count: asked.count })} subtitle={t("calendar.offChoice")} onClose={onClose}>
        {asked.by.map((by) => (
          <button
            key={by}
            type="button"
            className="btn-primary"
            onClick={() => {
              onClose();
              actions.shift(asked.from, by);
            }}
          >
            {by % 7 === 0 ? t("calendar.shiftWeeks", { count: by / 7 }) : t("calendar.shiftDays", { count: by })}
          </button>
        ))}
        <button type="button" className="btn-secondary" onClick={onClose}>
          {t("calendar.leave")}
        </button>
      </Sheet>
    );
  }

  async function markOff() {
    await actions.markOff(day, last, reason);
    const hit = [...calendar.byDay.values()]
      .flat()
      .filter((i) => i.status === "planned" && i.placed && i.day >= day && i.day <= last)
      .map((i) => i.day)
      .sort();
    const from = hit[0];
    if (from === undefined) return onClose();
    const least = daysBetween(from, last) + 1;
    setAsked({ count: hit.length, from, by: [...new Set([least, Math.ceil(least / 7) * 7])] });
  }

  return (
    <Sheet title={longDay(day, lang)} onClose={onClose}>
      {past && unlogged(calendar).length > 0 && (
        <label className="flex flex-col gap-1 text-sm font-semibold">
          {t("past.sessionThatDay")}
          <select className="field font-normal" value="" onChange={(e) => e.target.value && actions.log(e.target.value, day)}>
            <option value="">{t("calendar.choose")}</option>
            {unlogged(calendar).map((s) => (
              <option key={s.session.id} value={s.session.id}>
                {`${weekTag(s, t)} · ${sessionName(s.session, t)}`}
              </option>
            ))}
          </select>
        </label>
      )}
      {day <= calendar.today && (
        <button type="button" className="btn-secondary" onClick={() => actions.startFree(day)}>
          {t(past ? "past.freeThatDay" : "workout.start")}
        </button>
      )}
      {!past && calendar.undated.length > 0 && (
        <label className="flex items-center justify-between gap-3 text-sm">
          {t("calendar.placeHere")}
          <select
            className="field min-w-0 flex-1"
            value=""
            onChange={(e) => {
              const placed = calendar.undated.find((s) => s.session.id === e.target.value);
              if (!placed) return;
              onClose();
              actions.move(placed, day);
            }}
          >
            <option value="">{t("calendar.choose")}</option>
            {calendar.undated.map((s) => (
              <option key={s.session.id} value={s.session.id}>
                {`${t("calendar.weekShort", { n: s.week.position + 1 })} · ${sessionName(s.session, t)}`}
              </option>
            ))}
          </select>
        </label>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          onClose();
          actions.addActivity(day, title);
        }}
      >
        <input
          className="field min-w-0 flex-1"
          maxLength={MAX_TITLE}
          value={title}
          aria-label={t("calendar.activity")}
          placeholder={t("calendar.activityPlaceholder")}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button type="submit" className="btn-secondary">
          {t("calendar.add")}
        </button>
      </form>
      {off ? (
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            onClose();
            actions.removeEntries([off.id]);
          }}
        >
          {t("calendar.backOn")}
        </button>
      ) : (
        !past && (
          <form
            className="flex flex-col gap-2 border-t border-border pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              void markOff();
            }}
          >
            <h3 className="text-sm font-semibold">{t("calendar.notAvailable")}</h3>
            <label className="flex items-center justify-between gap-3 text-sm">
              {t("calendar.until")}
              <input
                type="date"
                className="field"
                min={day}
                max={addDays(day, MAX_OFF_DAYS - 1)}
                value={until}
                onChange={(e) => setUntil(e.target.value || day)}
              />
            </label>
            <input
              className="field"
              maxLength={MAX_TITLE}
              value={reason}
              aria-label={t("calendar.reason")}
              placeholder={t("calendar.reasonPlaceholder")}
              onChange={(e) => setReason(e.target.value)}
            />
            <button type="submit" className="btn-secondary">
              {t("calendar.markOff", { count: Math.min(MAX_OFF_DAYS, daysBetween(day, last) + 1) })}
            </button>
          </form>
        )
      )}
    </Sheet>
  );
}
