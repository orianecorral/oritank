import { describe, expect, it } from "vitest";
import { plannedRest } from "../gym/rest";
import type { WorkoutSet } from "./types";
import { offerWarmups } from "./warmup";

// Every load below is invented.
const rows = (o: ReturnType<typeof offerWarmups>) => o.rows.map((r) => `${r.load_kg}x${r.reps}`);
const done = (set_type: WorkoutSet["set_type"], load_kg: number | null, reps: number) => ({ set_type, load_kg, reps }) as WorkoutSet;

describe("the warm-ups offered", () => {
  it("climb from the empty bar, on the step, below the working load", () => {
    const squat = { kind: "external", step: 2.5, bar: 20, last: [] } as const;
    expect(rows(offerWarmups({ ...squat, load: 140 }))).toEqual(["20x8", "70x5", "97.5x3", "117.5x1"]);
    expect(rows(offerWarmups({ ...squat, load: 40 }))).toEqual(["20x8", "27.5x3", "32.5x1"]);
    expect(rows(offerWarmups({ ...squat, load: 20 }))).toEqual(["nullx5"]);
    expect(rows(offerWarmups({ ...squat, bar: null, load: 12 }))).toEqual(["5x5", "7.5x3", "10x1"]);
  });

  it("start with bodyweight alone on the belt, and with a blank row when nothing is known", () => {
    expect(rows(offerWarmups({ kind: "weighted_bodyweight", step: 1.25, bar: null, last: [], load: 20 }))).toEqual(["0x5", "10x3", "15x1"]);
    expect(rows(offerWarmups({ kind: "external", step: 2.5, bar: 20, last: [], load: null }))).toEqual(["nullx5"]);
    expect(rows(offerWarmups({ kind: "assisted", step: 5, bar: null, last: [], load: 30 }))).toEqual(["nullx5"]);
  });

  it("are last time's when there were some, without those as heavy as today", () => {
    const last = [done("warmup", 20, 8), done("warmup", 60, 4), done("warmup", 100, 1), done("working", 110, 5)];
    expect(offerWarmups({ kind: "external", step: 2.5, bar: 20, load: 90, last })).toEqual({ rows: [{ load_kg: 20, reps: 8 }, { load_kg: 60, reps: 4 }], from: "last" });
  });
});

describe("the rest a note asks for", () => {
  it.each([
    ["Lent en bas · Repos: 2 min 30", 150],
    ["Repos: 2 min · RPE ressenti: @7", 120],
    ["Repos : 90 s", 90],
    ["repos 2'30", 150],
    ["Rest: 1min30", 90],
    ["Repos: 2-3 min", 120],
    ["Récup: 45 sec", 45],
    ["Repos: 1,5 min", 90],
    ["Repos: 2:30", 150],
    ["Repos: 00:02:30", 150],
    ["Repos: 02:30:00", 150],
    ["Pause 2s en bas", null],
    ["Repos complet", null],
    ["Reste gainé 30 s", null],
    ["Repos: 40 min", null],
    [null, null],
  ])("%s", (note, seconds) => expect(plannedRest(note)).toBe(seconds));
});
