import { useTranslation } from "react-i18next";
import type { CatalogExercise, LoadKind } from "../catalog/types";
import { MyNote, NoteContext } from "../notes/BlockNotes";
import type { ExerciseMemory } from "../notes/repo";
import { ConfirmButton } from "./ConfirmButton";
import { describeSet, formatNumber } from "./format";
import { MAX_LOAD_KG, RPE_OPTIONS, isBlockDone, isWarmup, needsBodyweight, parseDecimal, parseReps, sameSetLastTime, setRows, totalMass } from "./logic";
import { NumberField } from "./NumberField";
import { type LoadedBlock, MAX_DROP_STEP, type SetPatch } from "./repo";
import { SchemaSlot } from "./SchemaSlot";
import type { WorkoutSet, WorkoutSetType } from "./types";
import type { LiftVideo } from "../videos/types";

// An Attempt is never cycled into or out of: only a Competition creates one (#39).
const NEXT_TYPE: Record<WorkoutSetType, WorkoutSetType> = { working: "warmup", warmup: "amrap", amrap: "drop", drop: "working", attempt: "attempt" };
const MAX_DURATION_S = 86_400;
const NO_CLIPS = new Map<string, LiftVideo[]>();

export type BlockActions = {
  toggleOpen: () => void;
  update: (set: WorkoutSet, changes: SetPatch) => void;
  /** Change a set's type; a Drop Set gains or loses its load steps. */
  setType: (set: WorkoutSet, type: WorkoutSetType) => void;
  addDropStep: (set: WorkoutSet) => void;
  tick: (set: WorkoutSet) => void;
  addSet: () => void;
  /** Choose warm-ups to put first. */
  addWarmups: () => void;
  deleteSet: (set: WorkoutSet) => void;
  setPerSide: (perSide: boolean) => void;
  deleteBlock: () => void;
  /** Open the set's Lift Videos (#40): play them, or attach one. */
  openVideos: (set: WorkoutSet) => void;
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
  /** Live Lift Videos by set id. */
  clips?: Map<string, LiftVideo[]>;
  /** The coach's note on the Prescription. */
  coach?: string | null;
  memory?: ExerciseMemory;
};

/** One Exercise of the timeline: a logbook table while open, chips once closed. */
export function BlockNode({ loaded, exercise, open, lastTime, bodyweightKg, actions, target = null, clips = NO_CLIPS, coach = null, memory }: Props) {
  const { t } = useTranslation();
  const { sets } = loaded;
  const done = isBlockDone(sets);
  const name = exercise?.name ?? t("workout.unknownExercise");
  const kind: LoadKind = exercise?.load_kind ?? "external";

  return (
    <li className="relative pb-6 pl-6">
      <span
        aria-hidden="true"
        className={`absolute top-1.5 left-0 h-3.5 w-3.5 border-[3px] ${done ? "border-hot bg-hot-fill" : "border-text bg-bg"}`}
      />
      <button
        type="button"
        onClick={actions.toggleOpen}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <h3 className="lift-name first-letter:uppercase">{name}</h3>
        <span className="shrink-0 bg-bg px-2 py-0.5 text-xs font-semibold text-muted">
          {open ? t("workout.block.close") : done ? t("workout.block.edit") : t("workout.block.log")}
        </span>
      </button>
      {target && (
        <p className="mt-1 text-sm text-muted">
          {t("workout.target.line", { target: target.line })}
        </p>
      )}
      <NoteContext coach={coach} memory={memory} open={open} />
      {open ? (
        <OpenBlock {...{ loaded, kind, name, lastTime, bodyweightKg, actions, target, clips }} />
      ) : (
        <BlockChips sets={sets} kind={kind} label={t("workout.block.chips", { name })} clips={clips} />
      )}
      <MyNote loaded={loaded} exerciseId={exercise?.id ?? loaded.block.exercise_id} name={name} open={open} />
    </li>
  );
}

/** A closed block's sets as chips: done ones filled, Uncounted ones struck through. */
export function BlockChips({
  sets,
  kind,
  label,
  prefix = "",
  clips = NO_CLIPS,
}: {
  sets: WorkoutSet[];
  kind: LoadKind;
  label: string;
  prefix?: string;
  clips?: Map<string, LiftVideo[]>;
}) {
  const { t, i18n } = useTranslation();
  const rows = setRows(sets);
  return (
    <ul aria-label={label} className="mt-2 flex flex-wrap gap-1.5">
      {rows
        .filter(({ set }) => set.drop_step === 0)
        .map(({ set, number }) => {
          const steps = rows.filter((r) => r.set.position === set.position && r.set.side === set.side).length;
          return (
            <li
              key={set.id}
              className={`min-h-9 rounded-lg border figure px-2 py-1 text-lg leading-6 whitespace-nowrap ${
                set.done_at ? "border-hot bg-ok bg-hot-fill text-accent-text" : "border-dashed border-muted text-muted"
              } ${set.uncounted ? "line-through decoration-2" : ""}`}
            >
              {`${prefix}${isWarmup(set) ? t("workout.setTypeShort.warmup") : ""}${number}${set.side ? t(`workout.side.${set.side}`) : ""} · ${describeSet(kind, set, t, i18n.language)}`}
              {set.set_type === "drop" && ` · ${t("workout.drop.steps", { count: steps })}`}
              {clips.has(set.id) && <span aria-hidden="true">{" 🎥"}</span>}
            </li>
          );
        })}
    </ul>
  );
}

