import Dexie, { type Table } from "dexie";
import type { CatalogExercise } from "../catalog/types";
import type { SyncedStore } from "../sync/registry";
import type { AttemptPlan, Prescription, Program, ProgramSession, ProgramWeek, ReferenceMax } from "../programs/types";
import type { LiftVideo, VideoBlob, VideoFile } from "../videos/types";
import type { DayEntry } from "../calendar/types";
import type { Period } from "../cycle/types";
import type { RepImage, RepReview } from "../reps/types";
import type { HealthDay, WorkoutHeart } from "../health/types";
import type { ExerciseNote, WeighIn, Workout, WorkoutBlock, WorkoutSet } from "../workouts/types";

/**
 * The phone's local database. Everything the athlete logs is written here first.
 *
 * Migration rule: never edit an existing `version(n)` block once it has shipped. Add
 * `version(n + 1)` with the new stores (and an `.upgrade()` if rows must change), then bump
 * SCHEMA_VERSION. Rows use the same UUIDs as the server, so sync never remaps ids.
 */
export const SCHEMA_VERSION = 13;

export type MetaRow = { key: string; value: unknown };

/** A row the server has not confirmed yet (#31): `store` is a Dexie table in `sync/registry`. */
export type OutboxEntry = { key: string; store: SyncedStore; id: string; queued_at: string };

export class LocalDb extends Dexie {
  meta!: Table<MetaRow, string>;
  /** The Exercise Catalog, replaced whole whenever the server's version changes. */
  catalogExercises!: Table<CatalogExercise, string>;
  /** Logged training (#29). Tombstoned rows stay, so a delete reaches every device. */
  workouts!: Table<Workout, string>;
  workoutBlocks!: Table<WorkoutBlock, string>;
  workoutSets!: Table<WorkoutSet, string>;
  weighIns!: Table<WeighIn, string>;
  /** Cues pinned to an Exercise. `notes/repo.ts` is the only code that writes them. */
  exerciseNotes!: Table<ExerciseNote, string>;
  /** Rows waiting to be sent to the server, one entry per row (#31). */
  outbox!: Table<OutboxEntry, string>;
  /** Programs (#33). `programs/repo.ts` is the only code that writes them. */
  programs!: Table<Program, string>;
  programWeeks!: Table<ProgramWeek, string>;
  programSessions!: Table<ProgramSession, string>;
  prescriptions!: Table<Prescription, string>;
  referenceMaxes!: Table<ReferenceMax, string>;
  attemptPlans!: Table<AttemptPlan, string>;
  /** Days off and other activities. `calendar/repo.ts` is the only code that writes them. */
  dayEntries!: Table<DayEntry, string>;
  /** What the watch measured. Written by the server only; the phone reads its copy. */
  healthDays!: Table<HealthDay, string>;
  workoutHearts!: Table<WorkoutHeart, string>;
  /** The menstrual cycle, for those who note it. `cycle/repo.ts` is the only code that writes them. */
  periods!: Table<Period, string>;
  /** Lift Videos (#40): synced metadata, and the originals waiting for their upload. */
  videoFiles!: Table<VideoFile, string>;
  liftVideos!: Table<LiftVideo, string>;
  videoBlobs!: Table<VideoBlob, string>;
  /** Rep quality: the measures are synced, the images stay on this phone. */
  repReviews!: Table<RepReview, string>;
  repImages!: Table<RepImage, string>;

