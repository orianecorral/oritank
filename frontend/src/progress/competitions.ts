/**
 * The seams #39 (Competitions and Rulesets) wires. Until then there are no Attempts and no
 * federation, and Progress shows Competition PRs and the real Total as "—".
 */
import type { LocalDb } from "../db/local";
import type { CompetitionResult } from "./logic";

/**
 * Each Competition's Attempts as engine sets with
 * `set_type: "attempt"` and `attempt_result`. They then feed Competition PRs, e1RM, the
 * rep-max table's Competition column and the real Total. None exist before #39.
 */
export async function competitionAttempts(db: LocalDb): Promise<CompetitionResult[]> {
  void db;
  return [];
}

/**
 * Decision D3: the Exercise ids of the Athlete's federation's lifts,
 * which the Total card adds up. Null means no federation is known, and every Competition Lift
 * counts.
 */
export async function federationLifts(db: LocalDb): Promise<string[] | null> {
  void db;
  return null;
}
