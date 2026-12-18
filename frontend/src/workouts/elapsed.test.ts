import { describe, expect, it } from "vitest";
import i18n from "../i18n";
import { durationText, formatClock, isRunning } from "./elapsed";
import { NOT_A_COMPETITION, type Workout } from "./types";

const START = "2026-03-01T18:00:00.000Z";
const after = (minutes: number) => new Date(Date.parse(START) + minutes * 60_000).toISOString();
const workout = (changes: Partial<Workout> = {}): Workout => ({
  id: "w",
  created_at: START,
  updated_at: START,
  deleted_at: null,
  started_at: START,
  finished_at: null,
  note: null,
  session_id: null,
  ...NOT_A_COMPETITION,
  ...changes,
});

describe("formatClock", () => {
  it.each([
    [0, "0:00"],
    [7_900, "0:07"],
    [754_000, "12:34"],
    [3_723_000, "1:02:03"],
    [-5_000, "0:00"],
  ])("%i ms reads %s", (ms, text) => expect(formatClock(ms)).toBe(text));
});

describe("isRunning", () => {
  it("is an open training Workout started less than a day ago", () => {
    const now = Date.parse(after(90));
    expect(isRunning(workout(), now)).toBe(true);
    expect(isRunning(workout({ finished_at: after(60) }), now)).toBe(false);
    expect(isRunning(workout({ ruleset: "fnsl" }), now)).toBe(false);
    expect(isRunning(workout(), Date.parse(after(24 * 60)))).toBe(false);
  });
});

describe("durationText", () => {
  it.each([
    [null, null],
    [0.5, null],
    [48, "48 min"],
    [65, "1 h 05"],
    [24 * 60, null],
  ])("%s minutes reads %s", (minutes, text) =>
    expect(durationText(workout({ finished_at: minutes === null ? null : after(minutes) }), i18n.t)).toBe(text),
  );

  it("says nothing for a Competition", () => {
    expect(durationText(workout({ finished_at: after(60), ruleset: "fnsl" }), i18n.t)).toBeNull();
  });
});
