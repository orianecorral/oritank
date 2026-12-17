/**
 * The Final Rep and FNSL Rulesets (#39), bundled from `shared/rulesets/rulesets.json` so they
 * work offline. Each federation lists its Competition Lifts in meet order; a lift names the
 * Exercises that may fill it (Pull: a pull-up or a chin-up) and its judging criteria, written
 * in oritank's own words by #38. A lift with no criteria yet shows a placeholder.
 */
import data from "../../../shared/rulesets/rulesets.json";
import type { RulesetId } from "../workouts/types";

export type RulesetCriterion = { fr: string; en: string };
export type RulesetLift = { key: string; exerciseIds: string[]; criteria: RulesetCriterion[] };
export type Ruleset = { id: RulesetId; name: string; lifts: RulesetLift[] };

const IDS: readonly string[] = ["final_rep", "fnsl"] satisfies RulesetId[];

type RawRulesets = {
  rulesets: {
    id: string;
    name: string;
    lifts: { key: string; exercises: { key: string; id: string }[]; criteria: { fr?: string; en?: string }[] }[];
  }[];
};

/** The file's Rulesets, keeping known federations and criteria that have some text. */
export function parseRulesets(raw: RawRulesets): Ruleset[] {
  return raw.rulesets
    .filter((r) => IDS.includes(r.id))
    .map((r) => ({
      id: r.id as RulesetId,
      name: r.name,
      lifts: r.lifts.map((l) => ({
        key: l.key,
        exerciseIds: l.exercises.map((e) => e.id),
        criteria: l.criteria
          .map((c) => ({ fr: (c.fr ?? "").trim(), en: (c.en ?? "").trim() }))
          .filter((c) => c.fr || c.en),
      })),
    }));
}

export const RULESETS: readonly Ruleset[] = parseRulesets(data as RawRulesets);

export function rulesetById(id: string | null | undefined, rulesets: readonly Ruleset[] = RULESETS): Ruleset | undefined {
  return rulesets.find((r) => r.id === id);
}

/** The federation's display name; an id this build does not know shows as it is. */
export function federationName(id: string, rulesets: readonly Ruleset[] = RULESETS): string {
  return rulesetById(id, rulesets)?.name ?? id;
}

/** The lift of `ruleset` this Exercise fills, if any. */
export function liftOf(ruleset: Ruleset, exerciseId: string): RulesetLift | undefined {
  return ruleset.lifts.find((l) => l.exerciseIds.includes(exerciseId));
}

/** Every federation that judges this Exercise, with the lift it fills there. */
export function rulesetsJudging(
  exerciseId: string,
  rulesets: readonly Ruleset[] = RULESETS,
): { ruleset: Ruleset; lift: RulesetLift }[] {
  return rulesets.flatMap((ruleset) => {
    const lift = liftOf(ruleset, exerciseId);
    return lift ? [{ ruleset, lift }] : [];
  });
}

/** A criterion in the interface language, French when that text is missing. */
export function criterionText(criterion: RulesetCriterion, language: string): string {
  return (language === "en" && criterion.en) || criterion.fr || criterion.en;
}
