import { describe, expect, it } from "vitest";
import vectors from "../../../shared/training-math/vectors.json";
import { exercise, SQUAT, WEIGHTED_PULL } from "../catalog/fixtures";
import { type LoggedSet, personalRecords } from "../lib/training-math";
import {
  bestRealTotal,
  bodyweightLine,
  DEFAULT_RANGE,
  e1rmCurve,
  estimatedTotal,
  exerciseCard,
  exerciseHistory,
  hardSetsByWeek,
  nearestWeighIn,
  pastSets,
  rangeStart,
  relativeLoad,
  repMaxTable,
  weekOf,
  workoutSummary,
} from "./logic";
import {
  block,
  lookup,
  prescription,
  progressData,
  referenceMax,
  set,
  weighIn,
  workout,
} from "./fixtures";

const NOW = new Date("2026-12-15T12:00:00Z");

describe("ranges", () => {
  it("defaults to 6 months and counts back whole months", () => {
    expect(DEFAULT_RANGE).toBe("6m");
    expect(rangeStart("3m", NOW)?.toISOString().slice(0, 10)).toBe("2026-09-15");
    expect(rangeStart("6m", NOW)?.toISOString().slice(0, 10)).toBe("2026-06-15");
    expect(rangeStart("1y", NOW)?.toISOString().slice(0, 10)).toBe("2025-12-15");
    expect(rangeStart("all", NOW)).toBeNull();
  });
});

describe("nearest Weigh-in", () => {
  const ins = [weighIn("a", "2026-03-01", 70), weighIn("b", "2026-03-11", 72)];

  it("takes the Weigh-in nearest in days, the earlier one on a tie", () => {
    expect(nearestWeighIn(ins, "2026-03-04")?.id).toBe("a");
    expect(nearestWeighIn(ins, "2026-03-06")?.id).toBe("a");
    expect(nearestWeighIn(ins, "2026-03-07")?.id).toBe("b");
    expect(nearestWeighIn(ins, "2027-01-01")?.id).toBe("b");
    expect(nearestWeighIn(ins, "2020-01-01")?.id).toBe("a");
  });

  it("is null without Weigh-ins", () => {
    expect(nearestWeighIn([], "2026-03-04")).toBeNull();
  });
});

describe("relative load", () => {
  it("divides the bar or the added load by bodyweight", () => {
    expect(relativeLoad("external", 100, 80)).toBe(1.25);
    expect(relativeLoad("weighted_bodyweight", 20, 80)).toBe(0.25);
  });

  it("has no figure for assisted, bodyweight-only and timed loads, or without a bodyweight", () => {
    expect(relativeLoad("assisted", 20, 80)).toBeNull();
    expect(relativeLoad("bodyweight", 0, 80)).toBeNull();
    expect(relativeLoad("timed", 10, 80)).toBeNull();
    expect(relativeLoad("external", 100, null)).toBeNull();
    expect(relativeLoad("external", 100, 0)).toBeNull();
  });
});

describe("weeks", () => {
  it("starts a week on the local Monday", () => {
    expect(weekOf("2026-12-14T12:00:00Z")).toBe("2026-12-14"); // a Monday
    expect(weekOf("2026-12-20T12:00:00Z")).toBe("2026-12-14"); // the Sunday after
    expect(weekOf("2026-12-21T12:00:00Z")).toBe("2026-12-21");
  });
});

// --- one Exercise's history ---------------------------------------------------------------------

const MERGED = exercise("old-pull", "old pull-up name", { load_kind: "weighted_bodyweight" });
const PULL = { ...WEIGHTED_PULL, merged_ids: [MERGED.id] };

function pullHistory() {
  const w1 = workout("w1", "2026-05-01T12:00:00Z");
  const w2 = workout("w2", "2026-09-01T12:00:00Z");
  const w3 = workout("w3", "2026-11-01T12:00:00Z");
  const b1 = block("b1", "w1", PULL.id);
  const b2 = block("b2", "w2", MERGED.id); // logged under the merged-away id
  const b3 = block("b3", "w3", PULL.id);
  const sets = [
    set(b1, { set_type: "warmup", load_kg: 0, reps: 5, bodyweight_kg: 80 }),
    set(b1, { load_kg: 20, reps: 5, bodyweight_kg: 80 }),
    set(b2, { load_kg: 30, reps: 3, bodyweight_kg: 80 }),
    set(b2, { load_kg: 40, reps: 3, bodyweight_kg: 80, uncounted: true }),
    set(b3, { load_kg: 25, reps: 3, bodyweight_kg: null }), // ticked before any Weigh-in
    set(b3, { load_kg: 25, reps: 1, done_at: null }), // not ticked
  ];
  return progressData({
    workouts: [w1, w2, w3],
    blocks: [b1, b2, b3],
    sets,
    weighIns: [weighIn("wi", "2026-10-30", 78)],
    maxes: new Map([[PULL.id, referenceMax(PULL.id, 35)]]),
  });
}

