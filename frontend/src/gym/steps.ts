/**
 * Gym Mode as pure rules: the Workout read one set at a time. A left/right pair is two steps, a
 * Drop Set is one, a Superset goes round by round (A1, B1, A2…) and an EMOM is a single step that
 * shows its own clock. Warm-ups come first, each Exercise's together.
 */
import type { LoadKind } from "../catalog/types";
import type { Prescription } from "../programs/types";
import { prefillReps } from "../programs/logic";
import { type TimelineItem, emomMinutes, isItemDone } from "../workouts/groups";
import { isWarmup, setRows } from "../workouts/logic";
import type { WorkoutBlock, WorkoutSet } from "../workouts/types";

export type SetStep = {
  kind: "set";
  /** The id of the set (of a Drop Set, its first load). */
  id: string;
  item: TimelineItem;
  /** The block's place in its group. */
  blockIndex: number;
  block: WorkoutBlock;
  /** 1, 2, 3… of `total` in this block, warm-ups and other sets apart. */
  number: number;
  total: number;
  set: WorkoutSet;
  /** A Drop Set's later loads, in order. */
  drops: WorkoutSet[];
  done: boolean;
  /** Steps of one round share it: no rest between them. */
  round: string;
};

export type EmomStep = { kind: "emom"; id: string; item: TimelineItem; done: boolean; round: string };
export type GymStep = SetStep | EmomStep;

export function gymSteps(items: readonly TimelineItem[]): GymStep[] {
  return items.flatMap((item): GymStep[] => {
    if (item.kind === "emom") return [{ kind: "emom", id: item.id, item, done: isItemDone(item), round: item.id }];
    const blocks = item.blocks.map(({ block, sets }, blockIndex) => {
      const rows = setRows(sets);
      const totalOf = (warmup: boolean) => Math.max(0, ...rows.filter((r) => isWarmup(r.set) === warmup).map((r) => r.number));
      return rows
        .filter(({ set }) => set.drop_step === 0)
        .map(({ set, number }): SetStep => ({
          kind: "set",
          id: set.id,
          item,
          blockIndex,
          block,
          number,
          total: totalOf(isWarmup(set)),
          set,
          drops: rows.map((r) => r.set).filter((s) => s.drop_step > 0 && s.position === set.position && s.side === set.side),
          done: set.done_at !== null,
          round: isWarmup(set) ? `${item.id}:${block.id}:${number}` : `${item.id}:${number}`,
        }));
    });
    if (blocks.length === 1) return blocks[0]!; // in the logbook's order
    // The warm-ups of A, then of B…; then rounds first, A, B, C…; the sort is stable, so left stays before right.
    const [warmups, rounds] = [blocks.flat().filter((s) => isWarmup(s.set)), blocks.flat().filter((s) => !isWarmup(s.set))];
    return [...warmups, ...rounds.sort((a, b) => a.number - b.number || a.blockIndex - b.blockIndex)];
  });
}

/** When a step was last worked on; empty when it was not. */
function doneAt(step: GymStep): string {
  const sets = step.kind === "set" ? [step.set] : emomMinutes(step.item).flatMap((m) => m.sets);
  return sets.reduce((latest, s) => (s.done_at !== null && s.done_at > latest ? s.done_at : latest), "");
}

/**
 * The step to do now: the first one not done after the last one done, so an Exercise skipped
 * because its rack was taken comes back at the end. Null when everything is done.
 */
export function currentStep(steps: readonly GymStep[]): GymStep | null {
  let from = -1;
  let latest = "";
  steps.forEach((step, i) => {
    const at = doneAt(step);
    if (at !== "" && at >= latest) [from, latest] = [i, at];
  });
  if (from >= 0 && !steps[from]!.done) return steps[from]!; // an EMOM under way
  return steps.slice(from + 1).find((s) => !s.done) ?? steps.find((s) => !s.done) ?? null;
}

export type Proposal = {
  load: number | null;
  reps: number | null;
  seconds: number | null;
  /** Where a load that is not written yet comes from. */
  from: "set" | "previous" | "target" | "last" | null;
};

/**
 * What the screen shows for a set: its own numbers, and for those still empty the set before it
 * today, then the Program, then last time. Reps of an AMRAP are never guessed.
 */
export function propose(
  step: SetStep,
  kind: LoadKind,
  { today, target, rx, last }: { today: readonly WorkoutSet[]; target: number | null; rx?: Prescription; last?: WorkoutSet },
): Proposal {
  const { set } = step;
  const previous = today
    .filter((s) => s.done_at !== null && s.drop_step === 0 && s.position < set.position && s.set_type === set.set_type && s.side === set.side)
    .sort((a, b) => a.position - b.position)
    .at(-1);
  const before = last && last.set_type === set.set_type ? last : undefined;
  const loads = [
    ["set", set.load_kg],
    ["previous", previous?.load_kg],
    ["target", target],
    ["last", before?.load_kg],
  ] as const;
  const found = kind === "bodyweight" ? undefined : loads.find(([, kg]) => kg != null);
  const open = set.set_type === "amrap" || rx?.amrap === true;
  return {
    load: found?.[1] ?? null,
    from: found?.[0] ?? null,
    reps: set.reps ?? (open || kind === "timed" ? null : ((rx && prefillReps(rx)) ?? previous?.reps ?? before?.reps ?? null)),
    seconds: set.duration_s ?? (kind === "timed" ? (previous?.duration_s ?? before?.duration_s ?? null) : null),
  };
}
