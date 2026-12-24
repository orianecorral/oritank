import type { LoadKind } from "../catalog/types";
import type { LocalDb } from "../db/local";
import { REST_KEY, REST_LENGTHS_KEY, type Rest, type RestLengths } from "../gym/rest";
import { putDeviceValue } from "../gym/useDeviceValue";
import * as repo from "../workouts/repo";
import type { BannerEvent } from "./shell";

/** The last tap written down (Dexie `meta`): one that comes twice counts once. */
export const APPLIED_KEY = "banner:applied";

export const lastApplied = async (db: LocalDb): Promise<number> => ((await db.meta.get(APPLIED_KEY))?.value as number | undefined) ?? 0;

/** Write down what was tapped on the banner, at the time it was tapped. Returns the last `n` written. */
export async function applyEvents(db: LocalDb, events: readonly BannerEvent[], kindOf: (exerciseId: string) => LoadKind): Promise<number> {
  let applied = await lastApplied(db);
  for (const event of events) {
    if (event.n <= applied) continue;
    if (event.kind === "done" && event.id !== undefined) await finish(db, event.id, event, kindOf);
    if (event.rest !== undefined) await putDeviceValue(REST_KEY, event.rest as Rest | null);
    const rest = event.rest as Rest | null | undefined;
    if (event.kind === "resize" && rest?.key !== undefined && rest.seconds !== null) {
      const lengths = ((await db.meta.get(REST_LENGTHS_KEY))?.value as RestLengths | undefined) ?? {};
      await putDeviceValue(REST_LENGTHS_KEY, { ...lengths, [rest.key]: rest.seconds });
    }
    applied = event.n;
    await db.meta.put({ key: APPLIED_KEY, value: applied });
  }
  return applied;
}

async function finish(db: LocalDb, id: string, event: BannerEvent, kindOf: (exerciseId: string) => LoadKind): Promise<void> {
  const set = await db.workoutSets.get(id);
  if (!repo.live(set) || set.done_at !== null) return; // removed or ticked here meanwhile
  // Never older than the row's last edit, or the server would keep that one.
  const at = new Date(Math.max(event.at, Date.parse(set.updated_at) + 1));
  const blank: repo.SetPatch = {};
  if (set.load_kg === null && event.fill?.load_kg != null) blank.load_kg = event.fill.load_kg;
  if (set.reps === null && event.fill?.reps != null) blank.reps = event.fill.reps;
  if (set.duration_s === null && event.fill?.duration_s != null) blank.duration_s = event.fill.duration_s;
  if (Object.keys(blank).length > 0) await repo.updateSet(db, id, blank, at);
  await repo.tickSet(db, id, kindOf(set.exercise_id), at);
}
