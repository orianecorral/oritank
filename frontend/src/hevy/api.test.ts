import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { server } from "../test/server";
import {
  HevyFileError,
  MAX_FILE_BYTES,
  importHevy,
  loadKindChanges,
  loadKindRows,
  previewHevy,
  readExport,
  refusalOf,
} from "./api";
import { hevyPreview, hevyResult } from "./fixtures";

// Every value below is invented.
const file = (text: string) => new Blob([text], { type: "application/json" });

describe("readExport", () => {
  it("parses the picked file", async () => {
    await expect(readExport(file('{"workouts": []}'))).resolves.toEqual({ workouts: [] });
  });

  it("refuses a file that is not JSON", async () => {
    await expect(readExport(file("not json"))).rejects.toMatchObject({ code: "not_json" });
  });

  it("refuses a file over the cap before reading it", async () => {
    const big = { size: MAX_FILE_BYTES + 1, text: () => Promise.reject(new Error("never read")) } as unknown as Blob;
    await expect(readExport(big)).rejects.toMatchObject({ code: "too_large" });
  });
});

describe("previewHevy and importHevy", () => {
  it("wrap the file in the body the server reads", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post("*/api/hevy/preview", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(hevyPreview());
      }),
      http.post("*/api/hevy/import", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(hevyResult());
      }),
    );
    expect((await previewHevy({ workouts: [1] })).new).toBe(2);
    expect((await importHevy({ workouts: [1] }, { "Test Squat": "sq" }, 77.5)).imported).toBe(2);
    expect(bodies).toEqual([
      { export: { workouts: [1] } },
      { export: { workouts: [1] }, resolutions: { "Test Squat": "sq" }, bodyweight_kg: 77.5 },
    ]);
  });
});

describe("refusalOf", () => {
  it("names the phone's and the server's refusals", () => {
    expect(refusalOf(new HevyFileError("too_large"))).toBe("too_large");
    expect(refusalOf(new ApiError(422, { code: "invalid_export", errors: [] }))).toBe("invalid_export");
    expect(refusalOf(new ApiError(409, { code: "busy" }))).toBe("busy");
    expect(refusalOf(new ApiError(422, { code: "too_many_exercises" }))).toBe("too_many_exercises");
    expect(refusalOf(new ApiError(422, { code: "something else" }))).toBe("other");
    expect(refusalOf(new ApiError(500, null))).toBe("other");
    expect(refusalOf(new Error("offline"))).toBe("other");
  });
});

describe("load kinds", () => {
  const catalog = new Map([
    ["sq", { load_kind: "external" as const }],
    ["sj", { load_kind: "bodyweight" as const }],
  ]);

  it("lists each resolved Exercise once, with Hevy's hint only when it differs", () => {
    const exercises = [
      ...hevyPreview().exercises,
      { title: "Other Pull", hevy_type: null, suggested_load_kind: null, sets: 1, workouts: 1 },
      { title: "Unresolved", hevy_type: null, suggested_load_kind: "timed" as const, sets: 1, workouts: 1 },
      { title: "Missing", hevy_type: null, suggested_load_kind: null, sets: 1, workouts: 1 },
      { title: "Ghost", hevy_type: "duration", suggested_load_kind: "timed" as const, sets: 1, workouts: 1 },
    ];
    const rows = loadKindRows(exercises, { "Test Squat": "sq", "Weighted Test Pull": "sj", "Other Pull": "sj", Missing: "gone", Ghost: "ghost" }, catalog);
    expect(rows).toEqual([
      { exerciseId: "sq", titles: ["Test Squat"], current: "external", hint: null, initial: "external" },
      {
        exerciseId: "sj",
        titles: ["Weighted Test Pull", "Other Pull"],
        current: "bodyweight",
        hint: "weighted_bodyweight",
        initial: "bodyweight",
      },
      { exerciseId: "gone", titles: ["Missing"], current: null, hint: null, initial: "external" },
      // Missing from the cached catalog: Hevy's hint is the starting point.
      { exerciseId: "ghost", titles: ["Ghost"], current: null, hint: "timed", initial: "timed" },
    ]);
  });

  it("keeps only the load kinds the Athlete changed", () => {
    const rows = loadKindRows(hevyPreview().exercises, { "Test Squat": "sq", "Weighted Test Pull": "sj" }, catalog);
    expect([...loadKindChanges(rows, { sq: "external", sj: "weighted_bodyweight" })]).toEqual([["sj", "weighted_bodyweight"]]);
    expect(loadKindChanges(rows, {}).size).toBe(0);
  });
});
