import { describe, expect, it } from "vitest";
import type { SessionLog } from "../programs/logic";
import type { PlacedSession } from "../programs/repo";
import type { Prescription, Program, ProgramSession, ProgramWeek } from "../programs/types";
import { NOT_A_COMPETITION, type Workout } from "../workouts/types";
import * as cal from "./logic";
import type { DayEntry } from "./types";

const sync = (id: string) => ({ id, created_at: "", updated_at: "", deleted_at: null });
const TODAY = "2026-03-04"; // a Wednesday

function placed(id: string, week: number, extra: Partial<ProgramSession> = {}, rxs: Partial<Prescription>[] = []): PlacedSession {
  return {
    week: { ...sync(`w${week}`), program_id: "p", position: week, phase: `phase ${week}` } as ProgramWeek,
    session: { ...sync(id), week_id: `w${week}`, position: 0, weekday: null, name: id, planned_on: null, ...extra },
    prescriptions: rxs.map((rx, i) => ({ id: `${id}${i}`, sets: 3, percent_min: null, percent_max: null, rpe_min: null, rpe_max: null, ...rx }) as Prescription),
  };
}
const workout = (id: string, at: string, extra: Partial<Workout> = {}): Workout => ({
  ...sync(id),
  started_at: at,
  finished_at: at,
  note: null,
  session_id: null,
  ...NOT_A_COMPETITION,
  ...extra,
});
const log = (id: string, at: string): SessionLog => ({ workout: workout(`${id}-w`, at), blocks: [] });
const NONE = new Map<string, SessionLog>();

function build(sessions: PlacedSession[], logs = NONE, extra: { workouts?: Workout[]; entries?: DayEntry[]; goal?: string } = {}) {
  const program = { ...sync("p"), competition_date: extra.goal ?? null } as Program;
  return cal.buildCalendar({
    loaded: { program, weeks: [], attemptPlans: [] },
    sessions,
    logs,
    statusOf: (id) => (logs.has(id) ? "done" : (sessions.find((s) => s.session.id === id)!.session.planned_on ?? "9") < TODAY ? "missed" : "upcoming"),
    workouts: extra.workouts ?? [],
    entries: extra.entries ?? [],
    today: TODAY,
  });
}

