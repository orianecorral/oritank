import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { server } from "../test/server";
import { XLSX_TYPE, tagsToAdd, uploadWorkbook } from "./importDraft";
import { draftRow, importDraft } from "./importFixtures";

describe("uploadWorkbook", () => {
  it("posts the raw file with its name and type, and returns the draft", async () => {
    const seen: { type: string | null; filename: string | null; size: number }[] = [];
    server.use(
      http.post("*/api/programs/import", async ({ request }) => {
        seen.push({
          type: request.headers.get("content-type"),
          filename: new URL(request.url).searchParams.get("filename"),
          size: (await request.arrayBuffer()).byteLength,
        });
        return HttpResponse.json(importDraft());
      }),
    );
    const draft = await uploadWorkbook(new File(["PK\u0003\u0004"], "bloc & test.xlsx", { type: XLSX_TYPE }));
    expect(draft.program.name).toBe("Bloc test");
    expect(seen).toEqual([{ type: XLSX_TYPE, filename: "bloc & test.xlsx", size: 4 }]);
  });

  it("falls back to the .xlsx type and cuts a long name", async () => {
    const seen: (string | null)[][] = [];
    server.use(
      http.post("*/api/programs/import", ({ request }) => {
        seen.push([request.headers.get("content-type"), new URL(request.url).searchParams.get("filename")]);
        return HttpResponse.json(importDraft());
      }),
    );
    await uploadWorkbook(new File(["PK"], `${"a".repeat(300)}.xlsx`));
    expect(seen[0]![0]).toBe(XLSX_TYPE);
    expect(seen[0]![1]).toHaveLength(200);
  });

  it("passes a refusal on with its code", async () => {
    server.use(http.post("*/api/programs/import", () => HttpResponse.json({ detail: { code: "not_xlsx" } }, { status: 422 })));
    const error = await uploadWorkbook(new File(["x"], "a.xlsx")).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).detail).toEqual({ code: "not_xlsx" });
  });
});

describe("tagsToAdd", () => {
  const draft = (...rows: ReturnType<typeof draftRow>[]) => ({
    weeks: [{ number: 1, phase: null, sessions: [{ label: null, weekday: null, rest: null, rows }] }],
  });

  it("adds the written tags an Exercise lacks, keeping its own, compared without case", () => {
    const out = tagsToAdd(
      draft(draftRow("Squats", { tag: "lower" }), draftRow("Squats", { tag: "Legs" }), draftRow("Squats", { tag: "LEGS" })),
      { Squats: "sq" },
      new Map([["sq", { id: "sq", tags: ["Lower", "Barbell"] }]]),
    );
    expect(out).toEqual(new Map([["sq", ["Lower", "Barbell", "Legs"]]]));
  });

  it("skips rows without a tag, unresolved names, unknown Exercises and Exercises already tagged", () => {
    const out = tagsToAdd(
      draft(
        draftRow("Squats"),
        draftRow("Inconnu", { tag: "Upper" }),
        draftRow("Absent", { tag: "Upper" }),
        draftRow("Dips", { tag: "upper" }),
      ),
      { Squats: "sq", Absent: "gone", Dips: "dip" },
      new Map([
        ["sq", { id: "sq", tags: [] }],
        ["dip", { id: "dip", tags: ["Upper"] }],
      ]),
    );
    expect(out.size).toBe(0);
  });

  it("tags the Exercise a merged-away id now names", () => {
    const out = tagsToAdd(draft(draftRow("Squats", { tag: "Legs" })), { Squats: "old" }, new Map([["old", { id: "sq", tags: [] }]]));
    expect(out).toEqual(new Map([["sq", ["Legs"]]]));
  });
});
