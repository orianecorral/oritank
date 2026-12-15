import type { LocalDb } from "../db/local";
import { referenceMaxes } from "../programs/repo";
import type { SyncRow } from "../workouts/types";
import { competitionAttempts } from "./competitions";
import type { ProgressData } from "./logic";

const live = <T extends SyncRow>(row: T): boolean => row.deleted_at === null;

/** One snapshot of every live row Progress reads. Read-only: Progress never writes. */
export async function loadProgress(db: LocalDb): Promise<ProgressData> {
  const [workouts, blocks, sets, weighIns, maxes, prescriptions, competitions] = await Promise.all([
    db.workouts.toArray(),
    db.workoutBlocks.toArray(),
    db.workoutSets.toArray(),
    db.weighIns.toArray(),
    referenceMaxes(db),
    db.prescriptions.toArray(),
    competitionAttempts(db),
  ]);
  return {
    workouts: workouts.filter(live),
    blocks: blocks.filter(live),
    sets: sets.filter(live),
    weighIns: weighIns.filter(live),
    maxes,
    prescriptions: new Map(prescriptions.filter(live).map((p) => [p.id, p])),
    competitions,
  };
}
