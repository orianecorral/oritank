import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { RowArrow } from "../shell/PageTitle";
import { formatClock } from "./elapsed";
import { useRunningWorkout } from "./hooks";
import type { WorkoutSet } from "./types";

/** The time since a Workout started, ticking. Worked out from `started_at`, so it survives a reload. */
export function Elapsed({ since, className = "" }: { since: string; className?: string }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <time aria-label={t("workout.clock.label")} className={`figure ${className}`}>
      {formatClock(now - Date.parse(since))}
    </time>
  );
}

/** Pinned to the top of a running Workout: its clock, sets done out of sets planned, and Finish. */
export function WorkoutClockBar({ since, sets, onFinish }: { since: string; sets: readonly WorkoutSet[]; onFinish: () => void }) {
  const { t } = useTranslation();
  // A left/right pair is one set, and so is a Drop Set with its steps.
  const counted = sets.filter((s) => s.side !== "right" && s.drop_step === 0);
  const done = counted.filter((s) => s.done_at !== null).length;
  return (
    <div className="sticky top-[env(safe-area-inset-top)] z-20 -mx-4 border-b border-border bg-bg/95 px-4 backdrop-blur-sm">
      <div className="flex min-h-14 items-center justify-between gap-3">
        <span className="flex items-baseline gap-3">
          <Elapsed since={since} className="text-4xl leading-none" />
          {counted.length > 0 && (
            <span className="text-sm text-muted">{t("workout.clock.sets", { done, total: counted.length })}</span>
          )}
        </span>
        <button type="button" className="btn-primary min-h-11" onClick={onFinish}>
          {t("workout.clock.finish")}
        </button>
      </div>
      <span
        aria-hidden="true"
        className="absolute bottom-0 left-0 h-[3px] bg-hot-fill transition-[width] duration-500"
        style={{ width: counted.length > 0 ? `${(done / counted.length) * 100}%` : 0 }}
      />
    </div>
  );
}

/** Above the tab bar on every other page while a Workout runs: its clock, and the way back to it. */
export function RunningWorkoutBar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const running = useRunningWorkout().data;
  if (!running || pathname.startsWith(`/workout/${running.id}`)) return null;
  return (
    <Link
      data-running
      to={`/workout/${running.id}`}
      className="mx-auto flex min-h-14 max-w-xl items-center justify-between gap-3 border-b border-border bg-surface px-4"
    >
      <span className="flex items-baseline gap-3">
        <Elapsed since={running.started_at} className="text-2xl leading-none text-accent" />
        <span className="text-sm font-semibold">{t("workout.clock.running")}</span>
      </span>
      <RowArrow />
    </Link>
  );
}
