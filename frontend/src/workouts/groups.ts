/**
 * Supersets, EMOMs and Drop Sets as pure rules (#30). A Superset or an EMOM is a group of
 * one-Exercise blocks sharing `group_id` (decision D1); a Drop Set is one row per load step
 * (D2); every EMOM minute has its rows from the start and is done, missed or blank (D3).
 */
import { type LoggedSet, pairSides } from "../lib/training-math";
import type { LoadedBlock } from "./repo";
import type { BlockKind, WorkoutBlock, WorkoutSet } from "./types";

/**
 * Logged rows as the PR engine's sets (D4): ticked rows only (blank and missed EMOM minutes are
 * not), each Drop Set step with its `drop_step` (the engine counts step 0 only), each Attempt
 * with its judgement (only a Good Lift counts, #39), and every
 * left/right pair folded into its weaker side, step by step. `asExercise` counts rows logged
 * under a merged-away id for the kept Exercise.
 */
export function toLoggedSets(sets: readonly WorkoutSet[], asExercise?: string): LoggedSet[] {
  const rows = sets
    .filter((s) => s.done_at !== null && !s.missed)
    .map((s) => ({
      id: s.id,
      exercise_id: asExercise ?? s.exercise_id,
      set_type: s.set_type,
      load_kg: s.load_kg ?? 0,
      bodyweight_kg: s.bodyweight_kg,
      reps: s.reps,
      duration_s: s.duration_s,
      rpe: s.rpe,
      uncounted: s.uncounted,
      drop_step: s.drop_step,
      attempt_result: s.attempt_result,
      side: s.side,
      pair_key: `${s.block_id}:${s.position}:${s.drop_step}`,
    }));
  return pairSides(rows).map((s) => ({ ...s, side: null }));
}

/** One entry of the Workout timeline: a lone Exercise block, or a Superset or EMOM group. */
export type TimelineItem = {
  kind: BlockKind;
  /** The block id for a lone block, the group id for a group. */
  id: string;
  /** In order: A, B, C… */
  blocks: LoadedBlock[];
  /** An EMOM's length; null otherwise. */
  minutes: number | null;
};

/** Blocks (in order) as timeline items: a group sits where its first block is. */
export function timelineItems(blocks: readonly LoadedBlock[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const groups = new Map<string, TimelineItem>();
  for (const loaded of blocks) {
    const { block } = loaded;
    if (block.group_id === null || block.kind === "exercise") {
      items.push({ kind: "exercise", id: block.id, blocks: [loaded], minutes: null });
      continue;
    }
    const group = groups.get(block.group_id);
    if (group) {
      group.blocks.push(loaded);
      group.minutes = maxMinutes(group.minutes, block);
      continue;
    }
    const item: TimelineItem = { kind: block.kind, id: block.group_id, blocks: [loaded], minutes: maxMinutes(null, block) };
    groups.set(block.group_id, item);
    items.push(item);
  }
  return items;
}

function maxMinutes(current: number | null, block: WorkoutBlock): number | null {
  if (block.kind !== "emom") return null;
  return Math.max(current ?? 0, block.emom_minutes ?? 0);
}

/** A, B, C… for a group's Exercises; past Z, the number. */
export function supersetLetter(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}

export type MinuteState = "done" | "missed" | "blank";

/** Where EMOM minute `minute` (1-based) of `exercises` alternating Exercises lives. */
export function minuteOf(minute: number, exercises: number): { blockIndex: number; position: number } {
  return { blockIndex: (minute - 1) % exercises, position: Math.floor((minute - 1) / exercises) };
}

export type EmomMinute = {
  minute: number;
  blockIndex: number;
  block: WorkoutBlock;
  /** The minute's rows: one set, or a left/right pair. */
  sets: WorkoutSet[];
  state: MinuteState;
};

export function minuteState(sets: readonly WorkoutSet[]): MinuteState {
  if (sets.length > 0 && sets.every((s) => s.done_at !== null)) return "done";
  if (sets.some((s) => s.missed)) return "missed";
  return "blank";
}

/** Every minute of an EMOM, 1 to its length, with its rows and state. */
export function emomMinutes(item: TimelineItem): EmomMinute[] {
  const out: EmomMinute[] = [];
  const k = item.blocks.length;
  for (let minute = 1; minute <= (item.minutes ?? 0) && k > 0; minute++) {
    const { blockIndex, position } = minuteOf(minute, k);
    const loaded = item.blocks[blockIndex] as LoadedBlock;
    const sets = loaded.sets.filter((s) => s.position === position && s.drop_step === 0);
    out.push({ minute, blockIndex, block: loaded.block, sets, state: minuteState(sets) });
  }
  return out;
}

/** Tapping a minute: done → missed → blank → done. */
export function nextMinuteState(state: MinuteState): MinuteState {
  return state === "done" ? "missed" : state === "missed" ? "blank" : "done";
}

/** Done: an EMOM once every minute is done or missed; anything else once every set is ticked. */
export function isItemDone(item: TimelineItem): boolean {
  if (item.kind === "emom") return item.minutes !== null && emomMinutes(item).every((m) => m.state !== "blank");
  const sets = item.blocks.flatMap((b) => b.sets);
  return sets.length > 0 && sets.every((s) => s.done_at !== null);
}

/** The item that opens next: the first one, in order, that is not done. */
export function nextOpenItem(items: readonly TimelineItem[]): string | null {
  return items.find((i) => !isItemDone(i))?.id ?? null;
}
