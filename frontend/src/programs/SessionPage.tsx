import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { localDb } from "../db/local";
import { formatLoad } from "../workouts/format";
import type { WorkoutSet } from "../workouts/types";
import { describePrescription, sessionTitle } from "./format";
import { useExerciseLookup, useProgramView, useProgramWrite } from "./hooks";
import { compare } from "./logic";
import { StatusBadge } from "./ProgramTab";
import { startSession } from "./repo";

/**
 * One Session: each Prescription as written next to what was done. A Session not logged yet,
 * missed ones included, can be started from here.
 */
export function SessionPage() {
  const { programId = "", sessionId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const write = useProgramWrite();
  const exercises = useExerciseLookup();
  const { isPending, view } = useProgramView(programId);
  const lang = i18n.language;

  if (isPending) return <p className="pt-4 text-muted">{t("common.loading")}</p>;
  const week = view?.loaded.weeks.find((w) => w.sessions.some((s) => s.session.id === sessionId));
  const loaded = week?.sessions.find((s) => s.session.id === sessionId);
  if (!view || !week || !loaded) {
    return (
      <section className="flex flex-col gap-3 pt-4">
        <p>{t("program.sessionNotFound")}</p>
        <Link to="/program" className="text-accent underline">
          {t("program.back")}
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

  async function start() {
    const workout = await write(() => startSession(localDb, session.id, exercises, new Date()));
    navigate(`/workout/${workout.id}`);
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <Link to="/program" className="text-sm text-muted">
        {t("program.back")}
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
            <li key={rx.id} className="flex flex-col gap-0.5 rounded-lg border border-border p-3">
              <span className="font-semibold first-letter:uppercase">{exercise?.name ?? t("workout.unknownExercise")}</span>
              <span className="text-sm">
                {t("program.session.prescribed")} {describePrescription(rx, kind, target, t, lang)}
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
            </li>
          );
        })}
      </ul>
      {extra.length > 0 && (
        <p className="text-sm text-accent">
          {t("program.session.extra", {
            names: extra.map((b) => exercises.get(b.block.exercise_id)?.name ?? t("workout.unknownExercise")).join(", "),
          })}
        </p>
      )}
      {log ? (
        <Link to={`/workout/${log.workout.id}`} className="btn-secondary text-center">
          {t("program.session.openWorkout")}
        </Link>
      ) : (
        <button type="button" className="btn-primary" onClick={() => void start()}>
          {t("program.session.log")}
        </button>
      )}
    </section>
  );
}
