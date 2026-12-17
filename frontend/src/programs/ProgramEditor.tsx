import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ExportButton } from "../exports/ExportButton";
import { Link, useNavigate, useParams } from "react-router";
import type { CatalogExercise } from "../catalog/types";
import { localDb } from "../db/local";
import { ConfirmButton } from "../workouts/ConfirmButton";
import { ExercisePicker } from "../workouts/ExercisePicker";
import { formatNumber } from "../workouts/format";
import { MAX_LOAD_KG, RPE_OPTIONS } from "../workouts/logic";
import { NumberField } from "../workouts/NumberField";
import { TextField, parseBetween, parseWhole, rangeMax, rangeMin } from "./fields";
import { loadUnitKey, weekdayName } from "./format";
import { useExerciseLookup, useProgramData, useProgramWrite, useReferenceSuggestions } from "./hooks";
import { MAX_PROGRAM_NAME } from "./ProgramListPage";
import * as repo from "./repo";
import type { AttemptPlan, Prescription, ReferenceMax } from "./types";

const MAX_TEXT = 2000;
const now = () => new Date();
type Write = ReturnType<typeof useProgramWrite>;

/**
 * The Program editor: Weeks (phase, duplicate), Sessions (name, weekday, order), each
 * Session's Prescriptions, the Reference Maxes, and the optional Competition target with its
 * Attempt Plan. Every change is written to the phone at once.
 */
export function ProgramEditor() {
  const { programId = "" } = useParams();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const write = useProgramWrite();
  const data = useProgramData(programId);

  if (data.isPending) return <p className="pt-4 text-muted">{t("common.loading")}</p>;
  if (!data.data) {
    return (
      <section className="flex flex-col gap-3 pt-4">
        <p>{t("program.notFound")}</p>
        <Link to="/program/list" className="text-accent underline">
          {t("program.list.title")}
        </Link>
      </section>
    );
  }

  const { loaded, maxes } = data.data;
  const { program } = loaded;
  const exerciseIds = [
    ...new Set([
      ...loaded.weeks.flatMap((w) => w.sessions.flatMap((s) => s.prescriptions.map((p) => p.exercise_id))),
      ...loaded.attemptPlans.map((a) => a.exercise_id),
    ]),
  ];

  async function remove() {
    await write(() => repo.deleteProgram(localDb, program.id, now()));
    navigate("/program/list", { replace: true });
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <Link to="/program" className="text-sm text-muted">
        {t("program.back")}
      </Link>
      <h1 className="text-2xl font-bold">{t("program.editor.title")}</h1>
      <label className="flex flex-col gap-1">
        <span className="font-semibold">{t("program.editor.name")}</span>
        <TextField
          value={program.name}
          label={t("program.editor.name")}
          maxLength={MAX_PROGRAM_NAME}
          required
          onSave={(name) => void write(() => repo.updateProgram(localDb, program.id, { name: name as string }, now()))}
        />
      </label>
      {program.active ? (
        <p className="text-sm font-semibold text-accent">{t("program.list.active")}</p>
      ) : (
        <button type="button" className="btn-secondary" onClick={() => void write(() => repo.activateProgram(localDb, program.id, now()))}>
          {t("program.editor.activate")}
        </button>
      )}
      <ExportButton path={`/programs/${program.id}/export`} fallbackName={`${program.name}.xlsx`} label={t("program.editor.export")} />

      {loaded.weeks.map((loadedWeek) => (
        <WeekCard key={loadedWeek.week.id} loadedWeek={loadedWeek} write={write} />
      ))}
      <button type="button" className="btn-secondary" onClick={() => void write(() => repo.addWeek(localDb, program.id, now()))}>
        {t("program.editor.addWeek")}
      </button>

      <ReferenceMaxes exerciseIds={exerciseIds} maxes={maxes} write={write} />
      <Competition programId={program.id} loaded={loaded} write={write} />

      <ConfirmButton
        className="min-h-12 rounded-lg border border-border px-4 font-semibold"
        label={t("program.editor.delete")}
        confirmLabel={t("workout.confirmDelete")}
        onConfirm={() => void remove()}
      />
    </section>
  );
}