describe("exercise history", () => {
  it("gathers ticked sets across merged ids, dated by their Workout, oldest first", () => {
    const history = exerciseHistory(PULL, pullHistory());
    expect(history.map((s) => [s.exercise_id, s.workout_id, s.load_kg])).toEqual([
      [PULL.id, "w1", 0],
      [PULL.id, "w1", 20],
      [PULL.id, "w2", 30],
      [PULL.id, "w2", 40],
      [PULL.id, "w3", 25],
    ]);
    expect(history[0]?.date).toBe("2026-05-01");
  });

  it("fills a missing bodyweight from the nearest Weigh-in", () => {
    const history = exerciseHistory(PULL, pullHistory());
    expect(history.at(-1)?.bodyweight_kg).toBe(78);
  });

  it("leaves out sets that need a bodyweight when there is none at all", () => {
    const data = { ...pullHistory(), weighIns: [] };
    expect(exerciseHistory(PULL, data).map((s) => s.workout_id)).toEqual(["w1", "w1", "w2", "w2"]);
  });

  it("fills bodyweight-only sets too, which never store one", () => {
    const pushUp = exercise("pu", "push-up", { load_kind: "bodyweight" });
    const w = workout("w", "2026-11-02T12:00:00Z");
    const b = block("b", "w", pushUp.id);
    const data = progressData({ workouts: [w], blocks: [b], sets: [set(b, { reps: 10 })], weighIns: [weighIn("x", "2026-11-01", 70)] });
    expect(exerciseHistory(pushUp, data)[0]?.bodyweight_kg).toBe(70);
  });

  it("ignores deleted Workouts, blocks and sets", () => {
    const data = pullHistory();
    const gone = "2026-12-01T00:00:00Z";
    data.workouts = data.workouts.map((w) => (w.id === "w1" ? { ...w, deleted_at: gone } : w));
    data.blocks = data.blocks.map((b) => (b.id === "b2" ? { ...b, deleted_at: gone } : b));
    data.sets = data.sets.map((s, i) => (i === 4 ? { ...s, deleted_at: gone } : s));
    expect(exerciseHistory(PULL, data)).toEqual([]);
  });

  it("adds Good and No Lift Attempts from Competitions under the kept id", () => {
    const attempt: LoggedSet = { id: "a1", exercise_id: MERGED.id, set_type: "attempt", load_kg: 45, reps: 1, bodyweight_kg: 79, attempt_result: "good" };
    const data = { ...pullHistory(), competitions: [{ id: "c1", started_at: "2026-10-01T12:00:00Z", federation: null, attempts: [attempt] }] };
    const history = exerciseHistory(PULL, data);
    expect(history.find((s) => s.id === "a1")).toMatchObject({ exercise_id: PULL.id, workout_id: "c1", date: "2026-10-01" });
  });
});

