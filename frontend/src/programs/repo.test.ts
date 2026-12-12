import { beforeEach, describe, expect, it } from "vitest";
import { LocalDb } from "../db/local";
import { addWeighIn, finishWorkout, liveSets, loadWorkout, startWorkout } from "../workouts/repo";
import { emomMinutes, timelineItems } from "../workouts/groups";
import * as repo from "./repo";

// Every value below is invented.
let db: LocalDb;
let clock: number;
const now = () => new Date((clock += 60_000));
const SQUAT = { id: "sq", unilateral: false };
const LUNGE = { id: "lu", unilateral: true };
const KINDS = new Map([
  ["sq", { load_kind: "external" as const, load_step: 2.5 }],
  ["wp", { load_kind: "weighted_bodyweight" as const, load_step: 1 }],
]);

beforeEach(async () => {
  db = new LocalDb(`programs-${crypto.randomUUID()}`);
  await db.open();
  clock = Date.UTC(2026, 2, 2, 18);
});

async function built() {
  const program = await repo.createProgram(db, "Bloc force", now());
  const loaded = (await repo.loadProgram(db, program.id))!;
  const week = loaded.weeks[0]!.week;
  const session = loaded.weeks[0]!.sessions[0]!.session;
  return { program, week, session };
}

describe("Programs", () => {
  it("builds from scratch: one Week holding one empty Session", async () => {
    const { program, week, session } = await built();
    expect(program).toMatchObject({ name: "Bloc force", active: false, deleted_at: null });
    expect(week).toMatchObject({ program_id: program.id, position: 0, phase: null });
    expect(session).toMatchObject({ week_id: week.id, position: 0, weekday: null });
    expect(await repo.listPrograms(db)).toHaveLength(1);
  });

  it("renames, sets a Competition target, and bumps updated_at", async () => {
    const { program } = await built();
    const out = await repo.updateProgram(db, program.id, { name: "Prépa", competition_name: "Open", competition_date: "2027-05-01" }, now());
    expect(out).toMatchObject({ name: "Prépa", competition_date: "2027-05-01" });
    expect(out.updated_at > program.updated_at).toBe(true);
  });

  it("lists inactive Programs newest first", async () => {
    await repo.createProgram(db, "A", now());
    await repo.createProgram(db, "B", now());
    expect((await repo.listPrograms(db)).map((p) => p.name)).toEqual(["B", "A"]);
    expect(await repo.activeProgram(db)).toBeNull();
  });

  it("keeps one active Program, listed first", async () => {
    const a = await repo.createProgram(db, "A", now());
    const b = await repo.createProgram(db, "B", now());
    await repo.activateProgram(db, a.id, now());
    expect((await repo.activeProgram(db))?.id).toBe(a.id);
    await repo.activateProgram(db, b.id, now());
    expect((await repo.listPrograms(db)).map((p) => [p.name, p.active])).toEqual([
      ["B", true],
      ["A", false],
    ]);
  });

  it("tombstones a Program and everything under it", async () => {
    const { program, session } = await built();
    const rx = await repo.addPrescription(db, session.id, SQUAT, now());
    const plan = await repo.addAttemptPlan(db, program.id, "sq", now());
    await repo.deleteProgram(db, program.id, now());
    expect(await repo.loadProgram(db, program.id)).toBeNull();
    expect(await repo.listPrograms(db)).toEqual([]);
    for (const row of [await db.prescriptions.get(rx.id), await db.attemptPlans.get(plan.id), await db.programSessions.get(session.id)]) {
      expect(row?.deleted_at).not.toBeNull();
    }
    await repo.deleteProgram(db, program.id, now()); // a repeat is a no-op
    await expect(repo.addAttemptPlan(db, program.id, "sq", now())).rejects.toThrow();
  });
});

