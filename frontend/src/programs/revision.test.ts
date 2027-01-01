import { beforeEach, describe, expect, it } from "vitest";
import { LocalDb } from "../db/local";
import type { DraftRow, DraftWeek } from "./importDraft";
import { draftRow, importDraft } from "./importFixtures";
import { applyRevision, importProgram, loadProgram, startSession, updatePrescription, updateSession } from "./repo";
import { type BaseWeek, alignWeeks, compareVersions, fileWeeks, lineChanges, snapshot } from "./revision";

// Every value below is invented.
const NOW = new Date("2026-03-20T12:00:00Z");
const TODAY = "2026-03-20";
const day = (label: string | null, ...rows: DraftRow[]) => ({ label, weekday: null, rest: null, rows });
const week = (number: number, ...sessions: DraftWeek["sessions"]): DraftWeek => ({ number, phase: null, sessions });
const id = (name: string) => name;
const FILE = [week(1, day("A", draftRow("squat"), draftRow("dip")), day("B", draftRow("row"))), week(2, day("A", draftRow("squat", { sets: 5 })))];

let db: LocalDb;
let programId: string;
let base: BaseWeek[];
beforeEach(async () => {
  db = new LocalDb(`revision-${crypto.randomUUID()}`);
  const ids = { squat: "squat", dip: "dip", row: "row" };
  programId = (await importProgram(db, importDraft({ weeks: FILE, attempts: [] }), ids, NOW)).id;
  base = snapshot(await program());
  await db.outbox.clear();
});

const program = async () => (await loadProgram(db, programId))!;
async function compare(weeks: DraftWeek[], logged: string[] = [], canon = id) {
  return compareVersions(base, await program(), fileWeeks({ weeks }, id), new Set(logged), canon, TODAY);
}
const kinds = (r: Awaited<ReturnType<typeof compare>>) => r.changes.map((c) => `${c.week}.${c.place} ${c.kind}${c.edited ? " edited" : ""}`);
/** The Program in short: each Session's name and "exercise sets". */
const shape = async () =>
  (await program()).weeks.map((w) => [
    w.week.position + 1,
    ...w.sessions.map((s) => `${s.session.position}${s.session.name}: ${s.prescriptions.map((p) => `${p.exercise_id} ${p.sets}`).join(", ")}`),
  ]);
async function take(weeks: DraftWeek[], keep: (key: string) => boolean = () => true) {
  const revision = await compare(weeks);
  const accepted = new Set(revision.changes.map((c) => c.key).filter(keep));
  base = await applyRevision(db, programId, base, revision, accepted, new Date("2026-03-21T12:00:00Z"));
}