describe("days", () => {
  it("counts across months, years and the clock change", () => {
    expect(cal.addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(cal.addDays("2026-03-29", 1)).toBe("2026-03-30");
    expect(cal.daysBetween("2026-02-28", "2026-03-30")).toBe(30);
    expect([cal.weekdayOf("2026-03-02"), cal.weekdayOf("2026-03-08")]).toEqual([0, 6]);
    expect(cal.mondayOf("2026-03-08")).toBe("2026-03-02");
  });
});

describe("planDays", () => {
  const program = [0, 1, 2].flatMap((w) => ["a", "b", "c"].map((d) => placed(`${d}${w}`, w)));

  it("starts each Program Week on a Monday", () => {
    const days = [...cal.planDays(program, "2026-03-02", [0, 2, 5]).values()];
    expect(days).toEqual(["02", "04", "07", "09", "11", "14", "16", "18", "21"].map((d) => `2026-03-${d}`));
  });

  it("begun midweek, runs on without leaving a training day empty", () => {
    const days = [...cal.planDays(program, TODAY, [0, 2, 5]).values()];
    expect(days).toEqual(["04", "07", "09", "11", "14", "16", "18", "21", "23"].map((d) => `2026-03-${d}`));
  });

  it("keeps the weekdays the Sessions name", () => {
    const named = [placed("a", 0, { weekday: 1 }), placed("b", 0, { weekday: 4 })];
    expect([...cal.planDays(named, "2026-03-02", [0, 1, 4]).values()]).toEqual(["2026-03-03", "2026-03-06"]);
    expect([...cal.planDays(named, "2026-03-02", [0, 4]).values()]).toEqual(["2026-03-02", "2026-03-06"]);
  });

  it("places nothing without a training day", () => {
    expect(cal.planDays(program, TODAY, []).size).toBe(0);
  });
});

describe("usualWeekdays", () => {
  const two = [placed("a", 0), placed("b", 0)];
  it("reads the Program first, then the log, then spreads them", () => {
    expect(cal.usualWeekdays([placed("a", 0, { weekday: 3 }), placed("b", 0, { weekday: 1 })], [], TODAY)).toEqual([1, 3]);
    const tuesdaysAndFridays = ["02-24", "02-17", "02-20", "02-27", "02-22"].map((d) => workout(d, `2026-${d}T12:00:00Z`));
    expect(cal.usualWeekdays(two, tuesdaysAndFridays, TODAY)).toEqual([1, 4]);
    expect(cal.usualWeekdays(two, [workout("old", "2025-01-07T12:00:00Z")], TODAY)).toEqual([0, 3]);
  });
});

describe("buildCalendar", () => {
  it("shows done Sessions on the day done, missed ones on their day, and lists those without a day", () => {
    const sessions = [
      placed("done", 0, { planned_on: "2026-03-09" }),
      placed("missed", 0, { planned_on: "2026-03-03" }),
      placed("next", 1, { planned_on: "2026-03-06" }),
      placed("lost", 1),
    ];
    const logs = new Map([["done", log("done", "2026-03-02T12:00:00Z")]]);
    const c = build(sessions, logs, {
      workouts: [workout("done-w", "2026-03-02T12:00:00Z"), workout("free", "2026-03-05T12:00:00Z"), workout("years ago", "2020-01-01T12:00:00Z")],
      entries: [
        { ...sync("run"), day: "2026-03-07", kind: "activity", title: "Footing" },
        { ...sync("ill"), day: "2026-03-08", kind: "off", title: null },
      ],
      goal: "2026-03-14",
    });
    const at = (day: string) => (c.byDay.get(day) ?? []).map((i) => `${i.id}:${i.status}`);
    expect(at("2026-03-02")).toEqual(["done:done"]);
    expect(at("2026-03-03")).toEqual(["missed:missed"]);
    expect(at("2026-03-05")).toEqual(["free:extra"]);
    expect(at("2026-03-07")).toEqual(["run:extra"]);
    expect(at("2026-03-14")).toEqual(["goal:goal"]);
    expect(c.off.has("2026-03-08")).toBe(true);
    expect(c.undated.map((s) => s.session.id)).toEqual(["lost"]);
    expect(c.weeks.map((w) => [w.monday, w.number])).toEqual([["2026-03-02", 1], ["2026-03-09", null]]);
  });

  it("names a week after the later Program Week when one put off into it makes a tie", () => {
    const sessions = [
      placed("a", 0, { planned_on: "2026-03-03" }),
      placed("late", 0, { planned_on: "2026-03-09" }),
      placed("b", 1, { planned_on: "2026-03-11" }),
    ];
    expect(build(sessions).weeks.map((w) => w.number)).toEqual([1, 2]);
  });

  it("replaces the goal by the Competition once it is logged", () => {
    const meet = workout("meet", "2026-03-20T12:00:00Z", { ruleset: "x" as Workout["ruleset"], competition_date: "2026-03-14" });
    expect(build([], NONE, { workouts: [meet], goal: "2026-03-14" }).byDay.get("2026-03-14")!.map((i) => i.id)).toEqual(["meet"]);
  });
});

describe("sessionLoads", () => {
  it("scales with sets and intensity, and calls heavy what is", () => {
    const loads = cal.sessionLoads([
      placed("hard", 0, {}, [{ sets: 5, percent_min: 80, percent_max: 90 }]),
      placed("rpe", 0, {}, [{ sets: 3, rpe_min: 9 }]),
      placed("easy", 0, {}, [{ sets: 2, percent_min: 50 }]),
      placed("open", 0, {}, [{}]),
      placed("empty", 0),
    ]);
    expect([...loads.values()].map((l) => [l.level, l.heavy])).toEqual([[5, true], [3, true], [1, false], [2, false], [1, false]]);
    expect(cal.sessionLoads([placed("empty", 0)]).get("empty")!.level).toBe(1);
  });
});

describe("changes", () => {
  const heavy = [{ percent_min: 90 }];
  const a = placed("a", 0, { planned_on: "2026-03-05" }, heavy);
  const b = placed("b", 0, { planned_on: "2026-03-07" }, heavy);
  const missed = placed("m", 0, { planned_on: "2026-03-02" });
  const all = [missed, a, b];

  it("moves to a free day, swaps with the Session there, and never sends one into the past", () => {
    const c = build(all);
    expect([...cal.moveTo(c, a, "2026-03-06").changes]).toEqual([["a", "2026-03-06"]]);
    const swap = cal.moveTo(c, a, "2026-03-07");
    expect([...swap.changes]).toEqual([["a", "2026-03-07"], ["b", "2026-03-05"]]);
    expect(swap.swapped).toBe(b);
    expect([...cal.moveTo(c, missed, "2026-03-07").changes]).toEqual([["m", "2026-03-07"]]);
  });

  it("shifts what is planned from a day on, never what is done", () => {
    const logs = new Map([["b", log("b", "2026-03-04T12:00:00Z")]]);
    expect([...cal.shiftFrom(all, NONE, "2026-03-05", 2)]).toEqual([["a", "2026-03-07"], ["b", "2026-03-09"]]);
    expect([...cal.shiftFrom(all, logs, "2026-03-05", 2)]).toEqual([["a", "2026-03-07"]]);
  });

  it("warns, the most serious first", () => {
    const off: DayEntry = { ...sync("o"), day: "2026-03-06", kind: "off", title: null };
    const warn = (changes: [string, string | null][], goal: string | null = null, entries: DayEntry[] = []) =>
      cal.warningFor(all, NONE, build(all, NONE, { entries }), new Map(changes), goal);
    expect(warn([["a", "2026-03-06"]])).toEqual({ kind: "heavy", other: b });
    expect(warn([["a", "2026-03-06"]], null, [off])).toEqual({ kind: "off" });
    expect(warn([["a", "2026-03-07"]])).toEqual({ kind: "double" });
    expect(warn([["a", "2026-03-20"]], "2026-03-14")).toEqual({ kind: "afterGoal", count: 1 });
    expect(warn([["a", "2026-03-12"]])).toBeNull();
    expect(warn([["a", null]])).toBeNull();
    expect(warn([["a", "2026-03-06"], ["b", "2026-03-08"], ["m", "2026-03-09"]])).toBeNull();
    // A heavy Session done the day before counts too.
    const logs = new Map([["b", log("b", "2026-03-04T12:00:00Z")]]);
    expect(cal.warningFor(all, logs, build(all, logs), new Map([["a", "2026-03-05"]]), null)).toEqual({ kind: "heavy", other: b });
  });
});