describe("Weeks and Sessions", () => {
  it("adds Weeks at the end, sets a phase, duplicates a Week right after it", async () => {
    const { program, week, session } = await built();
    await repo.updateSession(db, session.id, { name: "Lourd", weekday: 0 }, now());
    await repo.addPrescription(db, session.id, SQUAT, now());
    const third = await repo.addWeek(db, program.id, now());
    expect(third.position).toBe(1);
    await repo.setPhase(db, week.id, "build", now());
    const copy = await repo.duplicateWeek(db, week.id, now());
    const loaded = (await repo.loadProgram(db, program.id))!;
    expect(loaded.weeks.map((w) => [w.week.id, w.week.position, w.week.phase])).toEqual([
      [week.id, 0, "build"],
      [copy.id, 1, "build"],
      [third.id, 2, null],
    ]);
    const [copied] = loaded.weeks[1]!.sessions;
    expect(copied!.session).toMatchObject({ name: "Lourd", weekday: 0 });
    expect(copied!.session.id).not.toBe(session.id);
    expect(copied!.prescriptions.map((p) => p.exercise_id)).toEqual(["sq"]);
    expect(copied!.prescriptions[0]!.session_id).toBe(copied!.session.id);
  });

  it("deletes a Week with its Sessions and renumbers the rest", async () => {
    const { program, week, session } = await built();
    const rx = await repo.addPrescription(db, session.id, SQUAT, now());
    const second = await repo.addWeek(db, program.id, now());
    await repo.deleteWeek(db, week.id, now());
    const loaded = (await repo.loadProgram(db, program.id))!;
    expect(loaded.weeks.map((w) => [w.week.id, w.week.position])).toEqual([[second.id, 0]]);
    expect((await db.prescriptions.get(rx.id))?.deleted_at).not.toBeNull();
    await repo.deleteWeek(db, week.id, now());
  });

  it("starts again at Week 1 and Day 1 once everything was deleted", async () => {
    const { program, week, session } = await built();
    await repo.deleteSession(db, session.id, now());
    expect((await repo.addSession(db, week.id, now())).position).toBe(0);
    await repo.deleteWeek(db, week.id, now());
    expect((await repo.addWeek(db, program.id, now())).position).toBe(0);
  });

  it("orders rows sharing a position (two devices) by creation", async () => {
    const { program, week, session } = await built();
    const twin = await repo.addSession(db, week.id, now());
    await db.programSessions.update(twin.id, { position: 0 });
    const ids = (await repo.loadProgram(db, program.id))!.weeks[0]!.sessions.map((s) => s.session.id);
    expect(ids).toEqual([session.id, twin.id]);
  });

  it("adds, reorders and deletes Sessions", async () => {
    const { program, week, session } = await built();
    const second = await repo.addSession(db, week.id, now());
    const third = await repo.addSession(db, week.id, now());
    await repo.moveSession(db, third.id, -1, now());
    await repo.moveSession(db, session.id, -1, now()); // already first: nothing moves
    const order = async () => (await repo.loadProgram(db, program.id))!.weeks[0]!.sessions.map((s) => s.session.id);
    expect(await order()).toEqual([session.id, third.id, second.id]);
    await repo.deleteSession(db, session.id, now());
    expect(await order()).toEqual([third.id, second.id]);
    const positions = (await repo.loadProgram(db, program.id))!.weeks[0]!.sessions.map((s) => s.session.position);
    expect(positions).toEqual([0, 1]);
    await repo.deleteSession(db, session.id, now());
  });
});

describe("Prescriptions", () => {
  it("adds 3 × 5 at the end, per side for a unilateral Exercise, edits, reorders and deletes", async () => {
    const { session } = await built();
    const squat = await repo.addPrescription(db, session.id, SQUAT, now());
    const lunge = await repo.addPrescription(db, session.id, LUNGE, now());
    expect(squat).toMatchObject({ sets: 3, reps_min: 5, per_side: false, position: 0 });
    expect(lunge).toMatchObject({ per_side: true, position: 1 });
    const edited = await repo.updatePrescription(db, squat.id, { percent_min: 70, rpe_min: 7, superset_group: "A" }, now());
    expect(edited).toMatchObject({ percent_min: 70, rpe_min: 7, superset_group: "A" });
    await repo.movePrescription(db, lunge.id, -1, now());
    const ids = async () => (await db.prescriptions.where("session_id").equals(session.id).toArray()).filter((p) => !p.deleted_at).sort((a, b) => a.position - b.position).map((p) => p.id);
    expect(await ids()).toEqual([lunge.id, squat.id]);
    await repo.deletePrescription(db, lunge.id, now());
    expect(await ids()).toEqual([squat.id]);
    expect((await db.prescriptions.get(squat.id))?.position).toBe(0);
    await repo.deletePrescription(db, lunge.id, now());
  });
});

