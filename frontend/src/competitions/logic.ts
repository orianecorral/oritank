/**
 * Competitions as pure rules (#39). A Competition is a Workout with a federation; its lifts
 * are Attempts (sets with `set_type` "attempt", position 0-2), judged Good Lift or No Lift by
 * the Athlete. Good Lifts feed Competition PRs and e1RM, never Training PRs (decision C2).
 * Nothing here judges an Attempt, picks a load or applies an Attempt Plan's rules.
 */
import { type CompetitionTotal, competitionTotal } from "../lib/training-math";
import type { AttemptPlan } from "../programs/types";
import { toLoggedSets } from "../workouts/groups";
import type { Workout, WorkoutSet } from "../workouts/types";
import type { Ruleset } from "./rulesets";

export const ATTEMPTS = 3;

export function isCompetition(workout: Pick<Workout, "ruleset">): boolean {
  return workout.ruleset !== null;
}

/** A block's live Attempts, 1st to 3rd. */
export function attemptsOf(sets: readonly WorkoutSet[]): WorkoutSet[] {
  return sets.filter((s) => s.set_type === "attempt" && s.deleted_at === null).sort((a, b) => a.position - b.position);
}

/** The best Good Lift per lift of the Ruleset and, once every lift has one, the Total. */
export function totalOf(ruleset: Ruleset, sets: readonly WorkoutSet[]): CompetitionTotal {
  const live = sets.filter((s) => s.deleted_at === null);
  return competitionTotal(
    ruleset.lifts.map((l) => l.exerciseIds),
    toLoggedSets(live),
  );
}

/** The Attempt Plan row for a lift, whichever of its Exercises it names. */
export function attemptPlanFor(plans: readonly AttemptPlan[], exerciseIds: readonly string[]): AttemptPlan | undefined {
  return plans
    .filter((p) => p.deleted_at === null && exerciseIds.includes(p.exercise_id))
    .sort((a, b) => a.position - b.position)[0];
}

/** The planned opener, 2nd and 3rd. */
export function plannedLoads(plan: AttemptPlan | undefined): (number | null)[] {
  return [plan?.opener_kg ?? null, plan?.second_kg ?? null, plan?.third_kg ?? null];
}

/**
 * The Good Lifts of this Competition that are new Competition PRs: per Exercise, the heaviest
 * one, when it beats `before` (the best Good Lift of every earlier Competition, by Exercise).
 */
export function newCompetitionPrs(sets: readonly WorkoutSet[], before: ReadonlyMap<string, number>): Set<string> {
  const best = new Map<string, WorkoutSet>();
  for (const s of sets) {
    if (s.set_type !== "attempt" || s.attempt_result !== "good" || s.uncounted || s.deleted_at !== null) continue;
    const current = best.get(s.exercise_id);
    if (!current || (s.load_kg ?? 0) > (current.load_kg ?? 0)) best.set(s.exercise_id, s);
  }
  const prs = new Set<string>();
  for (const [exerciseId, s] of best) {
    const previous = before.get(exerciseId);
    if (previous === undefined || (s.load_kg ?? 0) > previous) prs.add(s.id);
  }
  return prs;
}
