import { describe, expect, it } from "vitest";
import type { HealthDay } from "../health/types";
import { byPart, cycleDay, cycleLengths, cycleState, periodDays, problemWith, usualLength } from "./logic";
import type { Period } from "./types";

const period = (start_on: string, end_on: string | null = null): Period => ({ id: start_on, created_at: "", updated_at: "", deleted_at: null, start_on, end_on });
// Invented: 28 then 30 days, in no order.
const THREE = [period("2026-03-02", "2026-03-06"), period("2026-01-03", "2026-01-07"), period("2026-01-31", "2026-02-04")];

describe("cycles", () => {
  it("measures each full cycle and averages them", () => {
    expect([...cycleLengths(THREE)]).toEqual([["2026-01-03", 28], ["2026-01-31", 30]]);
    expect(usualLength(THREE)).toBe(29);
    expect(usualLength([THREE[0]!])).toBeNull();
  });

  it("does not take a gap in the notes for a long cycle", () => {
    expect(usualLength([...THREE, period("2025-06-01")])).toBe(29);
  });

  it("counts days from the first one, and stops when nothing was noted for long", () => {
    expect(cycleDay(THREE, "2026-01-03")).toBe(1);
    expect(cycleDay(THREE, "2026-02-10")).toBe(11);
    expect(cycleDay(THREE, "2026-01-02")).toBeNull();
    expect(cycleDay(THREE, "2026-08-01")).toBeNull();
  });

  it("estimates the next start only after a full cycle", () => {
    expect(cycleState(THREE, "2026-03-13")).toMatchObject({ day: 12, usual: 29, next: { from: "2026-03-31", to: "2026-03-31" }, open: null });
    expect(cycleState([THREE[0]!], "2026-03-13").next).toBeNull();
    expect(cycleState(THREE, "2026-08-01")).toMatchObject({ day: null, next: null });
    expect(cycleState([], "2026-03-13")).toMatchObject({ day: null, last: null });
  });

  it("gives a range when the latest cycles are uneven", () => {
    const uneven = [period("2026-01-01"), period("2026-01-27"), period("2026-03-06")]; // 26 then 38 days
    expect(cycleState(uneven, "2026-03-13")).toMatchObject({ usual: 32, next: { from: "2026-04-01", to: "2026-04-13" } });
  });

  it("keeps a period open until its end is noted, but not for ever", () => {
    const open = [period("2026-03-02")];
    expect(cycleState(open, "2026-03-04").open).toBe(open[0]);
    expect([...periodDays(open, "2026-03-04")]).toEqual(["2026-03-02", "2026-03-03", "2026-03-04"]);
    expect(cycleState(open, "2026-03-20").open).toBeNull();
    expect([...periodDays(open, "2026-03-20")]).toEqual(["2026-03-02"]);
  });

  it("refuses dates that cannot be right", () => {
    const check = (start: string, end: string | null = null, id?: string) => problemWith(THREE, start, end, "2026-03-13", id);
    expect(check("")).toBe("date");
    expect(check("2026-03-14")).toBe("future");
    expect(check("2025-12-01", "2025-11-30")).toBe("order");
    expect(check("2025-11-01", "2025-11-21")).toBe("long");
    expect(check("2026-03-05")).toBe("near");
    expect(check("2026-03-01", "2026-03-06", "2026-03-02")).toBeNull();
    expect(check("2025-12-06", "2025-12-10")).toBeNull();
  });

  it("puts training and the watch next to each week of the cycle", () => {
    const night = (day: string, sleep_s: number | null, resting_bpm: number | null) => ({ day, sleep_s, resting_bpm }) as HealthDay;
    const parts = byPart(THREE, ["2026-01-04", "2026-02-01", "2026-02-26", "2025-01-01"], [night("2026-01-04", 25_000, 50), night("2026-02-02", 27_000, null), night("2026-01-12", null, 54)]);
    expect(parts).toEqual([
      { from: 1, workouts: 2, sleep_s: 26_000, resting_bpm: 50 },
      { from: 8, workouts: 0, sleep_s: null, resting_bpm: 54 },
      { from: 15, workouts: 0, sleep_s: null, resting_bpm: null },
      { from: 22, workouts: 1, sleep_s: null, resting_bpm: null },
    ]);
  });
});