describe("Reference Maxes and Attempt Plans", () => {
  it("keeps one live Reference Max per Exercise, edited in place, cleared by null", async () => {
    await repo.setReferenceMax(db, "sq", 150, now());
    await repo.setReferenceMax(db, "sq", 155, now());
    const maxes = await repo.referenceMaxes(db);
    expect(maxes.get("sq")?.max_kg).toBe(155);
    expect(await db.referenceMaxes.count()).toBe(1);
    // A duplicate that came from another device is folded away on the next write.
    await db.referenceMaxes.add({ ...maxes.get("sq")!, id: "dup", updated_at: "2020-01-01T00:00:00.000Z" });
    await repo.setReferenceMax(db, "sq", 160, now());
    expect((await db.referenceMaxes.get("dup"))?.deleted_at).not.toBeNull();
    await repo.setReferenceMax(db, "sq", null, now());
    expect((await repo.referenceMaxes(db)).size).toBe(0);
    await repo.setReferenceMax(db, "sq", null, now());
  });

  it("adds, edits and deletes Attempt Plan rows", async () => {
    const { program } = await built();
    const row = await repo.addAttemptPlan(db, program.id, "sq", now());
    const second = await repo.addAttemptPlan(db, program.id, "wp", now());
    expect(second.position).toBe(1);
    await repo.updateAttemptPlan(db, row.id, { opener_kg: 110, second_kg: 117.5, rules: "Prudent" }, now());
    await repo.deleteAttemptPlan(db, second.id, now());
    await repo.deleteAttemptPlan(db, second.id, now());
    const loaded = (await repo.loadProgram(db, program.id))!;
    expect(loaded.attemptPlans.map((a) => [a.opener_kg, a.second_kg, a.rules])).toEqual([[110, 117.5, "Prudent"]]);
  });
});

