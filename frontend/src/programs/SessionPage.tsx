import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { SchemaThumb } from "../catalog/SchemaThumb";
import { localDb } from "../db/local";
import { DateSheet } from "../workouts/DateSheet";
import { formatLoad } from "../workouts/format";
import type { WorkoutSet } from "../workouts/types";
import { describePrescription, sessionTitle } from "./format";
import { useExerciseLookup, useProgramView, useProgramWrite } from "./hooks";
import { compare } from "./logic";
import { StatusBadge } from "./StatusBadge";
import { startSession } from "./repo";

/**
 * One Session: its Exercises as prescribed, next to what was done once it is logged. A Session
 * not logged yet, missed ones included, starts from the button pinned at the bottom. Opened from
 * the Workout tab or the Program tab, it leads back to the one it came from.
 */
export function SessionPage({ from = "program" }: { from?: "program" | "workout" }) {
  const { programId = "", sessionId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const write = useProgramWrite();
  const exercises = useExerciseLookup();
  const { isPending, view } = useProgramView(programId);
  const [dating, setDating] = useState(false);
  const lang = i18n.language;
  const back = from === "workout" ? { to: "/workout", label: t("workout.back") } : { to: "/program", label: t("program.back") };

  if (isPending) return <p className="pt-4 text-muted">{t("common.loading")}</p>;
  const week = view?.loaded.weeks.find((w) => w.sessions.some((s) => s.session.id === sessionId));
  const loaded = week?.sessions.find((s) => s.session.id === sessionId);
  if (!view || !week || !loaded) {
    return (
      <section className="flex flex-col gap-3 pt-4">
        <p>{t("program.sessionNotFound")}</p>
        <Link to={back.to} className="text-accent underline">
          {back.label}
        </Link>
      </section>
    );
  }

  const { session, prescriptions } = loaded;
  const log = view.logs.get(session.id);
  const status = view.statusOf(session.id);
  const setsByRx = new Map<string, WorkoutSet[]>();
  for (const { block, sets } of log?.blocks ?? []) {
    if (block.prescription_id) setsByRx.set(block.prescription_id, [...(setsByRx.get(block.prescription_id) ?? []), ...sets]);
  }
  const extra = (log?.blocks ?? []).filter(
    (b) => (b.block.prescription_id === null || !prescriptions.some((p) => p.id === b.block.prescription_id)) && b.sets.some((s) => s.done_at),
  );

  async function start(day?: string) {
    const workout = await write(() => startSession(localDb, session.id, exercises, new Date(), day));
    navigate(`/workout/${workout.id}`);
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <Link to={back.to} className="text-sm text-muted">
        {back.label}
      </Link>
      <div className="flex items-start justify-between gap-2">
        <h1 className="title">{sessionTitle(t, week.week.position, session.position, session.name)}</h1>
        <StatusBadge status={status} />
      </div>
      <ul aria-label={t("program.session.comparison")} className="flex flex-col gap-3">
        {prescriptions.map((rx) => {
          const exercise = exercises.get(rx.exercise_id);
          const kind = exercise?.load_kind ?? "external";
          const target = view.targetOf(rx);
          const result = compare(rx, target, setsByRx.get(rx.id) ?? []);
          return (
            <li key={rx.id} className="flex items-center justify-between gap-3 border border-border p-3">
              <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold first-letter:uppercase">{exercise?.name ?? t("workout.unknownExercise")}</span>
              <span className="text-sm">
                {log && `${t("program.session.prescribed")} `}
                {describePrescription(rx, kind, target, t, lang)}
              </span>
              {rx.note && <span className="text-sm text-muted">{rx.note}</span>}
              {log && (
                <span className={`text-sm ${result.asWritten ? "font-semibold text-text" : "text-accent"}`}>
                  {t("program.session.done")}{" "}
                  {result.done.length === 0
                    ? "—"
                    : result.done.map((d) => `${formatLoad(kind, d.load_kg, t, lang)} × ${d.reps ?? "—"}`).join(", ")}
                  {` · ${result.asWritten ? t("program.session.asWritten") : t("program.session.differs")}`}
                </span>
              )}
              </span>
              <SchemaThumb exerciseId={rx.exercise_id} />
            </li>
          );
        })}
      </ul>
      {prescriptions.length === 0 && <p className="text-muted">{t("program.emptySession")}</p>}
      {extra.length > 0 && (
        <p className="text-sm text-accent">
          {t("program.session.extra", {
            names: extra.map((b) => exercises.get(b.block.exercise_id)?.name ?? t("workout.unknownExercise")).join(", "),
          })}
        </p>
      )}
      {/* Pinned above the tab bar, and above the running Workout's bar when there is one. */}
      <div className="sticky bottom-[calc(var(--bottom-bar)+env(safe-area-inset-bottom)+0.75rem)] flex flex-col">
        {log ? (
          <Link
            to={`/workout/${log.workout.id}`}
            className={status === "inProgress" ? "btn-primary" : "btn-secondary bg-bg"}
          >
            {t(status === "inProgress" ? "program.resume" : "program.session.openWorkout")}
          </Link>
        ) : (
          <div className="flex gap-2">
            <button type="button" className="btn-secondary bg-bg" onClick={() => setDating(true)}>
              {t("past.already")}
            </button>
            <button type="button" className="btn-primary min-h-14 flex-1 text-lg" onClick={() => void start()}>
              {t("program.session.start")}
            </button>
          </div>
        )}
      </div>
      {dating && (
        <DateSheet
          title={t("past.already")}
          hint={t("past.logHint")}
          initial={session.planned_on}
          action={(date) => t("past.logOn", { date })}
          onPick={(day) => void start(day)}
          onClose={() => setDating(false)}
        />
      )}
    </section>
  );
}
