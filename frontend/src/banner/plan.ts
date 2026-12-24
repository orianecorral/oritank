import type { TFunction } from "i18next";
import type { CatalogExercise } from "../catalog/types";
import { type Rest, type RestLengths, isCurrentRest, restAfter } from "../gym/rest";
import { type GymStep, type SetStep, currentStep, gymSteps, propose } from "../gym/steps";
import type { Prescription } from "../programs/types";
import { describeSet } from "../workouts/format";
import { timelineItems } from "../workouts/groups";
import type { WorkoutView } from "../workouts/hooks";
import { isWarmup, sameSetLastTime } from "../workouts/logic";
import type { WorkoutSet } from "../workouts/types";
import type { BannerEvent } from "./shell";

type PlanStep = {
  id: string;
  /** Steps of one round share it: no rest between them. */
  round: string;
  name: string;
  line: string;
  done: boolean;
  /** An EMOM has its own clock: it is done on its own screen. */
  tickable: boolean;
  fill?: BannerEvent["fill"];
  /** The rest it starts, if the round ends with it. */
  rest?: Omit<Rest, "startedAt">;
};

export type BannerPlan = { workoutId: string; current: string | null; rest: Rest | null; steps: PlanStep[]; labels: Record<string, string> };

type Known = {
  exercises: ReadonlyMap<string, CatalogExercise>;
  targetOf: (rx: Prescription) => { min: number } | null;
  lengths: RestLengths;
  rest: Rest | null;
  /** The step gone to by hand in Gym Mode. */
  chosen: string | null;
  now: number;
  t: TFunction;
  lang: string;
};

/** The rest of the Workout as the banner needs it: it must go on alone while the page sleeps. */
export function bannerPlan(view: WorkoutView, { exercises, targetOf, lengths, rest, chosen, now, t, lang }: Known): BannerPlan {
  const steps = gymSteps(timelineItems(view.blocks));
  const nameOf = (id: string) => exercises.get(id)?.name ?? t("workout.unknownExercise");
  const kindOf = (id: string) => exercises.get(id)?.load_kind ?? "external";
  const rxOf = (s: SetStep) => view.prescriptions.get(s.block.prescription_id ?? "");
  /** Each block's sets as they will be once the steps before are done as proposed. */
  const today = new Map(view.blocks.map((b) => [b.block.id, [...b.sets]]));

  function planned(s: GymStep): PlanStep {
    if (s.kind === "emom") {
      return { id: s.id, round: s.round, name: t("workout.group.emom", { minutes: s.item.minutes ?? 0 }), line: t("banner.openApp"), done: s.done, tickable: false };
    }
    const kind = kindOf(s.block.exercise_id);
    const rx = rxOf(s);
    const sets = today.get(s.block.id) ?? [];
    const p = propose(s, kind, { today: sets, rx, target: (rx && targetOf(rx)?.min) ?? null, last: sameSetLastTime(view.lastTime.get(s.block.exercise_id) ?? [], s) });
    const fill = { load_kg: p.load, reps: p.reps, duration_s: p.seconds };
    const shown: WorkoutSet = { ...s.set, ...fill, rpe: null };
    if (!s.done) today.set(s.block.id, sets.map((x) => (x.id === s.id ? { ...shown, done_at: new Date(now).toISOString() } : x)));
    const side = s.set.side ? ` (${t(`gym.side.${s.set.side}`)})` : "";
    const count = t(isWarmup(s.set) ? "gym.warmupOf" : "gym.setOf", { n: s.number, total: s.total });
    const round = steps.filter((x): x is SetStep => x.kind === "set" && x.round === s.round);
    return {
      id: s.id,
      round: s.round,
      name: nameOf(s.block.exercise_id) + side,
      line: `${describeSet(kind, shown, t, lang)} · ${count}`,
      done: s.done,
      tickable: true,
      fill,
      rest: restAfter(view.workout.id, s, round, { rxOf, exercises, lengths }),
    };
  }

  const done = new Set(view.blocks.flatMap((b) => b.sets).filter((s) => s.done_at !== null).map((s) => s.id));
  const at = steps.find((s) => s.id === chosen && !s.done) ?? currentStep(steps);
  return {
    workoutId: view.workout.id,
    current: at?.id ?? null,
    rest: isCurrentRest(rest, view.workout.id, now) && rest.setIds.some((id) => done.has(id)) ? rest : null,
    steps: steps.map(planned),
    labels: {
      rest: t("gym.rest.title"),
      over: t("banner.over"),
      done: t("gym.done"),
      less: t("gym.rest.less"),
      more: t("gym.rest.more"),
      skip: t("banner.skip"),
      finished: t("gym.allDone"),
      open: t("banner.finish"),
    },
  };
}