describe("e1RM curve", () => {
  it("plots the best e1RM per Workout and marks the points that set a new best", () => {
    const points = e1rmCurve(PULL, exerciseHistory(PULL, pullHistory()), null);
    // w1: 100 kg × 5 → 116.67; w2: 110 × 3 → 121 (the Uncounted 40 is out); w3: 103 × 3 → 113.3.
    expect(points.map((p) => [p.workout_id, Math.round(p.total_kg * 10) / 10, p.pr])).toEqual([
      ["w1", 116.7, true],
      ["w2", 121, true],
      ["w3", 113.3, false],
    ]);
    expect(points[1]?.load_kg).toBeCloseTo(41);
  });

  it("keeps PR marks from before the range but only plots the range", () => {
    const points = e1rmCurve(PULL, exerciseHistory(PULL, pullHistory()), new Date("2026-10-01T00:00:00Z"));
    expect(points.map((p) => [p.workout_id, p.pr])).toEqual([["w3", false]]);
  });

  it("has no curve for a timed Exercise", () => {
    const hold = exercise("h", "hold", { load_kind: "timed" });
    expect(e1rmCurve(hold, [], null)).toEqual([]);
  });

  it("matches the engine's vectors: one Workout's point is the vector's best e1RM", () => {
    for (const v of vectors.personal_records) {
      const ex = exercise(v.exercise_id, v.name, { load_kind: v.load_kind as typeof SQUAT.load_kind });
      const sets = (v.sets as LoggedSet[]).map((s) => ({ ...s, workout_id: "w", at: "2026-01-01T12:00:00Z", date: "2026-01-01" }));
      const expected = (v.expected as { best_e1rm: { total_kg: number; load_kg: number } | null }).best_e1rm;
      const points = e1rmCurve(ex, sets, null);
      if (expected === null) expect(points, v.name).toEqual([]);
      else {
        expect(points[0]?.total_kg, v.name).toBeCloseTo(expected.total_kg, 3);
        expect(points[0]?.load_kg, v.name).toBeCloseTo(expected.load_kg, 3);
      }
    }
  });
});

describe("rep-max table", () => {
  it("lists 1 to 10 reps with the Training and Competition maxes side by side", () => {
    const attempt: LoggedSet = { id: "a1", exercise_id: PULL.id, set_type: "attempt", load_kg: 45, reps: 1, bodyweight_kg: 79, attempt_result: "good" };
    const data = { ...pullHistory(), competitions: [{ id: "c1", started_at: "2026-10-01T12:00:00Z", federation: null, attempts: [attempt] }] };
    const rows = repMaxTable(PULL, exerciseHistory(PULL, data));
    expect(rows).toHaveLength(10);
    expect(rows[0]).toMatchObject({ reps: 1, training: null, competition: { load_kg: 45, date: "2026-10-01" } });
    expect(rows[2]).toMatchObject({ reps: 3, training: { load_kg: 30, date: "2026-09-01" }, competition: null });
    expect(rows[4]?.training?.load_kg).toBe(20);
  });

  it("matches the engine's vectors for every rep max", () => {
    for (const v of vectors.personal_records) {
      const ex = exercise(v.exercise_id, v.name, { load_kind: v.load_kind as typeof SQUAT.load_kind });
      const sets = (v.sets as LoggedSet[]).map((s) => ({ ...s, workout_id: "w", at: "2026-01-01T12:00:00Z", date: "2026-01-01" }));
      const expected = (v.expected as { rep_maxes: { reps: number; load_kg: number }[] }).rep_maxes;
      const rows = repMaxTable(ex, sets);
      for (const rm of expected) expect(rows[rm.reps - 1]?.training?.load_kg, v.name).toBe(rm.load_kg);
      expect(rows.filter((r) => r.training).length, v.name).toBe(expected.length);
    }
  });
});

