import { beforeEach, describe, expect, it } from "vitest";
import { LocalDb } from "../db/local";
import { draftRow, importDraft } from "./importFixtures";
import * as repo from "./repo";

// Every value below is invented.
let db: LocalDb;
let clock: number;
const now = () => new Date((clock += 60_000));
const RESOLVED = { Squats: "sq", "Tractions pause": "wp", Dips: "dip" };

beforeEach(async () => {
  db = new LocalDb(`import-${crypto.randomUUID()}`);
  await db.open();
  clock = Date.UTC(2026, 2, 2, 18);
});

describe("importProgram", () => {
  it("creates a new inactive Program with its Weeks, Sessions, Prescriptions and Attempt Plans", async () => {
    const program = await repo.importProgram(db, importDraft(), RESOLVED, now());
    expect(program).toMatchObject({
      name: "Bloc test",
      active: false,
      note: "Fédération : Test",
      competition_name: "Open test",
      competition_date: "2027-04-03",
    });
    const loaded = (await repo.loadProgram(db, program.id))!;
    expect(loaded.weeks.map((w) => [w.week.position, w.week.phase])).toEqual([
      [0, "Volume"],
      [1, null],
    ]);
    const [day1, day2] = loaded.weeks[0]!.sessions;
    expect(day1!.session).toMatchObject({ position: 0, name: "Jour 1", weekday: null });
    expect(day2!.session).toMatchObject({ position: 1, name: "Jour 2 · Repos" });
    expect(day2!.prescriptions).toEqual([]);
    expect(day1!.prescriptions.map((rx) => [rx.position, rx.exercise_id, rx.sets, rx.reps_min, rx.percent_min, rx.percent_max])).toEqual([
      [0, "sq", 3, 5, 70, 75],
      [1, "wp", 4, 3, null, null],
    ]);
    expect(day1!.prescriptions[1]).toMatchObject({ rpe_min: 7, rpe_max: 8, note: "pause 2s" });

    const week2 = loaded.weeks[1]!.sessions[0]!;
    expect(week2.session).toMatchObject({ name: null, weekday: 2 });
    // I2: an unreadable prescription is still a Prescription, with 1 set and the text in its note.
    expect(week2.prescriptions[0]).toMatchObject({ sets: 1, reps_min: null, note: "Séries x Rep: 4 ou 5" });
    expect(week2.prescriptions.slice(1).map((rx) => [rx.superset_group, rx.load_kg, rx.emom_minutes])).toEqual([
      ["A", 10, null],
      ["A", null, 6],
    ]);
    expect(loaded.attemptPlans).toEqual([
      expect.objectContaining({ exercise_id: "sq", position: 0, opener_kg: 140, second_kg: 147.5, third_kg: null, rules: "152,5 ou rien" }),
    ]);
  });

  it("leaves the active Program active", async () => {
    const current = await repo.createProgram(db, "En cours", now());
    await repo.activateProgram(db, current.id, now());
    await repo.importProgram(db, importDraft(), RESOLVED, now());
    expect((await repo.activeProgram(db))?.id).toBe(current.id);
  });

  it("keeps the written Week numbers, in order, even with gaps", async () => {
    const base = importDraft();
    const draft = importDraft({ weeks: [{ ...base.weeks[1]!, number: 4 }, { ...base.weeks[0]!, number: 2 }] });
    const loaded = (await repo.loadProgram(db, (await repo.importProgram(db, draft, RESOLVED, now())).id))!;
    expect(loaded.weeks.map((w) => w.week.position)).toEqual([1, 3]);
  });

  it("queues every row in the outbox", async () => {
    await repo.importProgram(db, importDraft(), RESOLVED, now());
    const stores = (await db.outbox.toArray()).map((e) => e.store);
    const count = (store: string) => stores.filter((s) => s === store).length;
    expect([count("programs"), count("programWeeks"), count("programSessions"), count("prescriptions"), count("attemptPlans")]).toEqual([1, 2, 3, 5, 1]);
  });

  it("drops a range top that is below its bottom, so the server accepts every row", async () => {
    const draft = importDraft({
      weeks: [
        {
          number: 1,
          phase: null,
          sessions: [
            {
              label: "J1",
              weekday: null,
              rest: null,
              rows: [draftRow("Squats", { reps_min: 5, reps_max: 3, percent_min: null, percent_max: 80, rpe_min: 9, rpe_max: 8 })],
            },
          ],
        },
      ],
      attempts: [],
    });
    const loaded = (await repo.loadProgram(db, (await repo.importProgram(db, draft, RESOLVED, now())).id))!;
    expect(loaded.weeks[0]!.sessions[0]!.prescriptions[0]).toMatchObject({
      reps_min: 5,
      reps_max: null,
      percent_min: null,
      percent_max: null,
      rpe_min: 9,
      rpe_max: null,
    });
  });

  it("cuts long labels to the server's limits", async () => {
    const draft = importDraft({
      program: { name: "N".repeat(300), note: null, competition_name: "C".repeat(300), competition_date: null },
      weeks: [{ number: 1, phase: "P".repeat(60), sessions: [{ label: "L".repeat(60), weekday: null, rest: "R".repeat(60), rows: [] }] }],
      attempts: [],
    });
    const loaded = (await repo.loadProgram(db, (await repo.importProgram(db, draft, RESOLVED, now())).id))!;
    expect(loaded.program.name).toHaveLength(120);
    expect(loaded.program.competition_name).toHaveLength(120);
    expect(loaded.weeks[0]!.week.phase).toHaveLength(40);
    expect(loaded.weeks[0]!.sessions[0]!.session.name).toHaveLength(80);
  });

  it("writes nothing when a name was left unresolved", async () => {
    await expect(repo.importProgram(db, importDraft(), { Squats: "sq" }, now())).rejects.toThrow("Tractions pause");
    expect(await db.programs.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });
});
