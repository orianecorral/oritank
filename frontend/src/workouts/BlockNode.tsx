import { useTranslation } from "react-i18next";
import type { CatalogExercise, LoadKind } from "../catalog/types";
import { ConfirmButton } from "./ConfirmButton";
import { describeSet, formatNumber } from "./format";
import { MAX_LOAD_KG, RPE_OPTIONS, isBlockDone, needsBodyweight, parseDecimal, parseReps, setRows, totalMass } from "./logic";
import { NumberField } from "./NumberField";
import type { LoadedBlock, SetPatch } from "./repo";
import { SchemaSlot } from "./SchemaSlot";
import type { WorkoutSet, WorkoutSetType } from "./types";

const NEXT_TYPE: Record<WorkoutSetType, WorkoutSetType> = { working: "warmup", warmup: "amrap", amrap: "working" };
const MAX_DURATION_S = 86_400;

export type BlockActions = {
  toggleOpen: () => void;
  update: (set: WorkoutSet, changes: SetPatch) => void;
  tick: (set: WorkoutSet) => void;
  addSet: () => void;
  deleteSet: (set: WorkoutSet) => void;
  setPerSide: (perSide: boolean) => void;
  deleteBlock: () => void;
};

/** What the block's Prescription asks for (#33): the whole line and each set's load and reps. */
export type BlockTarget = { line: string; load: string | null; reps: string | null };

type Props = {
  loaded: LoadedBlock;
  /** Set when the block follows a Prescription. */
  target?: BlockTarget | null;
  exercise: CatalogExercise | undefined;
  open: boolean;
  lastTime: WorkoutSet[];
  /** The latest Weigh-in, for the total of sets not yet ticked. */
  bodyweightKg: number | null;
  actions: BlockActions;
};

