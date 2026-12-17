// The shared PR and e1RM vectors, run against the TypeScript implementation.
// The same file drives backend/tests/test_training_math.py, so both sides agree.
import { describe, expect, it } from "vitest";

import vectors from "../../../shared/training-math/vectors.json";
import {
  competitionTotal,
  e1rm,
  type LoadKind,
  type LoggedSet,
  personalRecords,
  RTS_RPE_CHART,
  rtsPercent,
} from "./training-math";

const TOLERANCE = 1e-3;

interface E1rmVector {
  name: string;
  load_kind: string;
  set: LoggedSet;
  expected?: unknown;
}

interface PrVector {
  name: string;
  exercise_id: string;
  load_kind: string;
  sets: LoggedSet[];
  expected: unknown;
}

interface TotalVector {
  name: string;
  lifts: string[][];
  sets: LoggedSet[];
  expected: unknown;
}

/** Deep equality with a float tolerance. */
function expectClose(actual: unknown, expected: unknown, path = "$"): void {
  if (Array.isArray(expected)) {
    expect(Array.isArray(actual), path).toBe(true);
    const list = actual as unknown[];
    expect(list.length, path).toBe(expected.length);
    expected.forEach((e, i) => expectClose(list[i], e, `${path}[${i}]`));
  } else if (expected !== null && typeof expected === "object") {
    expect(actual !== null && typeof actual === "object", path).toBe(true);
    const obj = actual as Record<string, unknown>;
    const exp = expected as Record<string, unknown>;
    expect(Object.keys(obj).sort(), path).toEqual(Object.keys(exp).sort());
    for (const key of Object.keys(exp)) expectClose(obj[key], exp[key], `${path}.${key}`);
  } else if (typeof expected === "number") {
    expect(typeof actual, path).toBe("number");
    expect(Math.abs((actual as number) - expected), path).toBeLessThanOrEqual(TOLERANCE);
  } else {
    expect(actual, path).toEqual(expected);
  }
}

describe("RTS RPE chart", () => {
  const rows = Object.entries(vectors.rts_rpe_chart.rows);

  it("has exactly the shared rows", () => {
    const shared = new Map(rows.map(([rpe, row]) => [Number(rpe), row]));
    expect(new Map([...RTS_RPE_CHART].map(([rpe, row]) => [rpe, [...row]]))).toEqual(shared);
  });

  for (const [rpe, row] of rows) {
    row.forEach((percent, i) => {
      it(`${i + 1} reps @ ${rpe} = ${percent}%`, () => {
        expect(rtsPercent(i + 1, Number(rpe))).toBe(percent);
      });
    });
  }
});

describe("e1rm", () => {
  for (const v of vectors.e1rm as E1rmVector[]) {
    it(v.name, () => {
      expectClose(e1rm(v.load_kind as LoadKind, v.set), v.expected);
    });
  }

  for (const v of vectors.e1rm_errors as E1rmVector[]) {
    it(`rejects: ${v.name}`, () => {
      expect(() => e1rm(v.load_kind as LoadKind, v.set)).toThrow(RangeError);
    });
  }

  it("rejects an unknown load kind", () => {
    const s: LoggedSet = { id: "x", exercise_id: "ex", set_type: "working", load_kg: 1, reps: 1 };
    expect(() => e1rm("magic" as LoadKind, s)).toThrow(RangeError);
  });
});

describe("personalRecords", () => {
  for (const v of vectors.personal_records as PrVector[]) {
    it(v.name, () => {
      expectClose(personalRecords(v.exercise_id, v.load_kind as LoadKind, v.sets), v.expected);
    });
  }
});

describe("competitionTotal", () => {
  for (const v of vectors.competition_total as TotalVector[]) {
    it(v.name, () => {
      expectClose(competitionTotal(v.lifts, v.sets), v.expected);
    });
  }

  it("counts a Good Lift with no stored load as 0 kg (a muscle-up at bodyweight)", () => {
    const bare: LoggedSet = { id: "m1", exercise_id: "ex-mu", set_type: "attempt", attempt_result: "good", reps: 1 };
    expect(competitionTotal([["ex-mu"]], [bare])).toEqual({ lifts: [{ set_id: "m1", load_kg: 0 }], total_kg: 0 });
  });
});
