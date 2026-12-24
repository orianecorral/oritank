import { describe, expect, it } from "vitest";
import { readPasted } from "./paste";
import type { Period } from "./types";

const TODAY = "2026-03-13";
const read = (text: string, noted: string[] = []) =>
  readPasted(text, noted.map((start_on) => ({ id: start_on, start_on, end_on: null }) as Period), TODAY);

describe("a pasted list of periods", () => {
  it("reads plain dates, one period per line, with or without an end", () => {
    expect(read("2026-01-03 - 2026-01-07\n31/01/2026\n\n02.03.2026 – 06.03.2026").periods).toEqual([
      { start_on: "2026-03-02", end_on: "2026-03-06" },
      { start_on: "2026-01-31", end_on: null },
      { start_on: "2026-01-03", end_on: "2026-01-07" },
    ]);
  });

  it("reads My Tracker's report: the first day of each cycle, and how long the period lasted", () => {
    // Invented dates in the shape of the report.
    const report = `CYCLE & PERIOD LENGTH
Reports: Last 3 cycles, Dec 6, 2025 - Apr 9, 2026
CYCLE AVERAGE VALUE ------ 5 DAYS 29 DAYS
Mar 11 - Apr 9, 2026 ------ 5 DAYS 30 DAYS
Jan 3 - Mar 10 ------ 5 DAYS 67 DAYS
Nov 20 - Jan 2 ----- 5 DAYS 44 DAYS
Page 1
My Tracker`;
    expect(read(report)).toEqual({
      periods: [
        { start_on: "2026-03-11", end_on: null }, // its last day is still to come
        { start_on: "2026-01-03", end_on: "2026-01-07" },
        { start_on: "2025-11-20", end_on: "2025-11-24" },
      ],
      known: 0,
      unread: [],
    });
  });

  it("leaves out what is already noted, and says which lines make no sense", () => {
    const found = read("2026-01-04\n2026-03-02\n2026-03-02\n31/02/2026\n2026-05-01\nbonjour", ["2026-01-03"]);
    expect(found.periods.map((p) => p.start_on)).toEqual(["2026-03-02"]);
    expect(found.known).toBe(2);
    expect(found.unread).toEqual(["31/02/2026", "2026-05-01"]);
  });
});
