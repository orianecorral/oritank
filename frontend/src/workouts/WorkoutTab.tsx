import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Sheet } from "../calendar/Sheet";
import { localDb } from "../db/local";
import { useProgramView } from "../programs/hooks";
import { TodayPlan } from "../programs/TodayPlan";
import { PageTitle } from "../shell/PageTitle";
import { LAST_SYNC_META_KEY } from "../sync/sync";
import { DateSheet } from "./DateSheet";
import { LOG_KEY, useLogWrite } from "./hooks";
import { startWorkout } from "./repo";
import { WeighInCard } from "./WeighInCard";

/** A phone that never synced has nothing to show yet: say so rather than "no Program". */
function useFirstSync(): boolean {
  const synced = useQuery({
    queryKey: [...LOG_KEY, "synced-once"],
    queryFn: async () => (await localDb.meta.get(LAST_SYNC_META_KEY)) !== undefined,
    networkMode: "always", // reads IndexedDB, never the network
  });
  return synced.data === false && navigator.onLine;
}

/** The Workout tab: what to do today, the Weigh-in, and the other ways to start. Past Workouts have their own tab. */
export function WorkoutTab() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const write = useLogWrite();
  const { view, isPending } = useProgramView("active");
  const firstSync = useFirstSync();
  const [sheet, setSheet] = useState<"other" | "date" | null>(null);

  async function start(day?: string) {
    const workout = await write(() => startWorkout(localDb, new Date(), day));
    navigate(`/workout/${workout.id}`);
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <PageTitle>{t("nav.workout")}</PageTitle>
      {view && <TodayPlan view={view} />}
      {!view && !isPending && (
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