describe("running a Session", () => {
  it("starts a Workout linked to the Session, pre-filled with the targets", async () => {
    const { session } = await built();
    const squat = await repo.addPrescription(db, session.id, SQUAT, now());
    await repo.updatePrescription(db, squat.id, { sets: 2, percent_min: 70, reps_min: 4, reps_max: 6 }, now());
    const pull = await repo.addPrescription(db, session.id, { id: "wp", unilateral: false }, now());
    await repo.updatePrescription(db, pull.id, { sets: 1, amrap: true, percent_min: 80, per_side: true }, now());
    const lunge = await repo.addPrescription(db, session.id, LUNGE, now());
    await repo.updatePrescription(db, lunge.id, { sets: 1, load_kg: 20 }, now());
    await repo.setReferenceMax(db, "sq", 150, now());
    await repo.setReferenceMax(db, "wp", 40, now());
    await addWeighIn(db, 70, "2026-03-01", now());

    const workout = await repo.startSession(db, session.id, KINDS, now());
    expect(workout).toMatchObject({ session_id: session.id, finished_at: null });
    const loaded = (await loadWorkout(db, workout.id))!;
    expect(loaded.blocks.map((b) => [b.block.prescription_id, b.block.per_side])).toEqual([
      [squat.id, false],
      [pull.id, true],
      [lunge.id, true],
    ]);
    const [sq, wp, lu] = loaded.blocks;
    expect(sq!.sets.map((s) => [s.load_kg, s.reps, s.set_type, s.done_at])).toEqual([
      [105, 4, "working", null],
      [105, 4, "working", null],
    ]);
    // (70 + 40) × 80% = 88 → 18 added kg; AMRAP leaves reps open; per side is a pair.
    expect(wp!.sets.map((s) => [s.load_kg, s.reps, s.set_type, s.side])).toEqual([
      [18, null, "amrap", "left"],
      [18, null, "amrap", "right"],
    ]);
    // An unknown Exercise falls back to a barbell; the explicit load is used as written.
    expect(lu!.sets.map((s) => s.load_kg)).toEqual([20, 20]);
  });

  it("runs a Superset group as one Superset and an EMOM as its minutes (#30)", async () => {
    const { session } = await built();
    const squat = await repo.addPrescription(db, session.id, SQUAT, now());
    const a = await repo.addPrescription(db, session.id, { id: "wp", unilateral: false }, now());
    const b = await repo.addPrescription(db, session.id, { id: "dip", unilateral: false }, now());
    const e = await repo.addPrescription(db, session.id, { id: "mu", unilateral: false }, now());
    const f = await repo.addPrescription(db, session.id, { id: "pu", unilateral: false }, now());
    const lone = await repo.addPrescription(db, session.id, { id: "row", unilateral: false }, now());
    await repo.updatePrescription(db, a.id, { sets: 2, superset_group: "A", load_kg: 10 }, now());
    await repo.updatePrescription(db, b.id, { sets: 2, superset_group: "A" }, now());
    await repo.updatePrescription(db, e.id, { emom_minutes: 5, superset_group: "B", reps_min: 2 }, now());
    await repo.updatePrescription(db, f.id, { emom_minutes: 5, superset_group: "B", reps_min: 4 }, now());
    await repo.updatePrescription(db, lone.id, { emom_minutes: 3, reps_min: 6 }, now());

    const workout = await repo.startSession(db, session.id, KINDS, now());
    const items = timelineItems((await loadWorkout(db, workout.id))!.blocks);
    expect(items.map((i) => [i.kind, i.minutes, i.blocks.map((x) => x.block.prescription_id)])).toEqual([
      ["exercise", null, [squat.id]],
      ["superset", null, [a.id, b.id]],
      ["emom", 5, [e.id, f.id]],
      ["emom", 3, [lone.id]],
    ]);
    const [, superset, emom, single] = items;
    expect(superset!.blocks[0]!.sets.map((s) => [s.load_kg, s.position])).toEqual([
      [10, 0],
      [10, 1],
    ]);
    expect(emomMinutes(emom!).map((m) => [m.minute, m.block.exercise_id, m.sets[0]!.reps, m.state])).toEqual([
      [1, "mu", 2, "blank"],
      [2, "pu", 4, "blank"],
      [3, "mu", 2, "blank"],
      [4, "pu", 4, "blank"],
      [5, "mu", 2, "blank"],
    ]);
    expect(emomMinutes(single!)).toHaveLength(3);
  });

  it("a lone Superset label is just an Exercise block", async () => {
    const { session } = await built();
    const rx = await repo.addPrescription(db, session.id, SQUAT, now());
    await repo.updatePrescription(db, rx.id, { superset_group: "C" }, now());
    const workout = await repo.startSession(db, session.id, KINDS, now());
    const [blk] = (await loadWorkout(db, workout.id))!.blocks;
    expect(blk!.block).toMatchObject({ kind: "exercise", group_id: null });
  });

  it("leaves the load empty when the target cannot be worked out", async () => {
    const { session } = await built();
    const rx = await repo.addPrescription(db, session.id, SQUAT, now());
    await repo.updatePrescription(db, rx.id, { sets: 1, percent_min: 70 }, now());
    const workout = await repo.startSession(db, session.id, KINDS, now());
    const [blk] = (await loadWorkout(db, workout.id))!.blocks;
    expect((await liveSets(db, blk!.block.id))[0]).toMatchObject({ load_kg: null, reps: 5 });
  });

  it("finds each Session's Workout, the latest one when logged twice", async () => {
    const { program, session, week } = await built();
    const other = await repo.addSession(db, week.id, now());
    const first = await repo.startSession(db, session.id, KINDS, now());
    const second = await repo.startSession(db, session.id, KINDS, now());
    await finishWorkout(db, second.id, now());
    await startWorkout(db, now()); // an ad hoc Workout follows no Session
    const loaded = (await repo.loadProgram(db, program.id))!;
    const ids = repo.flatSessions(loaded).map((s) => s.session.id);
    expect(ids).toEqual([session.id, other.id]);
    const logs = await repo.sessionLogs(db, ids);
    expect(logs.get(session.id)?.workout.id).toBe(second.id);
    expect(logs.has(other.id)).toBe(false);
    expect(first.id).not.toBe(second.id);
    expect((await repo.sessionLogs(db, [])).size).toBe(0);
  });

  it("reads an Exercise's logged sets oldest first", async () => {
    const { session } = await built();
    await repo.addPrescription(db, session.id, SQUAT, now());
    await repo.startSession(db, session.id, KINDS, now());
    const sets = await repo.setsOf(db, ["sq"]);
    expect(sets).toHaveLength(3);
    expect(await repo.setsOf(db, ["none"])).toEqual([]);
  });
});