describe("comparing two versions of the file", () => {
  it("finds nothing when the file did not change, whatever the Athlete edited", async () => {
    const [first] = (await program()).weeks[0]!.sessions;
    await updatePrescription(db, first!.prescriptions[0]!.id, { sets: 9 }, NOW);
    expect((await compare(FILE)).changes).toEqual([]);
  });

  it("tells changed, added and removed Sessions, and who else edited them", async () => {
    const [first] = (await program()).weeks[0]!.sessions;
    await updateSession(db, first!.session.id, { name: "Mine" }, NOW);
    const next = [week(1, day("A", draftRow("squat", { sets: 4 }))), week(3, day("C", draftRow("dip")))];
    expect(kinds(await compare(next))).toEqual(["1.0 changed edited", "1.1 removed", "2.0 removed", "3.0 added"]);
  });

  it("does not take the Sessions after an inserted one for changed", async () => {
    const [a, b] = FILE[0]!.sessions;
    expect(kinds(await compare([week(1, a!, day(null, draftRow("dip")), b!), FILE[1]!]))).toEqual(["1.1 added"]);
    expect(kinds(await compare([week(1, a!, day("New", draftRow("dip")), day("B", draftRow("row", { sets: 1 }))), FILE[1]!]))).toEqual([
      "1.1 added",
      "1.2 changed",
    ]);
  });

  it("leaves logged Sessions out and counts them", async () => {
    const [a, b] = (await program()).weeks[0]!.sessions.map((s) => s.session.id);
    const revision = await compare([week(1, day("A", draftRow("squat", { sets: 4 }))), FILE[1]!], [a!, b!]);
    expect([revision.changes, revision.locked]).toEqual([[], 2]);
  });

  it("drops what the app already says, and reads merged Exercises as one", async () => {
    const [first] = (await program()).weeks[0]!.sessions;
    await updatePrescription(db, first!.prescriptions[0]!.id, { sets: 4 }, NOW);
    const next = [week(1, day("A", draftRow("squat", { sets: 4 }), draftRow("dip")), FILE[0]!.sessions[1]!), FILE[1]!];
    expect((await compare(next)).changes).toEqual([]);
    const merged = [week(1, day("A", draftRow("back squat"), draftRow("dip")), FILE[0]!.sessions[1]!), FILE[1]!];
    expect((await compare(merged, [], (x) => (x === "squat" ? "back squat" : x))).changes).toEqual([]);
  });

  it("pairs a Session's lines by Exercise", () => {
    const lines = (...rows: DraftRow[]) => fileWeeks({ weeks: [week(1, day(null, ...rows))] }, id)[0]!.sessions[0]!.lines;
    const before = lines(draftRow("squat", { sets: 1 }), draftRow("squat"), draftRow("dip"));
    const after = lines(draftRow("squat"), draftRow("squat", { sets: 2 }), draftRow("row"));
    expect(lineChanges(before, after, id).map((l) => [l.before && `${l.before.exercise_id} ${l.before.sets}`, l.after && `${l.after.exercise_id} ${l.after.sets}`])).toEqual([
      ["squat 3", "squat 3"],
      ["squat 1", "squat 2"],
      [null, "row 3"],
      ["dip 3", null],
    ]);
  });
});

describe("Sessions that are behind", () => {
  it("are told apart, by their day or by a later logged one", async () => {
    const [a, b, c] = (await program()).weeks.flatMap((w) => w.sessions.map((s) => s.session.id));
    const gone = [week(3, day("C", draftRow("dip")))];
    const past = (r: Awaited<ReturnType<typeof compare>>) => r.changes.filter((x) => x.past).map((x) => x.sessionId);
    expect(past(await compare(gone))).toEqual([]);
    expect(past(await compare(gone, [b!]))).toEqual([a]);
    await db.programSessions.update(c!, { planned_on: "2026-03-19" });
    expect(past(await compare(gone))).toEqual([c]);
    await db.programSessions.update(c!, { planned_on: TODAY });
    expect(past(await compare(gone))).toEqual([]);
  });

  it("include a new one in a Week before the last one trained", async () => {
    const c = (await program()).weeks[1]!.sessions[0]!.session.id;
    const extra = day("X", draftRow("dip"));
    const next = [week(1, ...FILE[0]!.sessions, extra), week(2, ...FILE[1]!.sessions, extra), week(3, extra)];
    const added = async (logged: string[]) => (await compare(next, logged)).changes.map((x) => [x.week, x.kind, x.past]);
    expect(await added([c])).toEqual([[1, "added", true], [2, "added", false], [3, "added", false]]);
    expect(await added([])).toEqual([[1, "added", false], [2, "added", false], [3, "added", false]]);
  });
});