/** One Exercise of the timeline: a logbook table while open, chips once closed. */
export function BlockNode({ loaded, exercise, open, lastTime, bodyweightKg, actions, target = null }: Props) {
  const { t, i18n } = useTranslation();
  const { sets } = loaded;
  const done = isBlockDone(sets);
  const name = exercise?.name ?? t("workout.unknownExercise");
  const kind: LoadKind = exercise?.load_kind ?? "external";
  const rows = setRows(sets);

  return (
    <li className="relative pb-6 pl-6">
      <span
        aria-hidden="true"
        className={`absolute top-1.5 left-0 h-3.5 w-3.5 rounded-full border-[3px] ${done ? "border-ok bg-ok" : "border-text bg-bg"}`}
      />
      <button
        type="button"
        onClick={actions.toggleOpen}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <h3 className="text-lg leading-tight font-extrabold first-letter:uppercase">{name}</h3>
        <span className="shrink-0 rounded-full bg-bg px-2 py-0.5 text-xs font-semibold text-muted">
          {open ? t("workout.block.close") : done ? t("workout.block.edit") : t("workout.block.log")}
        </span>
      </button>
      {target && (
        <p className="mt-1 text-sm text-muted">
          {t("workout.target.line", { target: target.line })}
        </p>
      )}
      {open ? (
        <OpenBlock {...{ loaded, kind, name, lastTime, bodyweightKg, actions, rows, target }} />
      ) : (
        <ul aria-label={t("workout.block.chips", { name })} className="mt-2 flex flex-wrap gap-1.5">
          {rows.map(({ set, number }) => (
            <li
              key={set.id}
              className={`min-h-9 rounded-lg border px-2 py-1 text-sm font-bold whitespace-nowrap ${
                set.done_at ? "border-ok bg-ok text-accent-text" : "border-dashed border-muted text-muted"
              } ${set.uncounted ? "line-through decoration-2" : ""}`}
            >
              {`${number}${set.side ? t(`workout.side.${set.side}`) : ""} · ${describeSet(kind, set, t, i18n.language)}`}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

type OpenProps = Omit<Props, "exercise" | "open" | "target"> & {
  kind: LoadKind;
  name: string;
  rows: ReturnType<typeof setRows>;
  target: BlockTarget | null;
};

function OpenBlock({ loaded, kind, name, lastTime, bodyweightKg, actions, rows, target }: OpenProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const timed = kind === "timed";
  const loadHeader =
    kind === "weighted_bodyweight" ? t("workout.table.addedKg") : kind === "assisted" ? t("workout.table.assistKg") : t("workout.table.kg");

  return (
    <div className="mt-2 flex flex-col gap-2">
      <SchemaSlot exerciseId={loaded.block.exercise_id} />
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm" aria-label={t("workout.block.table", { name })}>
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="px-0.5 py-1 font-semibold">{t("workout.table.set")}</th>
              <th className="px-0.5 py-1 font-semibold">{t("workout.table.lastTime")}</th>
              <th className="px-0.5 py-1 font-semibold">{loadHeader}</th>
              <th className="px-0.5 py-1 font-semibold">{timed ? t("workout.table.seconds") : t("workout.table.reps")}</th>
              <th className="px-0.5 py-1 font-semibold">{t("workout.table.rpe")}</th>
              <th className="px-0.5 py-1">
                <span className="sr-only">{t("workout.table.done")}</span>
              </th>
              <th className="px-0.5 py-1">
                <span className="sr-only">{t("workout.table.uncounted")}</span>
              </th>
              <th className="px-0.5 py-1">
                <span className="sr-only">{t("workout.table.delete")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ set, number }) => {
              const label = `${number}${set.side ? ` ${t(`workout.side.${set.side}`)}` : ""}`;
              const hint = lastTime[number - 1];
              const total = needsBodyweight(kind) ? totalMass(kind, set.load_kg, set.bodyweight_kg ?? bodyweightKg) : null;
              return (
                <tr
                  key={set.id}
                  className={`border-t border-border ${set.done_at ? "bg-ok/10" : ""} ${set.uncounted ? "opacity-60" : ""}`}
                >
                  <td className="px-0.5 py-1">
                    <button
                      type="button"
                      className="min-h-9 min-w-9 rounded-md border border-border bg-bg px-1 text-xs font-extrabold"
                      onClick={() => actions.update(set, { set_type: NEXT_TYPE[set.set_type] })}
                      aria-label={t("workout.table.setLabel", { label, type: t(`workout.setType.${set.set_type}`) })}
                    >
                      {set.set_type === "working" ? label : `${t(`workout.setTypeShort.${set.set_type}`)}${set.side ? ` ${t(`workout.side.${set.side}`)}` : ""}`}
                    </button>
                  </td>
                  <td className="px-0.5 py-1 text-xs whitespace-nowrap text-muted">
                    {hint ? describeSet(kind, hint, t, lang) : "—"}
                  </td>
                  <td className="px-0.5 py-1">
                    {kind === "bodyweight" ? (
                      <span className="text-xs text-muted">{t("workout.bodyweightShort")}</span>
                    ) : (
                      <div className="flex flex-col items-center">
                        <NumberField
                          value={set.load_kg}
                          parse={(text) => parseDecimal(text, MAX_LOAD_KG)}
                          onSave={(load_kg) => actions.update(set, { load_kg })}
                          label={t("workout.table.loadOf", { label })}
                        />
                        {total !== null && (
                          <span className="text-[10px] whitespace-nowrap text-muted">
                            {t("workout.total", { kg: formatNumber(total, lang) })}
                          </span>
                        )}
                        {target?.load && set.set_type !== "warmup" && (
                          <span className="text-[10px] whitespace-nowrap text-muted">
                            {t("workout.target.cell", { value: target.load })}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-0.5 py-1">
                    {timed ? (
                      <NumberField
                        value={set.duration_s}
                        parse={(text) => parseDecimal(text, MAX_DURATION_S)}
                        onSave={(duration_s) => actions.update(set, { duration_s })}
                        label={t("workout.table.secondsOf", { label })}
                      />
                    ) : (
                      <div className="flex flex-col items-center">
                        <NumberField
                          value={set.reps}
                          parse={parseReps}
                          onSave={(reps) => actions.update(set, { reps })}
                          label={t("workout.table.repsOf", { label })}
                          inputMode="numeric"
                        />
                        {target?.reps && set.set_type !== "warmup" && (
                          <span className="text-[10px] whitespace-nowrap text-muted">
                            {t("workout.target.cell", { value: target.reps })}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-0.5 py-1">
                    <select
                      className="h-10 w-14 rounded-md border border-border bg-surface text-center text-sm"
                      value={set.rpe ?? ""}
                      onChange={(e) => actions.update(set, { rpe: e.target.value === "" ? null : Number(e.target.value) })}
                      aria-label={t("workout.table.rpeOf", { label })}
                    >
                      <option value="">{"—"}</option>
                      {RPE_OPTIONS.map((rpe) => (
                        <option key={rpe} value={rpe}>
                          {formatNumber(rpe, lang)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-0.5 py-1">
                    <button
                      type="button"
                      className={`h-10 w-10 rounded-lg border-2 font-extrabold ${
                        set.done_at ? "border-ok bg-ok text-accent-text" : "border-border"
                      }`}
                      aria-pressed={set.done_at !== null}
                      aria-label={t("workout.table.doneOf", { label })}
                      onClick={() => actions.tick(set)}
                    >
                      {"✓"}
                    </button>
                  </td>
                  <td className="px-0.5 py-1">
                    <button
                      type="button"
                      className={`rounded-md border px-1 py-1 text-[11px] font-bold ${
                        set.uncounted ? "border-accent bg-accent text-accent-text" : "border-border text-muted"
                      }`}
                      aria-pressed={set.uncounted}
                      aria-label={t("workout.table.uncountedOf", { label })}
                      onClick={() => actions.update(set, { uncounted: !set.uncounted })}
                    >
                      {t("workout.table.uncountedShort")}
                    </button>
                  </td>
                  <td className="px-0.5 py-1">
                    {set.side !== "right" && (
                      <button
                        type="button"
                        className="h-9 w-7 text-lg text-muted"
                        aria-label={t("workout.table.deleteOf", { label: String(number) })}
                        onClick={() => actions.deleteSet(set)}
                      >
                        {"×"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary min-h-10 text-sm" onClick={actions.addSet}>
          {t("workout.block.addSet")}
        </button>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={loaded.block.per_side}
            onChange={(e) => actions.setPerSide(e.target.checked)}
          />
          {t("workout.block.perSide")}
        </label>
        <ConfirmButton
          className="ml-auto min-h-10 rounded-lg border border-border px-3 text-sm"
          label={t("workout.block.delete")}
          confirmLabel={t("workout.block.confirmDelete")}
          onConfirm={actions.deleteBlock}
        />
      </div>
    </div>
  );
}
