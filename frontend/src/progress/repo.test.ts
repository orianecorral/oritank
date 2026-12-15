import { describe, expect, it } from "vitest";
import { localDb } from "../db/local";
import { block, prescription, referenceMax, set, weighIn, workout } from "./fixtures";
import { competitionAttempts, federationLifts } from "./competitions";
import { loadProgress } from "./repo";

const GONE = "2026-12-01T00:00:00.000Z";

describe("Progress repo", () => {
  it("reads every live row Progress needs from the phone", async () => {
    const w = workout("w", "2026-11-01T12:00:00Z");
    const b = block("b", "w", "sq");
    const kept = set(b, { load_kg: 100 });
    await localDb.workouts.bulkPut([w, workout("dead", "2026-11-02T12:00:00Z", { deleted_at: GONE })]);
    await localDb.workoutBlocks.bulkPut([b, block("dead-b", "w", "sq", { deleted_at: GONE })]);
    await localDb.workoutSets.bulkPut([kept, set(b, { deleted_at: GONE })]);
    await localDb.weighIns.bulkPut([weighIn("wi", "2026-11-01", 70), { ...weighIn("old", "2026-10-01", 60), deleted_at: GONE }]);
    await localDb.referenceMaxes.bulkPut([referenceMax("sq", 120), { ...referenceMax("wp", 30), deleted_at: GONE }]);
    await localDb.prescriptions.bulkPut([prescription("rx", "sq"), prescription("dead-rx", "sq", { deleted_at: GONE })]);

    const data = await loadProgress(localDb);
    expect(data.workouts.map((r) => r.id)).toEqual(["w"]);
    expect(data.blocks.map((r) => r.id)).toEqual(["b"]);
    expect(data.sets.map((r) => r.id)).toEqual([kept.id]);
    expect(data.weighIns.map((r) => r.id)).toEqual(["wi"]);
    expect([...data.maxes.keys()]).toEqual(["sq"]);
    expect([...data.prescriptions.keys()]).toEqual(["rx"]);
    expect(data.competitions).toEqual([]);
  });

  it("has no Competitions or federation lifts until #39 wires them", async () => {
    expect(await competitionAttempts(localDb)).toEqual([]);
    expect(await federationLifts(localDb)).toBeNull();
  });
});