describe("edge cases", () => {
  it("ignores another Exercise's Attempts and plots no point for a Workout without an e1RM", () => {
    const other: LoggedSet = { id: "o1", exercise_id: SQUAT.id, set_type: "attempt", load_kg: 150, reps: 1, attempt_result: "good" };
    const w = workout("w9", "2026-11-20T12:00:00Z");
    const b = block("b9", "w9", PULL.id);
    const data = pullHistory();
    data.workouts.push(w);
    data.blocks.push(b);
    data.sets.push(set(b, { load_kg: 0, reps: 15, bodyweight_kg: 80 })); // over 10 reps: no e1RM
    data.competitions = [{ id: "c1", started_at: "2026-10-01T12:00:00Z", federation: null, attempts: [other] }];
    const history = exerciseHistory(PULL, data);
    expect(history.some((s) => s.id === "o1")).toBe(false);
    expect(e1rmCurve(PULL, history, null).map((p) => p.workout_id)).toEqual(["w1", "w2", "w3"]);
  });

  it("shows the Competition PR on the card and has no relative figure without any bodyweight", () => {
    const attempt: LoggedSet = { id: "a1", exercise_id: SQUAT.id, set_type: "attempt", load_kg: 150, reps: 1, attempt_result: "good" };
    const w = workout("w", "2026-11-20T12:00:00Z");
    const b = block("b", "w", SQUAT.id);
    const data = progressData({
      workouts: [w],
      blocks: [b],
      sets: [set(b, { load_kg: 100, reps: 3 })],
      competitions: [{ id: "c1", started_at: "2026-10-01T12:00:00Z", federation: "x", attempts: [attempt] }],
    });
    const card = exerciseCard(SQUAT, data, NOW);
    expect(card.competitionPr).toEqual({ set_id: "a1", load_kg: 150, date: "2026-10-01" });
    expect(card.relative).toBeNull();
  });

  it("leaves hard sets before the range out", () => {
    const w = workout("w", "2026-01-05T12:00:00Z");
    const b = block("b", "w", SQUAT.id);
    const data = progressData({ workouts: [w], blocks: [b], sets: [set(b)] });
    expect(hardSetsByWeek(data, lookup([SQUAT]), new Date("2026-12-01T00:00:00Z"), NOW)).toEqual({ tags: [], weeks: [] });
  });

  it("counts an Attempt of an Exercise missing from the catalog, and a missing load as 0", () => {
    const comps = [
      {
        id: "c1",
        started_at: "2026-03-01T12:00:00Z",
        federation: null,
        attempts: [{ id: "1", exercise_id: "ghost", set_type: "attempt" as const, reps: 1, attempt_result: "good" as const }],
      },
    ];
    expect(bestRealTotal(comps, lookup([]), null)).toEqual({ competition_id: "c1", date: "2026-03-01", total_kg: 0 });
  });

  it("lists only the holds this Workout beat, a new load with no previous hold", () => {
    const hold = exercise("h", "hold", { load_kind: "timed" });
    const w1 = workout("w1", "2026-11-01T12:00:00Z");
    const w2 = workout("w2", "2026-11-08T12:00:00Z");
    const b1 = block("b1", "w1", hold.id);
    const b2 = block("b2", "w2", hold.id);
    const data = progressData({
      workouts: [w1, w2],
      blocks: [b1, b2],
      sets: [
        set(b1, { load_kg: 0, reps: null, duration_s: 20 }),
        set(b2, { load_kg: 0, reps: null, duration_s: 15 }),
        set(b2, { load_kg: 5, reps: null, duration_s: 8 }),
      ],
    });
    const [entry] = workoutSummary("w2", data, lookup([hold]), () => null).exercises;
    expect(entry?.newPrs).toEqual([{ kind: "hold", load_kg: 5, duration_s: 8, previous_s: null }]);
  });
});

describe("past sets", () => {
  it("lists every ticked set newest Workout first, Uncounted and warm-ups included", () => {
    const groups = pastSets(PULL, pullHistory(), null);
    expect(groups.map((g) => g.workout.id)).toEqual(["w3", "w2", "w1"]);
    expect(groups[1]?.sets.map((s) => [s.load_kg, s.uncounted])).toEqual([
      [30, false],
      [40, true],
    ]);
    expect(groups[2]?.sets[0]?.set_type).toBe("warmup");
  });

  it("keeps to the range", () => {
    expect(pastSets(PULL, pullHistory(), new Date("2026-08-01T00:00:00Z")).map((g) => g.workout.id)).toEqual(["w3", "w2"]);
  });
});

describe("exercise card", () => {
  it("shows the Training PR, Competition PR, all-time e1RM, Reference Max and a 6-month sparkline", () => {
    const card = exerciseCard(PULL, pullHistory(), NOW);
    expect(card.trainingPr).toMatchObject({ load_kg: 30, reps: 3 });
    expect(card.competitionPr).toBeNull();
    expect(card.e1rm?.total_kg).toBeCloseTo(121);
    expect(card.referenceMaxKg).toBe(35);
    // w1 (May) is older than 6 months before NOW.
    expect(card.sparkline.map((p) => p.workout_id)).toEqual(["w2", "w3"]);
    // Load ÷ the Weigh-in nearest the PR set (Oct 30), not the bodyweight stored on it.
    expect(card.relative).toBeCloseTo(30 / 78);
  });

  it("picks the least assistance as an assisted Exercise's Training PR", () => {
    const band = exercise("band", "assisted pull-up", { load_kind: "assisted" });
    const w = workout("w", "2026-11-02T12:00:00Z");
    const b = block("b", "w", band.id);
    const data = progressData({
      workouts: [w],
      blocks: [b],
      sets: [set(b, { load_kg: 20, reps: 5, bodyweight_kg: 70 }), set(b, { load_kg: 10, reps: 3, bodyweight_kg: 70 })],
    });
    expect(exerciseCard(band, data, NOW).trainingPr).toMatchObject({ load_kg: 10, reps: 3 });
  });

  it("is empty for an Exercise never trained", () => {
    const card = exerciseCard(SQUAT, progressData(), NOW);
    expect([card.trainingPr, card.competitionPr, card.e1rm, card.referenceMaxKg, card.relative]).toEqual([null, null, null, null, null]);
    expect(card.sparkline).toEqual([]);
  });
});

