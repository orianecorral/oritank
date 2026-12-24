import type { CatalogExercise } from "../catalog/types";
import type { Prescription } from "../programs/types";
import { isWarmup } from "../workouts/logic";
import type { WorkoutSetType } from "../workouts/types";
import type { SetStep } from "./steps";

/** The rest under way on this phone. Worked out from `startedAt`, so it survives a reload. */
export type Rest = {
  workoutId: string;
  /** The sets of the round just done, which the rest screen asks about. */
  setIds: string[];
  /** The last one of them: what "undo" takes back. */
  lastId: string;
  startedAt: number;
  /** Null after the last set of the Workout: nothing to wait for. */
  seconds: number | null;
  /** Where a length changed here is kept (`RestLengths`). */
  key?: string;
  /** What the Program asks for, when it does. */
  planned?: number;
};

/** The rest the Athlete chose, in seconds, by `restKey`, or by block when the Program gives one. */
export type RestLengths = Record<string, number>;

export const REST_KEY = "gym:rest";
export const REST_LENGTHS_KEY = "gym:rest-lengths";
export const PLATES_KEY = "gym:plates";

export const REST_STEP = 15;
const MAX_REST = 15 * 60;
/** A rest older than this was left behind, not taken. */
const STALE_MS = 30 * 60_000;

/** Warm-ups rest on their own, much shorter, length. */
export const restKey = (exerciseId: string, type: WorkoutSetType) => (type === "warmup" ? `${exerciseId}:warmup` : exerciseId);

export function restSeconds(lengths: RestLengths, exercise: CatalogExercise | undefined, exerciseId: string, type: WorkoutSetType): number {
  return lengths[restKey(exerciseId, type)] ?? (type === "warmup" ? 90 : exercise?.is_competition_lift ? 180 : 120);
}

const RANGE = String.raw`(?:\s*(?:-|–|à|to)\s*\d+(?:[.,]\d+)?)?`;
const REST_NOTE = /(?:^|[^\p{L}])(?:repos|rest|r[ée]cup(?:[ée]ration)?)(?!\p{L})\s*[:=]?\s*([^·\n]+)/iu;
const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/;
const SECONDS = new RegExp(String.raw`^(\d+)${RANGE}\s*(?:s(?:ec(?:onde?s?)?)?(?![a-z])|"|'')`, "i");
const MINUTES = new RegExp(String.raw`^(\d+(?:[.,]\d+)?)${RANGE}\s*(?:min(?:utes?)?|mn|m(?![a-z])|['’])\s*(\d{1,2})?`, "i");

/**
 * The rest a Prescription's note asks for, in seconds: "Repos: 2 min 30", "Rest: 90 s", "Repos
 * 2-3 min" (its shorter end). A coach's rest column is written there by the import.
 */
export function plannedRest(note: string | null | undefined): number | null {
  const text = REST_NOTE.exec(note ?? "")?.[1]?.trim();
  if (!text) return null;
  const number = (s: string | undefined) => Number((s ?? "0").replace(",", "."));
  const clock = CLOCK.exec(text);
  const seconds = SECONDS.exec(text);
  const minutes = MINUTES.exec(text);
  let total = 0;
  // A spreadsheet reads "2:30" as hours and gives "02:30:00"; nobody rests for hours.
  if (clock) total = number(clock[1]) > 0 ? number(clock[1]) * 60 + number(clock[2]) : clock[3] ? number(clock[2]) * 60 + number(clock[3]) : number(clock[2]);
  else if (seconds) total = number(seconds[1]);
  else if (minutes) total = number(minutes[1]) * 60 + number(minutes[2]);
  return total > 0 && total <= MAX_REST ? Math.round(total) : null;
}

type RestRules = { rxOf: (s: SetStep) => Prescription | undefined; exercises: ReadonlyMap<string, CatalogExercise>; lengths: RestLengths };

/** The rest that follows `s`, the last step done of its `round`. */
export function restAfter(workoutId: string, s: SetStep, round: readonly SetStep[], { rxOf, exercises, lengths }: RestRules): Omit<Rest, "startedAt"> {
  // A Superset's rest may be written on any of its Exercises.
  const asked = isWarmup(s.set) ? [] : [s, ...round].map((x) => plannedRest(rxOf(x)?.note)).filter((x) => x !== null);
  const planned = asked[0];
  const key = planned === undefined ? restKey(s.block.exercise_id, s.set.set_type) : s.block.id;
  const usual = planned ?? restSeconds(lengths, exercises.get(s.block.exercise_id), s.block.exercise_id, s.set.set_type);
  return { workoutId, setIds: round.flatMap((x) => [x.id, ...x.drops.map((d) => d.id)]), lastId: s.id, seconds: lengths[key] ?? usual, key, planned };
}

export const changeRest = (seconds: number, by: number) => Math.min(MAX_REST, Math.max(REST_STEP, seconds + by));

export function isCurrentRest(rest: Rest | null, workoutId: string, now: number): rest is Rest {
  return rest !== null && rest.workoutId === workoutId && now - rest.startedAt < STALE_MS;
}
