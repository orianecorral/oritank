import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { addDays } from "../calendar/logic";
import { localDb } from "../db/local";
import { useOnline } from "../lib/useOnline";
import { LOG_KEY } from "../workouts/hooks";
import { localDate } from "../workouts/logic";
import { LINK_KEY, useGarminLink, useHealthDays } from "./hooks";
import { type GarminLink, refresh } from "./link";
import { averageOf, isMeasured, MEASURES, measureText } from "./measures";

/** Without news for this long, the watch is no longer worn or linked. */
const SILENT_DAYS = 7;
/** What "usual" is measured on. */
const USUAL_DAYS = 28;

/** Today's sleep, resting heart rate and steps, each next to its usual value. Absent without a watch. */
export function TodayHealth() {
  const { t, i18n } = useTranslation();
  const days = useHealthDays().data;
  const link = useGarminLink().data;
  const today = localDate(new Date());
  if (!days?.some((d) => d.day > addDays(today, -SILENT_DAYS) && isMeasured(d))) return null;
  const now = days.find((d) => d.day === today);
  const before = days.filter((d) => d.day < today && d.day >= addDays(today, -USUAL_DAYS));
  return (
    <section aria-label={t("health.today")} className="flex flex-col gap-1">
      <Link to="/progress?part=health" className="grid grid-cols-3 border border-border">
        {MEASURES.map((measure) => {
          const usual = averageOf(measure, before, today);
          return (
            <span key={measure} className="flex min-w-0 flex-col gap-1 border-l border-border p-3 first:border-l-0">
              <span className="text-xs text-muted">{t(`health.now.${measure}`)}</span>{" "}
              <span className="figure whitespace-nowrap text-3xl leading-none">{measureText(measure, now?.[measure], t, i18n.language)}</span>{" "}
              {usual !== null && <span className="text-xs text-muted">{t("health.usual", { value: measureText(measure, usual, t, i18n.language) })}</span>}{" "}
            </span>
          );
        })}
      </Link>
      {link && <Freshness link={link} today={today} />}
    </section>
  );
}

/** When the watch was last read, and the way to read it now: only on the phone that holds the key. */
function Freshness({ link, today }: { link: GarminLink; today: string }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnline();
  const update = useMutation({
    mutationFn: () => refresh(localDb, new Date()),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: LINK_KEY });
      await queryClient.invalidateQueries({ queryKey: LOG_KEY });
    },
  });
  if (link.refused || link.expires_on < today)
    return (
      <Link to="/settings" className="py-2 text-sm text-danger underline">
        {t("health.newKey")}
      </Link>
    );
  const failed = update.data === "busy" || update.data === "failed" ? update.data : null;
  const read = link.done_at === null ? null : new Date(link.done_at);
  const at =
    read && new Intl.DateTimeFormat(i18n.language, localDate(read) === today ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" }).format(read);
  return (
    <div className="flex items-center justify-between gap-3 text-xs text-muted">
      <span role={failed ? "alert" : undefined}>{failed ? t(`garmin.result.${failed}`) : at && t("health.readAt", { at })}</span>
      <button type="button" className="-mr-2 min-h-11 shrink-0 px-2 underline disabled:opacity-50" disabled={!online || update.isPending} onClick={() => update.mutate()}>
        {t(update.isPending ? "garmin.updating" : "health.refresh")}
      </button>
    </div>
  );
}