// --- the whole log ------------------------------------------------------------------------------

describe("hard sets per week", () => {
  const curl = exercise("cu", "curl", { tags: ["Upper"] });
  const plain = exercise("pl", "untagged lift");
  const exercises = lookup([SQUAT, PULL, curl, plain]);

  function log() {
    const w1 = workout("w1", "2026-12-07T12:00:00Z"); // Monday
    const w2 = workout("w2", "2026-12-13T12:00:00Z"); // Sunday, same week
    const w3 = workout("w3", "2026-12-15T12:00:00Z"); // next week
    const sq = block("sq", "w1", SQUAT.id);
    const pl = block("pl", "w2", MERGED.id, { per_side: true });
    const cu = block("cu", "w3", curl.id);
    const un = block("un", "w3", plain.id);
    const sets = [
      set(sq, { set_type: "warmup" }),
      set(sq, { set_type: "working", load_kg: 100 }),
      set(sq, { set_type: "amrap", load_kg: 90 }),
      set(sq, { set_type: "working", uncounted: true }),
      set(sq, { set_type: "working", done_at: null }),
      set(sq, { set_type: "drop", position: 50, drop_step: 0 }),
      set(sq, { set_type: "drop", position: 50, drop_step: 1 }),
      set(pl, { position: 60, side: "left", bodyweight_kg: 80 }),
      set(pl, { position: 60, side: "right", bodyweight_kg: 80 }),
      set(cu, { missed: true, done_at: null }),
      set(cu, {}),
      set(un, {}),
    ];
    return progressData({ workouts: [w1, w2, w3], blocks: [sq, pl, cu, un], sets });
  }

  it("counts working, AMRAP and Drop Sets once per Tag, a pair once, by local Monday", () => {
    const result = hardSetsByWeek(log(), exercises, null, NOW);
    expect(result.tags).toEqual(["", "Back", "Lower", "Pull ups", "Upper"]);
    expect(result.weeks).toEqual([
      { week: "2026-12-07", byTag: { Lower: 3, Back: 1, "Pull ups": 1, Upper: 1 } },
      { week: "2026-12-14", byTag: { Upper: 1, "": 1 } },
    ]);
  });

  it("fills the weeks with no sets between the range start and now", () => {
    const result = hardSetsByWeek(log(), exercises, new Date("2026-11-25T00:00:00Z"), NOW);
    expect(result.weeks.map((w) => w.week)).toEqual(["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"]);
    expect(result.weeks[0]?.byTag).toEqual({});
  });

  it("is empty with no log", () => {
    expect(hardSetsByWeek(progressData(), exercises, null, NOW)).toEqual({ tags: [], weeks: [] });
  });

  it("counts a set of an Exercise missing from the catalog as untagged", () => {
    const w = workout("w", "2026-12-15T12:00:00Z");
    const b = block("b", "w", "unknown");
    const result = hardSetsByWeek(progressData({ workouts: [w], blocks: [b], sets: [set(b)] }), exercises, null, NOW);
    expect(result.weeks).toEqual([{ week: "2026-12-14", byTag: { "": 1 } }]);
  });
});

describe("bodyweight line", () => {
  it("plots live Weigh-ins in the range by date", () => {
    const ins = [weighIn("b", "2026-11-01", 72), weighIn("a", "2026-01-01", 70), { ...weighIn("c", "2026-11-02", 99), deleted_at: "2026-11-03T00:00:00Z" }];
    expect(bodyweightLine(ins, null)).toEqual([
      { date: "2026-01-01", kg: 70 },
      { date: "2026-11-01", kg: 72 },
    ]);
    expect(bodyweightLine(ins, new Date("2026-06-01T00:00:00Z"))).toEqual([{ date: "2026-11-01", kg: 72 }]);
  });
});