describe("a file whose old Weeks were deleted", () => {
  const titled = (number: number, phase: string | null): BaseWeek => ({ id: null, number, phase, sessions: [] });
  const known = [titled(1, "TRANSITION"), titled(2, "BLOC 1 - Semaine 1"), titled(3, "BLOC 1 - Semaine 2")];
  const align = (base: BaseWeek[], ...phases: (string | null)[]) =>
    alignWeeks(
      base,
      phases.map((phase, i) => ({ number: i + 1, phase, sessions: [] })),
    ).map((w) => [w.number, w.phase]);

  it("keeps each Week's place in the Program by its title", () => {
    expect(align(known, "TRANSITION", "BLOC 1 - Semaine 1", "BLOC 1 - Semaine 2", "BLOC 1 - Semaine 3").map(([n]) => n)).toEqual([1, 2, 3, 4]);
    expect(align(known, null, null)).toEqual([[2, "BLOC 1 - Semaine 1"], [3, "BLOC 1 - Semaine 2"]]);
    expect(align(known, "BLOC 1 - Semaine 2", "BLOC 1 - Semaine 3")).toEqual([[3, "BLOC 1 - Semaine 2"], [4, "BLOC 1 - Semaine 3"]]);
    expect(align([titled(1, null), titled(2, null)], "Semaine 2", "Semaine 3")).toEqual([[2, "Semaine 2"], [3, "Semaine 3"]]);
  });

  it("goes by the number when the titles do not tell", () => {
    expect(align([titled(1, "Force"), titled(2, "Force")], "Force", "Force", "Pic").map(([n]) => n)).toEqual([1, 2, 3]);
    expect(align(known, "BLOC 1 - Semaine 2", "BLOC 1 - Semaine 1").map(([n]) => n)).toEqual([1, 2]);
    expect(align([titled(1, null)], "PEAKING").map(([n]) => n)).toEqual([1]);
  });

  it("puts a file with only new Weeks after the known ones", () => {
    expect(align(known, "BLOC 1 - Semaine 3", "BLOC 1 - Semaine 4").map(([n]) => n)).toEqual([4, 5]);
    expect(align(known, "PEAKING", "TAPER").map(([n]) => n)).toEqual([4, 5]);
    expect(align(known, "BLOC 2 - Semaine 1", "BLOC 2 - Semaine 2").map(([n]) => n)).toEqual([4, 5]);
    expect(align([titled(1, null), titled(2, null)], "Semaine 3").map(([n]) => n)).toEqual([3]);
  });
});

describe("taking the changes", () => {
  it("brings them in, keeps the Session's row and day, and queues everything for sync", async () => {
    const [first] = (await program()).weeks[0]!.sessions;
    await db.programSessions.update(first!.session.id, { planned_on: "2026-04-01" });
    const next = [
      week(1, day("A", draftRow("squat", { sets: 4 })), day("New", draftRow("dip")), day("B", draftRow("row"))),
      week(4, day("D", draftRow("row", { sets: 2 }))),
    ];
    await take(next);
    expect(await shape()).toEqual([
      [1, "0A: squat 4", "1New: dip 3", "2B: row 3"],
      [4, "0D: row 2"],
    ]);
    expect((await program()).weeks[0]!.sessions[0]!.session).toMatchObject({ id: first!.session.id, planned_on: "2026-04-01" });
    // The Session and its old lines, the moved one, both new ones, the new Week, and the one gone.
    expect(new Set((await db.outbox.toArray()).map((e) => e.store))).toEqual(new Set(["programSessions", "prescriptions", "programWeeks"]));
    expect((await compare(next)).changes).toEqual([]);
  });

  it("does not offer again what was turned down, until the file changes there once more", async () => {
    const next = [week(1, day("A", draftRow("squat", { sets: 4 }), draftRow("dip")), day("B", draftRow("row")), day("C", draftRow("dip")))];
    const before = await shape();
    await take(next, () => false);
    expect(await shape()).toEqual(before);
    expect((await compare(next)).changes).toEqual([]);
    const later = [week(1, day("A", draftRow("squat", { sets: 6 }), draftRow("dip")), day("B", draftRow("row")), day("C", draftRow("dip", { sets: 1 })))];
    // Still the app's own version underneath, so it is said to differ.
    expect(kinds(await compare(later))).toEqual(["1.0 changed edited", "1.2 added edited"]);
  });

  it("leaves a Session alone once its Workout has started, even if it was ticked", async () => {
    const revision = await compare([week(1, day("A", draftRow("squat", { sets: 4 }))), FILE[1]!]);
    const [a, b] = (await program()).weeks[0]!.sessions.map((s) => s.session.id);
    await startSession(db, a!, new Map(), NOW);
    await startSession(db, b!, new Map(), NOW);
    const before = await shape();
    await applyRevision(db, programId, base, revision, new Set(revision.changes.map((c) => c.key)), NOW);
    expect(await shape()).toEqual(before);
  });
});
