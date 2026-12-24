import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { isGuest, useMe } from "../auth/useMe";
import { Sheet } from "../calendar/Sheet";
import { countdown, longDay } from "../calendar/text";
import { CycleRow } from "../cycle/CycleRow";
import { localDb } from "../db/local";
import { DriveNews } from "../drive/DriveNews";
import { TodayHealth } from "../health/TodayHealth";
import { useProgramView } from "../programs/hooks";
import { TodayPlan } from "../programs/TodayPlan";
import { PageTitle } from "../shell/PageTitle";
import { LAST_SYNC_META_KEY } from "../sync/sync";
import { useTourSeen } from "../tour/useTourSeen";
import { WelcomeCard } from "../tour/WelcomeCard";
import { DateSheet } from "./DateSheet";
import { LOG_KEY, useLogWrite, useWorkoutList } from "./hooks";
import { localDate } from "./logic";
import { startWorkout } from "./repo";
import { WeighInCard } from "./WeighInCard";

/** Whether this phone ever synced; undefined until that was read. */
function useSynced(): boolean | undefined {
  return useQuery({
    queryKey: [...LOG_KEY, "synced-once"],
    queryFn: async () => (await localDb.meta.get(LAST_SYNC_META_KEY)) !== undefined,
    networkMode: "always", // reads IndexedDB, never the network
  }).data;
}

/**
 * Who to welcome: a guest, or an Athlete with no Workout at all, until they take or decline the
 * tour. A phone that never synced waits: its Workouts may still be on their way.
 */
function useWelcome(synced: boolean | undefined) {
  const guest = isGuest(useMe().data);
  const { seen, markSeen } = useTourSeen();
  const workouts = useWorkoutList().data;
  const fresh = guest || (synced === true && workouts?.length === 0);
  return { show: seen === false && fresh, guest, dismiss: markSeen };
}

/** The main screen, Today: what the watch says, the Session of the day, the other ways to start and the Weigh-in. */
export function WorkoutTab() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const write = useLogWrite();
  const { view, isPending } = useProgramView("active");
  const synced = useSynced();
  // Nothing to show yet: say so rather than "no Program".
  const firstSync = synced === false && navigator.onLine;
  const welcome = useWelcome(synced);
  const [sheet, setSheet] = useState<"other" | "date" | null>(null);

  const today = localDate(new Date());
  const program = view?.loaded.program;
  const left = countdown(today, program?.competition_date ?? null, t);

  async function start(day?: string) {
    const workout = await write(() => startWorkout(localDb, new Date(), day));
    navigate(`/workout/${workout.id}`);
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <PageTitle>{t("nav.workout")}</PageTitle>
      <p className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-semibold first-letter:uppercase">{longDay(today, i18n.language)}</span>
        {left && (
          <span className="min-w-0 truncate text-muted">
            <span className="figure text-lg leading-none text-accent">{left}</span> {program?.competition_name}
          </span>
        )}
      </p>
      {welcome.show && <WelcomeCard guest={welcome.guest} onDismiss={welcome.dismiss} />}
      {view && <DriveNews programId={view.loaded.program.id} />}
      <TodayHealth />
      {view && <TodayPlan view={view} />}
      {!view && !isPending && !welcome.show && (
        <p className="text-muted">
          {firstSync ? (
            t("today.firstSync")
          ) : (
            <>
              {t("today.noProgram")}{" "}
              <Link to="/program/list" className="text-accent underline">
                {t("today.pickProgram")}
              </Link>
            </>
          )}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className={view ? "btn-secondary" : "btn-primary"} onClick={() => void start()}>
          {t("workout.start")}
        </button>
        <button type="button" className="btn-secondary" onClick={() => setSheet("other")}>
          {t("today.other")}
        </button>
      </div>
      <WeighInCard />
      <CycleRow />
      {sheet === "other" && (
        <Sheet title={t("today.other")} onClose={() => setSheet(null)}>
          <button type="button" className="btn-secondary" onClick={() => setSheet("date")}>
            {t("past.log")}
          </button>
          <Link to="/workout/new-competition" className="btn-secondary">
            {t("competition.new")}
          </Link>
        </Sheet>
      )}
      {sheet === "date" && (
        <DateSheet
          title={t("past.log")}
          hint={t("past.logHint")}
          action={(date) => t("past.logOn", { date })}
          onPick={(day) => void start(day)}
          onClose={() => setSheet(null)}
        />
      )}
    </section>
  );
}