type OpenProps = Omit<Props, "exercise" | "open" | "target" | "coach" | "memory"> & {
  kind: LoadKind;
  name: string;
  target: BlockTarget | null;
  /** Inside a Superset: rounds are added for the whole group, and the group is removed whole. */
  inGroup?: boolean;
};

/** An open block's logbook table, with its Drop Set steps as sub-rows. */
export function OpenBlock({ loaded, kind, name, lastTime, bodyweightKg, actions, target, inGroup = false, clips = NO_CLIPS }: OpenProps) {
  const { t, i18n } = useTranslation();
  const rows = setRows(loaded.sets);
  const lang = i18n.language;
  const timed = kind === "timed";
  const loadHeader =
    kind === "weighted_bodyweight" ? t("workout.table.addedKg") : kind === "assisted" ? t("workout.table.assistKg") : t("workout.table.kg");

  return (
    <div className="unfold mt-2 flex flex-col gap-2">
      <SchemaSlot exerciseId={loaded.block.exercise_id} />
      <div className="relative overflow-x-auto">
        <table className="w-full border-collapse text-sm" aria-label={t("workout.block.table", { name })}>
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="px-px py-1 font-semibold">{t("workout.table.set")}</th>
              <th className="px-px py-1 font-semibold">{loadHeader}</th>
              <th className="px-px py-1 font-semibold">{timed ? t("workout.table.seconds") : t("workout.table.reps")}</th>
              <th className="px-px py-1 font-semibold">{t("workout.table.rpe")}</th>
              <th className="px-px py-1">
                <span className="sr-only">{t("workout.table.done")}</span>
              </th>
              <th className="px-px py-1">
                <span className="sr-only">{t("workout.table.uncounted")}</span>
              </th>
              <th className="px-px py-1">
                <span className="sr-only">{t("workout.table.videos")}</span>
              </th>
              <th className="px-px py-1">
                <span className="sr-only">{t("workout.table.delete")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.flatMap(({ set, number }, index) => {
              const setLabel = `${isWarmup(set) ? t("workout.setTypeShort.warmup") : ""}${number}${set.side ? ` ${t(`workout.side.${set.side}`)}` : ""}`;
              const step = set.drop_step > 0;
              const label = step ? t("workout.drop.stepOf", { label: setLabel, step: set.drop_step + 1 }) : setLabel;
              const hint = step ? undefined : sameSetLastTime(lastTime, { set, number });
              // After a Drop Set's last row (both sides), a row to add a load step.
              const lastOfDrop =
                set.set_type === "drop" && rows[index + 1]?.set.position !== set.position && set.drop_step < MAX_DROP_STEP;
              const total = needsBodyweight(kind) ? totalMass(kind, set.load_kg, set.bodyweight_kg ?? bodyweightKg) : null;
              const row = (
                <tr
                  key={set.id}
                  className={`set-row ${step ? "" : "border-t"} border-border ${set.done_at ? "row-done" : ""} ${set.uncounted ? "opacity-60" : ""}`}
                >
                  <td className="px-px py-1">
                    {step ? (
                      <span className="block pl-2 text-xs font-bold text-muted">{`↳ ${set.drop_step + 1}`}</span>
                    ) : (
                      <button
                        type="button"
                        className="min-h-9 min-w-9 rounded-md border border-border bg-bg px-1 figure text-base"
                        onClick={() => actions.setType(set, NEXT_TYPE[set.set_type])}
                        aria-label={t("workout.table.setLabel", { label, type: t(`workout.setType.${set.set_type}`) })}
                      >
                        {set.set_type === "working" || isWarmup(set) ? label : `${t(`workout.setTypeShort.${set.set_type}`)}${set.side ? ` ${t(`workout.side.${set.side}`)}` : ""}`}
                      </button>
                    )}
                  </td>
                  <td className="px-px py-1">
                    {kind === "bodyweight" ? (
                      <span className="text-xs text-muted">{t("workout.bodyweightShort")}</span>
                    ) : (
                      <div className="flex flex-col items-center">
                        <NumberField
                          value={set.load_kg}
                          parse={(text) => parseDecimal(text, MAX_LOAD_KG)}
                          onSave={(load_kg) => actions.update(set, { load_kg })}
                          label={t("workout.table.loadOf", { label })}
                          placeholder={hint?.load_kg != null ? formatNumber(hint.load_kg, lang) : undefined}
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
                  <td className="px-px py-1">
                    {timed ? (
                      <NumberField
                        value={set.duration_s}
                        parse={(text) => parseDecimal(text, MAX_DURATION_S)}
                        onSave={(duration_s) => actions.update(set, { duration_s })}
                        label={t("workout.table.secondsOf", { label })}
                        placeholder={hint?.duration_s != null ? formatNumber(hint.duration_s, lang) : undefined}
                      />
                    ) : (
                      <div className="flex flex-col items-center">
                        <NumberField
                          value={set.reps}
                          parse={parseReps}
                          onSave={(reps) => actions.update(set, { reps })}
                          label={t("workout.table.repsOf", { label })}
                          inputMode="numeric"
                          placeholder={hint?.reps != null ? String(hint.reps) : undefined}
                        />
                        {target?.reps && set.set_type !== "warmup" && (
                          <span className="text-[10px] whitespace-nowrap text-muted">
                            {t("workout.target.cell", { value: target.reps })}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-px py-1">
                    <select
                      className="h-10 w-12 rounded-md border border-border bg-surface text-center text-sm"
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
                  <td className="px-px py-1">
                    <button
                      type="button"
                      className={`h-10 w-9 rounded-lg border-2 font-extrabold ${
                        set.done_at ? "stamp border-hot bg-ok bg-hot-fill text-accent-text" : "border-border"
                      }`}
                      aria-pressed={set.done_at !== null}
                      aria-label={t("workout.table.doneOf", { label })}
                      onClick={() => actions.tick(set)}
                    >
                      {"✓"}
                    </button>
                  </td>
                  <td className="px-px py-1">
                    {!step && (
                    <button
                      type="button"
                      className={`h-9 min-w-8 rounded-md border px-1 text-[11px] font-bold ${
                        set.uncounted ? "border-hot bg-hot-fill text-accent-text" : "border-border text-muted"
                      }`}
                      aria-pressed={set.uncounted}
                      aria-label={t("workout.table.uncountedOf", { label })}
                      onClick={() => actions.update(set, { uncounted: !set.uncounted })}
                    >
                      {t("workout.table.uncountedShort")}
                    </button>
                    )}
                  </td>
                  <td className="px-px py-1">
                    <VideoButton label={label} count={clips.get(set.id)?.length ?? 0} onClick={() => actions.openVideos(set)} />
                  </td>
                  <td className="px-px py-1">
                    {set.side !== "right" && (
                      <button
                        type="button"
                        className="h-9 w-7 text-lg text-muted"
                        aria-label={t("workout.table.deleteOf", { label: step || isWarmup(set) ? label : String(number) })}
                        onClick={() => actions.deleteSet(set)}
                      >
                        {"×"}
                      </button>
                    )}
                  </td>
                </tr>
              );
              if (!lastOfDrop) return [row];
              return [
                row,
                <tr key={`${set.id}-step`}>
                  <td colSpan={8} className="px-px pb-1">
                    <button
                      type="button"
                      className="min-h-9 rounded-md border border-dashed border-border px-2 text-xs font-semibold"
                      aria-label={t("workout.drop.addStepOf", { label: String(number) })}
                      onClick={() => actions.addDropStep(set)}
                    >
                      {t("workout.drop.addStep")}
                    </button>
                  </td>
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!inGroup && (
          <button type="button" className="btn-secondary min-h-10 text-sm" onClick={actions.addSet}>
            {t("workout.block.addSet")}
          </button>
        )}
        {!timed && (
          <button type="button" className="btn-secondary min-h-10 text-sm" onClick={actions.addWarmups}>
            {t("warmup.open")}
          </button>
        )}
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={loaded.block.per_side}
            onChange={(e) => actions.setPerSide(e.target.checked)}
          />
          {t("workout.block.perSide")}
        </label>
        {!inGroup && (
          <ConfirmButton
            className="ml-auto min-h-10 rounded-lg border border-border px-3 text-sm"
            label={t("workout.block.delete")}
            confirmLabel={t("workout.block.confirmDelete")}
            onConfirm={actions.deleteBlock}
          />
        )}
      </div>
    </div>
  );
}

/** The 🎥 of a set row: empty until a video is attached, filled after; tapping plays or attaches. */
function VideoButton({ label, count, onClick }: { label: string; count: number; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className={`h-9 w-8 rounded-lg border text-base ${count > 0 ? "border-accent bg-accent/15" : "border-border opacity-50"}`}
      aria-label={count > 0 ? t("videos.button.filled", { label, count }) : t("videos.button.empty", { label })}
      onClick={onClick}
    >
      {"🎥"}
    </button>
  );
}
