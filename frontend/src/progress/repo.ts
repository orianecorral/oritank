import type { LocalDb } from "../db/local";
import { referenceMaxes } from "../programs/repo";
import type { SyncRow } from "../workouts/types";
import type { CompetitionResult, ProgressData } from "./logic";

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

/**
 * Seam for #39 (Competitions): each Competition's Attempts as engine sets with
 * `set_type: "attempt"` and `attempt_result`. They then feed Competition PRs, e1RM, the
 * rep-max table's Competition column and the real Total. None exist before #39.
 */
export async function competitionAttempts(db: LocalDb): Promise<CompetitionResult[]> {
  void db;
  return [];
}

/**
 * Seam for #39 (Rulesets), decision D3: the Exercise ids of the Athlete's federation's lifts,
 * which the Total card adds up. Null means no federation is known, and every Competition Lift
 * counts.
 */
export async function federationLifts(db: LocalDb): Promise<string[] | null> {
  void db;
  return null;
}