describe("Totals", () => {
  const DIP = exercise("dip", "weighted dip", { load_kind: "weighted_bodyweight", is_competition_lift: true });
  const cards = [
    { exercise: SQUAT, e1rm: { set_id: "x", total_kg: 150, load_kg: 150 } },
    { exercise: PULL, e1rm: { set_id: "y", total_kg: 120, load_kg: 40 } },
    { exercise: DIP, e1rm: null },
  ];

  it("adds up current e1RMs as shown loads across every Competition Lift without a federation", () => {
    expect(estimatedTotal(cards, null)).toEqual({ total_kg: 190, parts: [{ exercise_id: "sq", load_kg: 150 }, { exercise_id: "wp", load_kg: 40 }], missing: ["dip"] });
  });

  it("keeps to the federation's lifts when it has them", () => {
    expect(estimatedTotal(cards, [["wp"]])).toEqual({ total_kg: 40, parts: [{ exercise_id: "wp", load_kg: 40 }], missing: [] });
    expect(estimatedTotal(cards, [["sq"], ["nope"]])?.missing).toEqual(["nope"]);
  });

  it("uses the strongest Exercise when a Competition Lift has alternatives", () => {
    const chin = exercise("chin", "weighted chin-up", { load_kind: "weighted_bodyweight", is_competition_lift: true });
    const withChin = [...cards, { exercise: chin, e1rm: { set_id: "z", total_kg: 125, load_kg: 45 } }];
    expect(estimatedTotal(withChin, [["wp", "chin"], ["sq"]])).toEqual({
      total_kg: 195,
      parts: [{ exercise_id: "chin", load_kg: 45 }, { exercise_id: "sq", load_kg: 150 }],
      missing: [],
    });
  });

  it("is null with no e1RM at all", () => {
    expect(estimatedTotal([{ exercise: DIP, e1rm: null }], null)).toBeNull();
  });

  const good = (id: string, ex: string, kg: number, result: "good" | "no" = "good"): LoggedSet => ({ id, exercise_id: ex, set_type: "attempt", load_kg: kg, reps: 1, attempt_result: result });

  it("takes the best real Total: best Good Lift per lift within one Competition", () => {
    const comps = [
      { id: "c1", started_at: "2026-03-01T12:00:00Z", federation: null, attempts: [good("1", "sq", 140), good("2", "sq", 150), good("3", "wp", 40), good("4", "wp", 50, "no")] },
      { id: "c2", started_at: "2026-09-01T12:00:00Z", federation: null, attempts: [good("5", "sq", 150), good("6", MERGED.id, 42.5)] },
    ];
    expect(bestRealTotal(comps, lookup([SQUAT, PULL]), null)).toEqual({ competition_id: "c2", date: "2026-09-01", total_kg: 192.5 });
    expect(bestRealTotal(comps, lookup([SQUAT, PULL]), [["sq"]])).toEqual({ competition_id: "c1", date: "2026-03-01", total_kg: 150 });
  });

  it("counts only the best alternative Exercise in a Competition Lift slot", () => {
    const chin = exercise("chin", "weighted chin-up", { load_kind: "weighted_bodyweight", is_competition_lift: true });
    const comps = [{
      id: "c1",
      started_at: "2026-03-01T12:00:00Z",
      federation: "final_rep",
      liftGroups: [["sq"], ["wp", "chin"]],
      attempts: [good("1", "sq", 150), good("2", "wp", 40), good("3", "chin", 45)],
    }];
    expect(bestRealTotal(comps, lookup([SQUAT, PULL, chin]), null)).toEqual({
      competition_id: "c1",
      date: "2026-03-01",
      total_kg: 195,
    });
  });

  it("needs a Good Lift on every federation lift, and is null without Competitions", () => {
    const comps = [{ id: "c1", started_at: "2026-03-01T12:00:00Z", federation: null, attempts: [good("1", "sq", 140)] }];
    expect(bestRealTotal(comps, lookup([SQUAT, PULL]), [["sq"], ["wp"]])).toBeNull();
    expect(bestRealTotal([], lookup([SQUAT]), null)).toBeNull();
    expect(bestRealTotal([{ ...comps[0]!, attempts: [good("1", "sq", 140, "no")] }], lookup([SQUAT]), null)).toBeNull();
  });
});

// --- after a Workout ----------------------------------------------------------------------------

