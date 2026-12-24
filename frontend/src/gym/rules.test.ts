import { describe, expect, it } from "vitest";
import { CURL, SQUAT, WEIGHTED_PULL } from "../catalog/fixtures";
import type { LoadedBlock } from "../workouts/repo";
import { newSets, stamp } from "../workouts/repo";
import { timelineItems } from "../workouts/groups";
import type { BlockKind, WorkoutBlock, WorkoutSet } from "../workouts/types";
import { DEFAULT_PLATES, loadingFor, platesFor } from "./plates";
import { changeRest, isCurrentRest, restSeconds } from "./rest";
import { type SetStep, currentStep, gymSteps, propose } from "./steps";

const NOW = new Date("2026-03-02T10:00:00Z");
let n = 0;

function block(exercise: string, sets: Partial<WorkoutSet>[], extra: Partial<WorkoutBlock> = {}): LoadedBlock {
  const b: WorkoutBlock = {
    ...stamp(NOW), workout_id: "w", position: n++, kind: "exercise", exercise_id: exercise, per_side: false,
    prescription_id: null, group_id: null, emom_minutes: null, note: null, tags: [], ...extra,
  };
  return { block: b, sets: sets.flatMap((s, i) => newSets(b, i, NOW, {}).map((row) => ({ ...row, ...s }))) };
}
const at = (minute: number) => ({ done_at: `2026-03-02T10:${String(minute).padStart(2, "0")}:00Z` });
const group = (kind: BlockKind) => ({ kind, group_id: "g" });
const names = (steps: ReturnType<typeof gymSteps>) => steps.map((s) => (s.kind === "set" ? `${s.block.exercise_id}${s.number}${s.set.side?.[0] ?? ""}` : "emom"));