describe("Prescription ranges", () => {
  it("drops a change that would break a range, and clears an RPE top below a new bottom", async () => {
    const { session } = await built();
    const rx = await repo.addPrescription(db, session.id, SQUAT, now());
    expect((await repo.updatePrescription(db, rx.id, { reps_max: 3 }, now())).reps_max).toBeNull(); // below 5
    expect((await repo.updatePrescription(db, rx.id, { percent_max: 80 }, now())).percent_max).toBeNull(); // no bottom
    await repo.updatePrescription(db, rx.id, { rpe_min: 7, rpe_max: 8 }, now());
    expect(await repo.updatePrescription(db, rx.id, { rpe_min: 8.5 }, now())).toMatchObject({ rpe_min: 8.5, rpe_max: null });
    await repo.updatePrescription(db, rx.id, { rpe_max: 9 }, now());
    expect(await repo.updatePrescription(db, rx.id, { rpe_min: 8 }, now())).toMatchObject({ rpe_min: 8, rpe_max: 9 });
    expect(await repo.updatePrescription(db, rx.id, { rpe_min: null }, now())).toMatchObject({ rpe_min: null, rpe_max: null });
  });
});

describe("sync", () => {
  it("queues every Program write, and pushes a Program before the Workout that follows it", async () => {
    const { push } = await import("../sync/push");
    const { fakeSync } = await import("../test/fakeSync");
    const { program, week, session } = await built();
    const rx = await repo.addPrescription(db, session.id, SQUAT, now());
    await repo.setReferenceMax(db, "sq", 150, now());
    const plan = await repo.addAttemptPlan(db, program.id, "sq", now());
    const workout = await repo.startSession(db, session.id, KINDS, now());
    const stores = new Set((await db.outbox.toArray()).map((e) => e.store));
    expect(stores).toEqual(
      new Set(["programs", "programWeeks", "programSessions", "prescriptions", "referenceMaxes", "attemptPlans", "workouts", "workoutBlocks", "workoutSets"]),
    );

    expect((await push(db)).dropped).toBe(0);
    const first = (path: string) => fakeSync.requests.findIndex((r) => r.startsWith(`PUT ${path}/`));
    expect(first("/programs")).toBeLessThan(first("/program-weeks"));
    expect(first("/program-sessions")).toBeLessThan(first("/workouts"));
    expect(fakeSync.get("workouts", workout.id)).toMatchObject({ session_id: session.id });
    expect(fakeSync.get("prescriptions", rx.id)).toMatchObject({ session_id: session.id, sets: 3 });
    expect(fakeSync.get("attempt_plans", plan.id)).toMatchObject({ program_id: program.id });

    // A delete cascades on the server like on the phone.
    await repo.deleteWeek(db, week.id, now());
    await push(db);
    expect(fakeSync.get("prescriptions", rx.id)?.deleted_at).not.toBeNull();
    expect(await db.outbox.count()).toBe(0);
  });
});