describe("Workout summary", () => {
  function data() {
    const w1 = workout("w1", "2026-11-01T12:00:00Z");
    const w2 = workout("w2", "2026-11-08T12:00:00Z", { session_id: "session" });
    const later = workout("w3", "2026-11-15T12:00:00Z");
    const b1 = block("b1", "w1", SQUAT.id);
    const b2 = block("b2", "w2", SQUAT.id, { prescription_id: "rx" });
    const b3 = block("b3", "w2", PULL.id, { position: 1 });
    const b4 = block("b4", "w3", SQUAT.id);
    const sets = [
      set(b1, { load_kg: 100, reps: 5 }),
      set(b1, { load_kg: 110, reps: 3 }),
      set(b2, { load_kg: 105, reps: 5 }), // new 5-rep max and best e1RM
      set(b2, { load_kg: 110, reps: 3 }), // ties the 3-rep max: not a PR
      set(b2, { load_kg: 100, reps: 5, done_at: null }),
      set(b3, { load_kg: 10, reps: 5, bodyweight_kg: 80 }), // first time: every record is new
      set(b4, { load_kg: 200, reps: 1 }), // a later Workout never counts as "before"
    ];
    return progressData({
      workouts: [w1, w2, later],
      blocks: [b1, b2, b3, b4],
      sets,
      prescriptions: new Map([["rx", prescription("rx", SQUAT.id, { sets: 3, reps_min: 5, load_kg: 105 })]]),
    });
  }

  it("lists new Training PRs, the e1RM change per Exercise, and sets done vs prescribed", () => {
    const summary = workoutSummary("w2", data(), lookup([SQUAT, PULL]), () => ({ min: 105, max: null }));
    expect(summary.exercises.map((e) => e.exercise.id)).toEqual(["sq", "wp"]);

    const squat = summary.exercises[0]!;
    expect(squat.newPrs).toEqual([{ kind: "rep_max", reps: 5, load_kg: 105, previous_kg: 100 }]);
    expect(squat.e1rm?.before?.total_kg).toBeCloseTo(121);
    expect(squat.e1rm?.after.total_kg).toBeCloseTo(122.5);
    expect(squat.e1rm?.newBest).toBe(true);

    const pull = summary.exercises[1]!;
    expect(pull.newPrs).toEqual([{ kind: "rep_max", reps: 5, load_kg: 10, previous_kg: null }]);
    expect(pull.e1rm?.before).toBeNull();

    expect(summary.prescribed).toEqual([{ exercise_id: "sq", prescribed: 3, done: 2, asWritten: false }]);
  });

  it("has no e1RM change for a timed Exercise and lists a longer hold as a new PR", () => {
    const hold = exercise("h", "front lever hold", { load_kind: "timed" });
    const w1 = workout("w1", "2026-11-01T12:00:00Z");
    const w2 = workout("w2", "2026-11-08T12:00:00Z");
    const b1 = block("b1", "w1", hold.id);
    const b2 = block("b2", "w2", hold.id);
    const d = progressData({
      workouts: [w1, w2],
      blocks: [b1, b2],
      sets: [set(b1, { reps: null, duration_s: 10 }), set(b2, { reps: null, duration_s: 12 })],
    });
    const [entry] = workoutSummary("w2", d, lookup([hold]), () => null).exercises;
    expect(entry?.e1rm).toBeNull();
    expect(entry?.newPrs).toEqual([{ kind: "hold", load_kg: 0, duration_s: 12, previous_s: 10 }]);
  });

  it("skips an Exercise missing from the catalog and an unknown Prescription", () => {
    const w = workout("w", "2026-11-01T12:00:00Z");
    const b = block("b", "w", "ghost", { prescription_id: "gone" });
    const summary = workoutSummary("w", progressData({ workouts: [w], blocks: [b], sets: [set(b)] }), lookup([]), () => null);
    expect(summary).toEqual({ exercises: [], prescribed: [] });
  });

  it("is empty for an unknown Workout", () => {
    expect(workoutSummary("nope", data(), lookup([SQUAT]), () => null)).toEqual({ exercises: [], prescribed: [] });
  });

  it("agrees with the engine on the records after the Workout", () => {
    const d = data();
    const before = exerciseHistory(SQUAT, d).filter((s) => s.workout_id !== "w3");
    const records = personalRecords(SQUAT.id, "external", before);
    const summary = workoutSummary("w2", d, lookup([SQUAT, PULL]), () => null);
    expect(summary.exercises[0]?.e1rm?.after.total_kg).toBeCloseTo(records.best_e1rm!.total_kg);
  });
});