describe("gymSteps", () => {
  it("goes set by set, and round by round in a Superset", () => {
    const steps = gymSteps(timelineItems([block("a", [{}, {}]), block("b", [{}, {}], group("superset")), block("c", [{}, {}], group("superset"))]));
    expect(names(steps)).toEqual(["a1", "a2", "b1", "c1", "b2", "c2"]);
    expect(steps[2]!.round).toBe(steps[3]!.round);
    expect(steps[3]!.round).not.toBe(steps[4]!.round);
  });

  it("puts each Exercise's warm-ups before the rounds of a Superset, numbered apart", () => {
    const warm = { set_type: "warmup" as const };
    const steps = gymSteps(timelineItems([block("b", [warm, warm, {}, {}], group("superset")), block("c", [{}, {}], group("superset"))]));
    expect(names(steps)).toEqual(["b1", "b2", "b1", "c1", "b2", "c2"]);
    expect(steps.map((s) => s.kind === "set" && s.total)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(steps[0]!.round).not.toBe(steps[1]!.round);
    expect(steps[2]!.round).toBe(steps[3]!.round);
  });

  it("does left then right in one round, a Drop Set in one step, an EMOM in one", () => {
    const steps = gymSteps(timelineItems([block("a", [{}], { per_side: true }), block("e", [{}], { ...group("emom"), emom_minutes: 1 })]));
    expect(names(steps)).toEqual(["a1l", "a1r", "emom"]);
    expect(steps[0]!.round).toBe(steps[1]!.round);
    const drop = block("d", [{ set_type: "drop" }]);
    drop.sets.push({ ...drop.sets[0]!, ...stamp(NOW), drop_step: 1 });
    const [only, none] = gymSteps(timelineItems([drop]));
    expect(none).toBeUndefined();
    expect((only as SetStep).drops).toHaveLength(1);
  });
});

describe("currentStep", () => {
  it("follows the last set done and comes back to what was skipped", () => {
    const of = (a: Partial<WorkoutSet>[], b: Partial<WorkoutSet>[]) => {
      const step = currentStep(gymSteps(timelineItems([block("a", a), block("b", b)])));
      return step && names([step])[0];
    };
    expect(of([{}, {}], [{}])).toBe("a1");
    expect(of([at(1), {}], [{}])).toBe("a2");
    expect(of([{}, {}], [at(1), {}])).toBe("b2");
    expect(of([{}, {}], [at(1)])).toBe("a1");
    expect(of([at(1)], [at(2)])).toBeNull();
  });

  it("stays on an EMOM under way", () => {
    const emom = block("e", [at(3), {}], { ...group("emom"), emom_minutes: 2 });
    expect(currentStep(gymSteps(timelineItems([emom, block("a", [{}])])))?.kind).toBe("emom");
  });
});

describe("propose", () => {
  const setup = (sets: Partial<WorkoutSet>[], index: number) => {
    const loaded = block("a", sets);
    return { step: gymSteps(timelineItems([loaded]))[index] as SetStep, today: loaded.sets };
  };
  const last = { ...newSets(block("a", []).block, 0, NOW, {})[0]!, load_kg: 40, reps: 6 };

  it("keeps the set's own numbers, then the set before, the Program, last time", () => {
    const own = setup([{ load_kg: 50, reps: 5, ...at(1) }, { load_kg: 55 }], 1);
    expect(propose(own.step, "external", { today: own.today, target: 60, last })).toMatchObject({ load: 55, reps: 5, from: "set" });
    const second = setup([{ load_kg: 50, reps: 5, ...at(1) }, {}], 1);
    expect(propose(second.step, "external", { today: second.today, target: 60, last })).toMatchObject({ load: 50, from: "previous" });
    const first = setup([{}], 0);
    expect(propose(first.step, "external", { today: first.today, target: 60, last })).toMatchObject({ load: 60, reps: 6, from: "target" });
    expect(propose(first.step, "external", { today: first.today, target: null, last })).toMatchObject({ load: 40, from: "last" });
    expect(propose(first.step, "external", { today: first.today, target: null })).toEqual({ load: null, reps: null, seconds: null, from: null });
  });

  it("never guesses the reps of an AMRAP, nor a working load from a warm-up", () => {
    const amrap = setup([{ load_kg: 50, reps: 5, set_type: "amrap", ...at(1) }, { set_type: "amrap" }], 1);
    expect(propose(amrap.step, "external", { today: amrap.today, target: null }).reps).toBeNull();
    const work = setup([{ load_kg: 20, reps: 5, set_type: "warmup", ...at(1) }, {}], 1);
    expect(propose(work.step, "external", { today: work.today, target: null }).load).toBeNull();
  });

  it("has no load for bodyweight, and seconds for a hold", () => {
    const { step, today } = setup([{ duration_s: 30, ...at(1) }, {}], 1);
    expect(propose(step, "bodyweight", { today, target: null, last }).load).toBeNull();
    expect(propose(step, "timed", { today, target: null })).toMatchObject({ seconds: 30, reps: null });
  });
});

describe("plates", () => {
  it("uses the fewest plates, exactly when it can", () => {
    expect(platesFor(27.5, DEFAULT_PLATES.plates)).toEqual({ plates: [25, 2.5], missing: 0 });
    expect(platesFor(30, [20, 15])).toEqual({ plates: [15, 15], missing: 0 });
    expect(platesFor(3, [2.5, 1.25])).toEqual({ plates: [2.5], missing: 0.5 });
    expect(platesFor(10, [])).toEqual({ plates: [], missing: 10 });
    expect(platesFor(0, [20])).toEqual({ plates: [], missing: 0 });
  });

  it("loads each side of a bar, or the belt", () => {
    const bar = { ...SQUAT, equipment: "barbell" };
    expect(loadingFor(bar, undefined, 90, DEFAULT_PLATES)).toEqual({ on: "bar", plates: [25, 10], missing: 0 });
    expect(loadingFor(bar, undefined, 20, DEFAULT_PLATES)).toEqual({ on: "bar", plates: [], missing: 0 });
    expect(loadingFor(bar, undefined, 15, DEFAULT_PLATES)).toBeNull();
    expect(loadingFor({ ...SQUAT, equipment: null }, bar, 60, DEFAULT_PLATES)?.plates).toEqual([20]);
    expect(loadingFor(WEIGHTED_PULL, undefined, 12.5, DEFAULT_PLATES)).toEqual({ on: "belt", plates: [10, 2.5], missing: 0 });
    expect(loadingFor(WEIGHTED_PULL, undefined, null, DEFAULT_PLATES)).toBeNull();
    expect(loadingFor({ ...CURL, equipment: "dumbbell" }, undefined, 12, DEFAULT_PLATES)).toBeNull();
  });
});

describe("rest", () => {
  it("is long for a Competition Lift, short for a warm-up, and the Athlete's own once changed", () => {
    expect(restSeconds({}, SQUAT, "sq", "working")).toBe(180);
    expect(restSeconds({}, CURL, "cu", "working")).toBe(120);
    expect(restSeconds({}, SQUAT, "sq", "warmup")).toBe(90);
    expect(restSeconds({ sq: 240 }, SQUAT, "sq", "working")).toBe(240);
    expect(restSeconds({ sq: 240 }, SQUAT, "sq", "warmup")).toBe(90);
    expect(changeRest(15, -15)).toBe(15);
    expect(changeRest(120, 15)).toBe(135);
  });

  it("belongs to its Workout and is forgotten after half an hour", () => {
    const rest = { workoutId: "w", setIds: ["s"], lastId: "s", startedAt: 0, seconds: 60 };
    expect(isCurrentRest(rest, "w", 60_000)).toBe(true);
    expect(isCurrentRest(rest, "x", 60_000)).toBe(false);
    expect(isCurrentRest(rest, "w", 31 * 60_000)).toBe(false);
    expect(isCurrentRest(null, "w", 0)).toBe(false);
  });
});
