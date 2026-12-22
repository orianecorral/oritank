import { useTranslation } from "react-i18next";
import type { CatalogExercise } from "../catalog/types";
import { type BlockActions, type BlockTarget, BlockChips, OpenBlock } from "./BlockNode";
import { MyNote, NoteContext } from "../notes/BlockNotes";
import type { ExerciseMemory } from "../notes/repo";
import { ConfirmButton } from "./ConfirmButton";
import { type TimelineItem, isItemDone, supersetLetter } from "./groups";
import type { WorkoutBlock, WorkoutSet } from "./types";
import type { LiftVideo } from "../videos/types";

type Props = {
  item: TimelineItem;
  open: boolean;
  exercises: ReadonlyMap<string, CatalogExercise>;
  lastTime: ReadonlyMap<string, WorkoutSet[]>;
  bodyweightKg: number | null;
  actionsFor: (block: WorkoutBlock) => BlockActions;
  targetFor: (block: WorkoutBlock) => BlockTarget | null;
  /** The coach's note on the block's Prescription. */
  coachFor?: (block: WorkoutBlock) => string | null;
  memory?: ReadonlyMap<string, ExerciseMemory>;
  toggleOpen: () => void;
  addRound: () => void;
  deleteGroup: () => void;
  /** Live Lift Videos by set id (#40). */
  clips?: Map<string, LiftVideo[]>;
};

/**
 * A Superset (#30): one timeline block with a coloured rail and a logbook table per Exercise,
 * lettered A, B, C… Round r is set r of every table; "+ Round" adds one to each.
 */
export function SupersetNode({ item, open, exercises, lastTime, bodyweightKg, actionsFor, targetFor, coachFor, memory, toggleOpen, addRound, deleteGroup, clips }: Props) {
  const { t } = useTranslation();
  const done = isItemDone(item);
  const members = item.blocks.map(({ block }, i) => ({
    block,
    letter: supersetLetter(i),
    exercise: exercises.get(block.exercise_id),
    name: exercises.get(block.exercise_id)?.name ?? t("workout.unknownExercise"),
  }));

  return (
    <li className="relative pb-6 pl-6">
      <span
        aria-hidden="true"
        className={`absolute top-1.5 left-0 h-3.5 w-3.5 border-[3px] ${done ? "border-hot bg-hot-fill" : "border-accent bg-bg"}`}
      />
      <button type="button" onClick={toggleOpen} aria-expanded={open} className="flex w-full items-center justify-between gap-2 text-left">
        <span className="flex flex-col">
          <span className="text-xs font-bold tracking-wide text-accent uppercase">{t("workout.group.superset")}</span>
          <span className="lift-name first-letter:uppercase">
            {members.map((m) => t("workout.group.member", { letter: m.letter, name: m.name })).join(" / ")}
          </span>
        </span>
        <span className="shrink-0 bg-bg px-2 py-0.5 text-xs font-semibold text-muted">
          {open ? t("workout.block.close") : done ? t("workout.block.edit") : t("workout.block.log")}
        </span>
      </button>
      <div data-testid="superset-rail" className="mt-2 flex flex-col gap-3 border-l-4 border-accent pl-3">
        {members.map((m, i) => {
          const loaded = item.blocks[i]!;
          const label = t("workout.group.member", { letter: m.letter, name: m.name });
          const target = targetFor(m.block);
          return (
            <div key={m.block.id}>
              {open && <h4 className="font-bold first-letter:uppercase">{label}</h4>}
              {target && open && <p className="text-sm text-muted">{t("workout.target.line", { target: target.line })}</p>}
              <NoteContext coach={coachFor?.(m.block) ?? null} memory={memory?.get(m.block.exercise_id)} open={open} />
              {open ? (
                <OpenBlock
                  loaded={loaded}
                  kind={m.exercise?.load_kind ?? "external"}
                  name={label}
                  lastTime={lastTime.get(m.block.exercise_id) ?? []}
                  bodyweightKg={bodyweightKg}
                  actions={actionsFor(m.block)}
                  target={target}
                  clips={clips}
                  inGroup
                />
              ) : (
                <BlockChips sets={loaded.sets} kind={m.exercise?.load_kind ?? "external"} label={t("workout.block.chips", { name: label })} prefix={m.letter} clips={clips} />
              )}
              <MyNote loaded={loaded} exerciseId={m.exercise?.id ?? m.block.exercise_id} name={label} open={open} />
            </div>
          );
        })}
      </div>
      {open && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary min-h-10 text-sm" onClick={addRound}>
            {t("workout.group.addRound")}
          </button>
          <ConfirmButton
            className="ml-auto min-h-10 rounded-lg border border-border px-3 text-sm"
            label={t("workout.group.delete")}
            confirmLabel={t("workout.group.confirmDelete")}
            onConfirm={deleteGroup}
          />
        </div>
      )}
    </li>
  );
}