  constructor(name = "oritank") {
    super(name);
    this.version(1).stores({ meta: "key" });
    this.version(2).stores({ catalogExercises: "id, name, *tags" });
    this.version(3).stores({
      workouts: "id, started_at",
      workoutBlocks: "id, workout_id",
      workoutSets: "id, block_id, exercise_id",
      weighIns: "id, measured_on",
    });
    // Rows logged before sync existed never reached the server: queue them all.
    this.version(4)
      .stores({ outbox: "key, store, queued_at" })
      .upgrade(async (tx) => {
        const at = new Date().toISOString();
        for (const store of ["workouts", "workoutBlocks", "workoutSets", "weighIns"] as const) {
          const ids = (await tx.table(store).toCollection().primaryKeys()) as string[];
          await tx.table("outbox").bulkPut(ids.map((id) => ({ key: `${store}/${id}`, store, id, queued_at: at })));
        }
      });
    this.version(5)
      .stores({
        workouts: "id, started_at, session_id",
        workoutBlocks: "id, workout_id, prescription_id",
        programs: "id",
        programWeeks: "id, program_id",
        programSessions: "id, week_id",
        prescriptions: "id, session_id, exercise_id",
        referenceMaxes: "id, exercise_id",
        attemptPlans: "id, program_id",
      })
      .upgrade(async (tx) => {
        // Workouts and blocks logged before Programs follow no Session.
        await tx
          .table("workouts")
          .toCollection()
          .modify((w: Partial<Workout>) => {
            w.session_id ??= null;
          });
        await tx
          .table("workoutBlocks")
          .toCollection()
          .modify((b: Partial<WorkoutBlock>) => {
            b.prescription_id ??= null;
          });
      });
    // Supersets, EMOMs and Drop Sets (#30): blocks gain a group, sets a drop step and a missed flag.
    this.version(6)
      .stores({ workoutBlocks: "id, workout_id, prescription_id, group_id" })
      .upgrade(async (tx) => {
        await tx
          .table("workoutBlocks")
          .toCollection()
          .modify((b: Partial<WorkoutBlock>) => {
            b.group_id ??= null;
            b.emom_minutes ??= null;
          });
        await tx
          .table("workoutSets")
          .toCollection()
          .modify((s: Partial<WorkoutSet>) => {
            s.drop_step ??= 0;
            s.missed ??= false;
          });
      });
    // Lift Videos (#40): clip rows, their files and the bytes waiting to upload.
    this.version(7).stores({
      videoFiles: "id",
      liftVideos: "id, set_id, file_id",
      videoBlobs: "id, queued_at",
    });
    // Competitions (#39): Workouts gain a federation, name, date, weigh-in and Program; sets an
    // Attempt judgement. Everything logged before is training.
    this.version(8)
      .stores({ workouts: "id, started_at, session_id, program_id" })
      .upgrade(async (tx) => {
        await tx
          .table("workouts")
          .toCollection()
          .modify((w: Partial<Workout>) => {
            w.ruleset ??= null;
            w.competition_name ??= null;
            w.competition_date ??= null;
            w.weigh_in_kg ??= null;
            w.program_id ??= null;
          });
        await tx
          .table("workoutSets")
          .toCollection()
          .modify((s: Partial<WorkoutSet>) => {
            s.attempt_result ??= null;
          });
      });
    // Notes: on a block (with tags), on a set, and Cues. A row without a note is not in the
    // `note` index, so finding every note never reads the whole log.
    this.version(9)
      .stores({
        workoutBlocks: "id, workout_id, prescription_id, group_id, exercise_id, note, *tags",
        workoutSets: "id, block_id, exercise_id, note",
        exerciseNotes: "id, exercise_id",
      })
      .upgrade(async (tx) => {
        await tx
          .table("workoutBlocks")
          .toCollection()
          .modify((b: Partial<WorkoutBlock>) => {
            b.note ??= null;
            b.tags ??= [];
          });
        await tx
          .table("workoutSets")
          .toCollection()
          .modify((s: Partial<WorkoutSet>) => {
            s.note ??= null;
          });
      });
    // The calendar: days off and activities. The phone may have pulled past rows it had no
    // place for (these, or Cues before version 9), so the next pull starts from the beginning.
    // Sessions stored before keep no `planned_on` at all, so sending one never erases a day
    // set on another device; `loadProgram` reads it as null.
    this.version(10)
      .stores({ dayEntries: "id, day" })
      .upgrade((tx) => tx.table("meta").delete("syncCursor"));
    // The watch's data. Another device may have received some already: pull from the start again.
    this.version(11)
      .stores({ healthDays: "id, day", workoutHearts: "id, workout_id" })
      .upgrade((tx) => tx.table("meta").delete("syncCursor"));
    // Periods: the same again.
    this.version(12)
      .stores({ periods: "id" })
      .upgrade((tx) => tx.table("meta").delete("syncCursor"));
    // Rep quality: the same again, and its images.
    this.version(13)
      .stores({ repReviews: "id, set_id", repImages: "id, review_id" })
      .upgrade((tx) => tx.table("meta").delete("syncCursor"));
  }
}

export const localDb = new LocalDb();
