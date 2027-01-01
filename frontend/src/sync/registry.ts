/**
 * The synced tables, parents first. The outbox sends them in this order, so a Workout reaches
 * the server before its blocks and a block before its sets, and the pull applies them in it.
 *
 * A new synced table joins with one entry here, a Dexie store of
 * the same name, and the server side's `SYNCED` entry in `backend/src/oritank/api/sync.py`.
 */
export const SYNCED = [
  // Programs (#33) come first: a Workout may follow a Session, a block a Prescription.
  { store: "programs", server: "programs", path: "/programs" },
  { store: "programWeeks", server: "program_weeks", path: "/program-weeks" },
  { store: "programSessions", server: "program_sessions", path: "/program-sessions" },
  { store: "prescriptions", server: "prescriptions", path: "/prescriptions" },
  { store: "referenceMaxes", server: "reference_maxes", path: "/reference-maxes" },
  { store: "attemptPlans", server: "attempt_plans", path: "/attempt-plans" },
  { store: "dayEntries", server: "day_entries", path: "/day-entries" },
  { store: "workouts", server: "workouts", path: "/workouts" },
  { store: "workoutBlocks", server: "workout_blocks", path: "/workout-blocks" },
  { store: "workoutSets", server: "workout_sets", path: "/workout-sets" },
  { store: "exerciseNotes", server: "exercise_notes", path: "/exercise-notes" },
  { store: "weighIns", server: "weigh_ins", path: "/weigh-ins" },
  // Lift Videos (#40): a clip after its file and its set. The bytes go through the upload queue.
  { store: "videoFiles", server: "video_files", path: "/video-files" },
  { store: "liftVideos", server: "lift_videos", path: "/lift-videos" },
  // The watch's data: only the server writes it, so it is pulled and never sent.
  { store: "healthDays", server: "health_days", path: "/health-days" },
  { store: "workoutHearts", server: "workout_hearts", path: "/workout-hearts" },
  { store: "periods", server: "periods", path: "/periods" },
  // What the phone measured on a set's video, after its set.
  { store: "repReviews", server: "rep_reviews", path: "/rep-reviews" },
] as const;

export type SyncedTable = (typeof SYNCED)[number];
export type SyncedStore = SyncedTable["store"];