function WeekCard({ loadedWeek, write }: { loadedWeek: repo.LoadedWeek; write: Write }) {
  const { t } = useTranslation();
  const { week, sessions } = loadedWeek;
  const title = t("program.week", { n: week.position + 1 });
  return (
    <section aria-label={title} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold">{title}</h2>
        <TextField
          className="w-32 flex-1"
          value={week.phase}
          label={t("program.editor.phaseOf", { week: title })}
          maxLength={40}
          onSave={(phase) => void write(() => repo.setPhase(localDb, week.id, phase, now()))}
        />
      </div>
      {sessions.map((s, i) => (
        <SessionCard key={s.session.id} loaded={s} weekTitle={title} first={i === 0} last={i === sessions.length - 1} write={write} />
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary min-h-10 text-sm" onClick={() => void write(() => repo.addSession(localDb, week.id, now()))}>
          {t("program.editor.addSession")}
        </button>
        <button
          type="button"
          className="btn-secondary min-h-10 text-sm"
          aria-label={t("program.editor.duplicateOf", { week: title })}
          onClick={() => void write(() => repo.duplicateWeek(localDb, week.id, now()))}
        >
          {t("program.editor.duplicate")}
        </button>
        <ConfirmButton
          className="ml-auto min-h-10 rounded-lg border border-border px-3 text-sm"
          label={t("program.editor.deleteWeek")}
          confirmLabel={t("workout.block.confirmDelete")}
          onConfirm={() => void write(() => repo.deleteWeek(localDb, week.id, now()))}
        />
      </div>
    </section>
  );
}

type SessionProps = { loaded: repo.LoadedSession; weekTitle: string; first: boolean; last: boolean; write: Write };

function SessionCard({ loaded, weekTitle, first, last, write }: SessionProps) {
  const { t, i18n } = useTranslation();
  const [picking, setPicking] = useState(false);
  const { session, prescriptions } = loaded;
  const title = `${weekTitle} · ${t("program.day", { n: session.position + 1 })}`;

  async function add(exercise: CatalogExercise) {
    await write(() => repo.addPrescription(localDb, session.id, exercise, now()));
    setPicking(false);
  }

  return (
    <section aria-label={title} className="flex flex-col gap-2 border-t border-border pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold">{t("program.day", { n: session.position + 1 })}</h3>
        <TextField
          className="w-28 flex-1"
          value={session.name}
          label={t("program.editor.sessionNameOf", { session: title })}
          maxLength={80}
          onSave={(name) => void write(() => repo.updateSession(localDb, session.id, { name }, now()))}
        />
        <select
          className="h-10 rounded-md border border-border bg-surface px-1 text-sm"
          value={session.weekday ?? ""}
          aria-label={t("program.editor.weekdayOf", { session: title })}
          onChange={(e) =>
            void write(() =>
              repo.updateSession(localDb, session.id, { weekday: e.target.value === "" ? null : Number(e.target.value) }, now()),
            )
          }
        >
          <option value="">{"—"}</option>
          {[0, 1, 2, 3, 4, 5, 6].map((d) => (
            <option key={d} value={d}>
              {weekdayName(d, i18n.language)}
            </option>
          ))}
        </select>
        <MoveButtons
          label={title}
          first={first}
          last={last}
          onMove={(by) => void write(() => repo.moveSession(localDb, session.id, by, now()))}
        />
      </div>
      {prescriptions.length === 0 && <p className="text-sm text-muted">{t("program.emptySession")}</p>}
      <ol className="flex flex-col gap-2">
        {prescriptions.map((rx, i) => (
          <PrescriptionCard key={rx.id} rx={rx} first={i === 0} last={i === prescriptions.length - 1} write={write} />
        ))}
      </ol>
      {picking ? (
        <ExercisePicker onPick={(exercise) => void add(exercise)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary min-h-10 text-sm"
            aria-label={t("program.editor.addExerciseTo", { session: title })}
            onClick={() => setPicking(true)}
          >
            {t("program.editor.addExercise")}
          </button>
          <ConfirmButton
            className="ml-auto min-h-10 rounded-lg border border-border px-3 text-sm"
            label={t("program.editor.deleteSession")}
            confirmLabel={t("workout.block.confirmDelete")}
            onConfirm={() => void write(() => repo.deleteSession(localDb, session.id, now()))}
          />
        </div>
      )}
    </section>
  );
}

function MoveButtons({ label, first, last, onMove }: { label: string; first: boolean; last: boolean; onMove: (by: -1 | 1) => void }) {
  const { t } = useTranslation();
  return (
    <span className="flex gap-1">
      <button type="button" className="h-10 w-9 rounded-md border border-border" disabled={first} aria-label={t("program.editor.moveUp", { label })} onClick={() => onMove(-1)}>
        {"↑"}
      </button>
      <button type="button" className="h-10 w-9 rounded-md border border-border" disabled={last} aria-label={t("program.editor.moveDown", { label })} onClick={() => onMove(1)}>
        {"↓"}
      </button>
    </span>
  );
}

function PrescriptionCard({ rx, first, last, write }: { rx: Prescription; first: boolean; last: boolean; write: Write }) {
  const { t, i18n } = useTranslation();
  const exercises = useExerciseLookup();
  const exercise = exercises.get(rx.exercise_id);
  const name = exercise?.name ?? t("workout.unknownExercise");
  const save = (changes: repo.PrescriptionPatch) => void write(() => repo.updatePrescription(localDb, rx.id, changes, now()));
  const kind = exercise?.load_kind ?? "external";
  const loadLabel = t(loadUnitKey(kind));
  const num = (label: string, value: number | null, parse: (text: string) => number | null | undefined, onSave: (v: number | null) => void, mode: "decimal" | "numeric" = "numeric") => (
    <label className="flex flex-col items-center text-[11px] text-muted">
      {label}
      <NumberField value={value} parse={parse} onSave={onSave} label={t("program.field.of", { field: label, name })} inputMode={mode} />
    </label>
  );
  const rpe = (label: string, value: number | null, onSave: (v: number | null) => void, min: number | null) => (
    <label className="flex flex-col items-center text-[11px] text-muted">
      {label}
      <select
        className="h-10 w-14 rounded-md border border-border bg-surface text-center text-sm text-text"
        value={value ?? ""}
        aria-label={t("program.field.of", { field: label, name })}
        onChange={(e) => onSave(e.target.value === "" ? null : Number(e.target.value))}
      >
        <option value="">{"—"}</option>
        {RPE_OPTIONS.filter((r) => min === null || r >= min).map((r) => (
          <option key={r} value={r}>
            {formatNumber(r, i18n.language)}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold first-letter:uppercase">{name}</span>
        <MoveButtons label={name} first={first} last={last} onMove={(by) => void write(() => repo.movePrescription(localDb, rx.id, by, now()))} />
      </div>
      <div className="flex flex-wrap gap-1">
        {num(t("program.field.sets"), rx.sets, (text) => parseWhole(text, 1, 99) ?? undefined, (sets) => save({ sets: sets as number }))}
        {num(t("program.field.repsMin"), rx.reps_min, (text) => rangeMin(parseWhole(text, 0, 999), rx.reps_max), (reps_min) => save({ reps_min }))}
        {num(t("program.field.repsMax"), rx.reps_max, (text) => rangeMax(parseWhole(text, 0, 999), rx.reps_min), (reps_max) => save({ reps_max }))}
        {num(t("program.field.percentMin"), rx.percent_min, (text) => rangeMin(parseBetween(text, 1, 150), rx.percent_max), (percent_min) => save({ percent_min }), "decimal")}
        {num(t("program.field.percentMax"), rx.percent_max, (text) => rangeMax(parseBetween(text, 1, 150), rx.percent_min), (percent_max) => save({ percent_max }), "decimal")}
        {rpe(t("program.field.rpeMin"), rx.rpe_min, (rpe_min) => save({ rpe_min }), null)}
        {rx.rpe_min !== null && rpe(t("program.field.rpeMax"), rx.rpe_max, (rpe_max) => save({ rpe_max }), rx.rpe_min)}
        {num(loadLabel, rx.load_kg, (text) => parseDecimal0(text), (load_kg) => save({ load_kg }), "decimal")}
        {num(t("program.field.emom"), rx.emom_minutes, (text) => parseWhole(text, 1, 120), (emom_minutes) => save({ emom_minutes }))}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex min-h-10 items-center gap-2">
          <input type="checkbox" checked={rx.amrap} onChange={(e) => save({ amrap: e.target.checked })} />
          {t("program.field.amrap")}
        </label>
        <label className="flex min-h-10 items-center gap-2">
          <input type="checkbox" checked={rx.per_side} onChange={(e) => save({ per_side: e.target.checked })} />
          {t("program.field.perSide")}
        </label>
        <TextField
          className="w-20"
          value={rx.superset_group}
          label={t("program.field.of", { field: t("program.field.superset"), name })}
          maxLength={8}
          onSave={(superset_group) => save({ superset_group })}
        />
      </div>
      <TextField
        value={rx.note}
        label={t("program.field.of", { field: t("program.field.note"), name })}
        maxLength={MAX_TEXT}
        multiline
        onSave={(note) => save({ note })}
      />
      <ConfirmButton
        className="self-end min-h-10 rounded-lg border border-border px-3 text-sm"
        label={t("workout.block.delete")}
        confirmLabel={t("workout.block.confirmDelete")}
        onConfirm={() => void write(() => repo.deletePrescription(localDb, rx.id, now()))}
      />
    </li>
  );
}

const parseDecimal0 = (text: string) => parseBetween(text, 0, MAX_LOAD_KG);

/** The Reference Max per Exercise, with the best e1RM offered as a one-tap suggestion. */
function ReferenceMaxes({ exerciseIds, maxes, write }: { exerciseIds: string[]; maxes: Map<string, ReferenceMax>; write: Write }) {
  const { t, i18n } = useTranslation();
  const exercises = useExerciseLookup();
  const suggestions = useReferenceSuggestions(exerciseIds);
  /** Suggestions accepted here, so the field shows the new value at once. */
  const [accepted, setAccepted] = useState<Record<string, number>>({});
  const shown = exerciseIds.filter((id) => {
    const kind = exercises.get(id)?.load_kind;
    return kind !== "bodyweight" && kind !== "timed";
  });

  return (
    <section aria-labelledby="reference-maxes" className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3">
      <h2 id="reference-maxes" className="text-lg font-bold">
        {t("program.maxes.title")}
      </h2>
      <p className="text-sm text-muted">{t("program.maxes.hint")}</p>
      {shown.length === 0 && <p className="text-sm text-muted">{t("program.maxes.none")}</p>}
      <ul className="flex flex-col gap-2">
        {shown.map((id) => {
          const exercise = exercises.get(id);
          const name = exercise?.name ?? t("workout.unknownExercise");
          const current = maxes.get(id)?.max_kg ?? null;
          const suggestion = suggestions.data?.get(id);
          const unit = t(loadUnitKey(exercise?.load_kind ?? "external"));
          return (
            <li key={id} className="flex flex-wrap items-center gap-2">
              <span className="flex-1 font-semibold first-letter:uppercase">{name}</span>
              <span className="text-xs text-muted">{unit}</span>
              <NumberField
                key={`${id}:${accepted[id] ?? ""}`}
                value={accepted[id] ?? current}
                parse={parseDecimal0}
                onSave={(kg) => void write(() => repo.setReferenceMax(localDb, id, kg, now()))}
                label={t("program.maxes.of", { name })}
                className="w-20"
              />
              {suggestion !== undefined && suggestion !== current && (
                <button
                  type="button"
                  className="btn-secondary min-h-10 text-sm"
                  onClick={() =>
                    void write(() => repo.setReferenceMax(localDb, id, suggestion, now())).then(() => setAccepted((a) => ({ ...a, [id]: suggestion })))
                  }
                >
                  {t("program.maxes.suggest", { kg: formatNumber(suggestion, i18n.language) })}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The optional Competition target and its Attempt Plan: opener, 2nd, 3rd and the rules. */
function Competition({ programId, loaded, write }: { programId: string; loaded: repo.LoadedProgram; write: Write }) {
  const { t } = useTranslation();
  const [picking, setPicking] = useState(false);
  const { program, attemptPlans } = loaded;
  return (
    <section aria-labelledby="competition" className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3">
      <h2 id="competition" className="text-lg font-bold">
        {t("program.competition.title")}
      </h2>
      <TextField
        value={program.competition_name}
        label={t("program.competition.name")}
        maxLength={120}
        onSave={(competition_name) => void write(() => repo.updateProgram(localDb, programId, { competition_name }, now()))}
      />
      <input
        type="date"
        className="field"
        value={program.competition_date ?? ""}
        aria-label={t("program.competition.date")}
        onChange={(e) =>
          void write(() => repo.updateProgram(localDb, programId, { competition_date: e.target.value || null }, now()))
        }
      />
      <h3 className="font-semibold">{t("program.competition.attempts")}</h3>
      <ul className="flex flex-col gap-2">
        {attemptPlans.map((plan) => (
          <AttemptRow key={plan.id} plan={plan} write={write} />
        ))}
      </ul>
      {picking ? (
        <ExercisePicker
          onPick={(exercise) =>
            void write(() => repo.addAttemptPlan(localDb, programId, exercise.id, now())).then(() => setPicking(false))
          }
        />
      ) : (
        <button type="button" className="btn-secondary min-h-10 text-sm" onClick={() => setPicking(true)}>
          {t("program.competition.addLift")}
        </button>
      )}
    </section>
  );
}

function AttemptRow({ plan, write }: { plan: AttemptPlan; write: Write }) {
  const { t } = useTranslation();
  const exercises = useExerciseLookup();
  const name = exercises.get(plan.exercise_id)?.name ?? t("workout.unknownExercise");
  const save = (changes: repo.AttemptPatch) => void write(() => repo.updateAttemptPlan(localDb, plan.id, changes, now()));
  const field = (key: "opener_kg" | "second_kg" | "third_kg") => (
    <label className="flex flex-col items-center text-[11px] text-muted">
      {t(`program.competition.${key}`)}
      <NumberField
        value={plan[key]}
        parse={parseDecimal0}
        onSave={(kg) => save({ [key]: kg })}
        label={t("program.field.of", { field: t(`program.competition.${key}`), name })}
      />
    </label>
  );
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-2">
      <span className="font-semibold first-letter:uppercase">{name}</span>
      <div className="flex gap-2">
        {field("opener_kg")}
        {field("second_kg")}
        {field("third_kg")}
      </div>
      <TextField
        value={plan.rules}
        label={t("program.field.of", { field: t("program.competition.rules"), name })}
        maxLength={MAX_TEXT}
        multiline
        onSave={(rules) => save({ rules })}
      />
      <ConfirmButton
        className="self-end min-h-10 rounded-lg border border-border px-3 text-sm"
        label={t("workout.block.delete")}
        confirmLabel={t("workout.block.confirmDelete")}
        onConfirm={() => void write(() => repo.deleteAttemptPlan(localDb, plan.id, now()))}
      />
    </li>
  );
}
