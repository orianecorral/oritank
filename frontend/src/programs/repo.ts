/**
 * The phone side of Programs (#33). This is the **only** module that writes Program rows to
 * Dexie. Every write queues its rows in the sync outbox (#31) in the same transaction, bumps
 * `updated_at` (the latest edit wins per row); deletes are tombstones that cascade down, and
 * reordering rewrites `position`s.
 *
 * Functions take the database (tests pass a fresh one) and `now` (tests pass a clock).
 * Nothing here changes a load on its own: targets are worked out for display, and only
 * `startSession` copies them into a Workout, as the Athlete's starting values.
 */
import type { Table } from "dexie";
import type { CatalogExercise } from "../catalog/types";
import type { LocalDb } from "../db/local";
import { enqueue } from "../sync/outbox";
import type { SyncedStore } from "../sync/registry";
import { emomSetCount, latestWeighIn, loadWorkout, logTables, newSets, startOn, weighInFor } from "../workouts/repo";
import type { SyncRow, Workout, WorkoutBlock, WorkoutSet } from "../workouts/types";
import { NOT_A_COMPETITION } from "../workouts/types";
import type { ImportDraft } from "./importDraft";
import { type BaseSession, type BaseWeek, type Line, type Revision, type SessionContent, fileWeeks } from "./revision";
import { type SessionLog, prefillReps, targetLoad, validRanges } from "./logic";
import type { AttemptPlan, Prescription, Program, ProgramSession, ProgramWeek, ReferenceMax } from "./types";

const live = <T extends SyncRow>(row: T | undefined): row is T => row !== undefined && row.deleted_at === null;

function stamp(now: Date): SyncRow {
  const at = now.toISOString();
  return { id: crypto.randomUUID(), created_at: at, updated_at: at, deleted_at: null };
}

const byPosition = <T extends SyncRow & { position: number }>(a: T, b: T) =>
  a.position - b.position || a.created_at.localeCompare(b.created_at);

// --- reads -------------------------------------------------------------------------------------

export type LoadedSession = { session: ProgramSession; prescriptions: Prescription[] };
export type LoadedWeek = { week: ProgramWeek; sessions: LoadedSession[] };
/** A Session with the Week it belongs to. */
export type PlacedSession = LoadedSession & { week: ProgramWeek };
export type LoadedProgram = { program: Program; weeks: LoadedWeek[]; attemptPlans: AttemptPlan[] };

/** Live Programs, the active one first, then newest first. */
export async function listPrograms(db: LocalDb): Promise<Program[]> {
  const rows = (await db.programs.toArray()).filter(live);
  return rows.sort((a, b) => Number(b.active) - Number(a.active) || b.created_at.localeCompare(a.created_at));
}

export async function activeProgram(db: LocalDb): Promise<Program | null> {
  return (await listPrograms(db)).find((p) => p.active) ?? null;
}

/** A live Program with its Weeks, Sessions and Prescriptions in order, or null. */
export async function loadProgram(db: LocalDb, programId: string): Promise<LoadedProgram | null> {
  const program = await db.programs.get(programId);
  if (!live(program)) return null;
  const weeks = (await db.programWeeks.where("program_id").equals(programId).toArray()).filter(live).sort(byPosition);
  const loadedWeeks = await Promise.all(
    weeks.map(async (week) => {
      const sessions = (await liveSessions(db, week.id)).map((s) => ({ ...s, planned_on: s.planned_on ?? null }));
      return {
        week,
        sessions: await Promise.all(
          sessions.map(async (session) => ({ session, prescriptions: await livePrescriptions(db, session.id) })),
        ),
      };
    }),
  );
  const attemptPlans = (await db.attemptPlans.where("program_id").equals(programId).toArray()).filter(live).sort(byPosition);
  return { program, weeks: loadedWeeks, attemptPlans };
}

async function livePrescriptions(db: LocalDb, sessionId: string): Promise<Prescription[]> {
  return (await db.prescriptions.where("session_id").equals(sessionId).toArray()).filter(live).sort(byPosition);
}

/** Every Session of a loaded Program, Week by Week, in order. */
export function flatSessions(program: LoadedProgram): PlacedSession[] {
  return program.weeks.flatMap((w) => w.sessions.map((s) => ({ ...s, week: w.week })));
}

/**
 * The Workout that follows each Session: the latest live one when a Session was logged
 * twice. Keyed by Session id.
 */
export async function sessionLogs(db: LocalDb, sessionIds: readonly string[]): Promise<Map<string, SessionLog>> {
  const logs = new Map<string, SessionLog>();
  if (sessionIds.length === 0) return logs;
  const workouts = (await db.workouts.where("session_id").anyOf([...sessionIds]).toArray())
    .filter(live)
    .sort((a, b) => a.started_at.localeCompare(b.started_at));
  for (const w of workouts) {
    // Live and found by its session_id, so it loads.
    logs.set(w.session_id as string, (await loadWorkout(db, w.id)) as SessionLog);
  }
  return logs;
}

/** The live Reference Maxes, by Exercise id. */
export async function referenceMaxes(db: LocalDb): Promise<Map<string, ReferenceMax>> {
  const rows = (await db.referenceMaxes.toArray()).filter(live);
  rows.sort((a, b) => a.updated_at.localeCompare(b.updated_at));
  return new Map(rows.map((r) => [r.exercise_id, r]));
}

/** Every live logged set of these Exercises (merged ids included), oldest first. */
export async function setsOf(db: LocalDb, exerciseIds: readonly string[]): Promise<WorkoutSet[]> {
  const sets = (await db.workoutSets.where("exercise_id").anyOf([...exerciseIds]).toArray()).filter(live);
  return sets.sort((a, b) => (a.done_at ?? a.created_at).localeCompare(b.done_at ?? b.created_at));
}

// --- Programs ----------------------------------------------------------------------------------

/** A new Program built from scratch: one Week holding one empty Session. */
export async function createProgram(db: LocalDb, name: string, now: Date): Promise<Program> {
  return db.transaction("rw", programTables(db), async () => {
    const program: Program = {
      ...stamp(now),
      name,
      active: false,
      note: null,
      competition_name: null,
      competition_date: null,
    };
    await add(db.programs, [program], now);
    const week = await insertWeek(db, program.id, 0, now);
    await insertSession(db, week.id, 0, now);
    return program;
  });
}

export type ProgramPatch = Partial<Pick<Program, "name" | "note" | "competition_name" | "competition_date">>;

export async function updateProgram(db: LocalDb, programId: string, changes: ProgramPatch, now: Date): Promise<Program> {
  return db.transaction("rw", programTables(db), () => patch(db.programs, programId, changes, now));
}

/** Make one Program the active one; every other live Program stops being active. */
export async function activateProgram(db: LocalDb, programId: string, now: Date): Promise<void> {
  await db.transaction("rw", programTables(db), async () => {
    for (const p of (await db.programs.toArray()).filter(live)) {
      if (p.id !== programId && p.active) await patch(db.programs, p.id, { active: false }, now);
    }
    await patch(db.programs, programId, { active: true }, now);
  });
}

export async function deleteProgram(db: LocalDb, programId: string, now: Date): Promise<void> {
  await db.transaction("rw", programTables(db), async () => {
    const program = await db.programs.get(programId);
    if (!live(program)) return;
    for (const week of (await db.programWeeks.where("program_id").equals(programId).toArray()).filter(live)) {
      await tombstoneWeek(db, week, now);
    }
    await tombstone(db.attemptPlans, (await db.attemptPlans.where("program_id").equals(programId).toArray()).filter(live), now);
    await tombstone(db.programs, [program], now);
  });
}

// --- Weeks -------------------------------------------------------------------------------------

async function insertWeek(db: LocalDb, programId: string, position: number, now: Date): Promise<ProgramWeek> {
  const week: ProgramWeek = { ...stamp(now), program_id: programId, position, phase: null };
  await add(db.programWeeks, [week], now);
  return week;
}

async function liveWeeks(db: LocalDb, programId: string): Promise<ProgramWeek[]> {
  return (await db.programWeeks.where("program_id").equals(programId).toArray()).filter(live).sort(byPosition);
}

/** Add an empty Week at the end, with one empty Session. */
export async function addWeek(db: LocalDb, programId: string, now: Date): Promise<ProgramWeek> {
  return db.transaction("rw", programTables(db), async () => {
    const weeks = await liveWeeks(db, programId);
    const week = await insertWeek(db, programId, (weeks.at(-1)?.position ?? -1) + 1, now);
    await insertSession(db, week.id, 0, now);
    return week;
  });
}

/** Copy a Week (phase, Sessions and Prescriptions) right after it; later Weeks move down. */
export async function duplicateWeek(db: LocalDb, weekId: string, now: Date): Promise<ProgramWeek> {
  return db.transaction("rw", programTables(db), async () => {
    const source = await mustGet(db.programWeeks, weekId);
    const weeks = await liveWeeks(db, source.program_id);
    await renumber(db.programWeeks, weeks, now, (w) => (w.position > source.position ? w.position + 1 : w.position));
    const copy: ProgramWeek = { ...source, ...stamp(now), position: source.position + 1 };
    await add(db.programWeeks, [copy], now);
    for (const session of await liveSessions(db, weekId)) {
      const sessionCopy: ProgramSession = { ...session, ...stamp(now), week_id: copy.id, planned_on: null };
      await add(db.programSessions, [sessionCopy], now);
      const rxs = await livePrescriptions(db, session.id);
      await add(db.prescriptions, rxs.map((rx) => ({ ...rx, ...stamp(now), session_id: sessionCopy.id })), now);
    }
    return copy;
  });
}

export async function setPhase(db: LocalDb, weekId: string, phase: string | null, now: Date): Promise<ProgramWeek> {
  return db.transaction("rw", programTables(db), () => patch(db.programWeeks, weekId, { phase }, now));
}

/** Delete a Week with its Sessions and Prescriptions; later Weeks move up. */
export async function deleteWeek(db: LocalDb, weekId: string, now: Date): Promise<void> {
  await db.transaction("rw", programTables(db), async () => {
    const week = await db.programWeeks.get(weekId);
    if (!live(week)) return;
    await tombstoneWeek(db, week, now);
    const rest = await liveWeeks(db, week.program_id);
    await renumber(db.programWeeks, rest, now, (_w, i) => i);
  });
}

async function tombstoneWeek(db: LocalDb, week: ProgramWeek, now: Date): Promise<void> {
  for (const session of await liveSessions(db, week.id)) {
    await tombstone(db.prescriptions, await livePrescriptions(db, session.id), now);
    await tombstone(db.programSessions, [session], now);
  }
  await tombstone(db.programWeeks, [week], now);
}

// --- Sessions ----------------------------------------------------------------------------------

async function insertSession(db: LocalDb, weekId: string, position: number, now: Date): Promise<ProgramSession> {
  const session: ProgramSession = { ...stamp(now), week_id: weekId, position, weekday: null, name: null, planned_on: null };
  await add(db.programSessions, [session], now);
  return session;
}

async function liveSessions(db: LocalDb, weekId: string): Promise<ProgramSession[]> {
  return (await db.programSessions.where("week_id").equals(weekId).toArray()).filter(live).sort(byPosition);
}

export async function addSession(db: LocalDb, weekId: string, now: Date): Promise<ProgramSession> {
  return db.transaction("rw", programTables(db), async () => {
    await mustGet(db.programWeeks, weekId);
    const sessions = await liveSessions(db, weekId);
    return insertSession(db, weekId, (sessions.at(-1)?.position ?? -1) + 1, now);
  });
}

export type SessionPatch = Partial<Pick<ProgramSession, "name" | "weekday">>;

export async function updateSession(db: LocalDb, sessionId: string, changes: SessionPatch, now: Date): Promise<ProgramSession> {
  return db.transaction("rw", programTables(db), () => patch(db.programSessions, sessionId, changes, now));
}

/**
 * Set the planned day of several Sessions at once (null takes them off the calendar). Returns
 * the days they had, which given back undo it. A Session deleted meanwhile is left out.
 */
export async function setPlannedDays(
  db: LocalDb,
  days: ReadonlyMap<string, string | null>,
  now: Date,
): Promise<Map<string, string | null>> {
  return db.transaction("rw", programTables(db), async () => {
    const before = new Map<string, string | null>();
    for (const [id, day] of days) {
      const session = await db.programSessions.get(id);
      if (!live(session) || (session.planned_on ?? null) === day) continue;
      before.set(id, session.planned_on ?? null);
      await patch(db.programSessions, id, { planned_on: day }, now);
    }
    return before;
  });
}

/** Move a Session one place up (−1) or down (+1) within its Week. */
export async function moveSession(db: LocalDb, sessionId: string, by: -1 | 1, now: Date): Promise<void> {
  await db.transaction("rw", programTables(db), async () => {
    const session = await mustGet(db.programSessions, sessionId);
    await move(db.programSessions, await liveSessions(db, session.week_id), sessionId, by, now);
  });
}

export async function deleteSession(db: LocalDb, sessionId: string, now: Date): Promise<void> {
  await db.transaction("rw", programTables(db), async () => {
    const session = await db.programSessions.get(sessionId);
    if (!live(session)) return;
    await tombstone(db.prescriptions, await livePrescriptions(db, sessionId), now);
    await tombstone(db.programSessions, [session], now);
    await renumber(db.programSessions, await liveSessions(db, session.week_id), now, (_s, i) => i);
  });
}

// --- Prescriptions -----------------------------------------------------------------------------

/** Add an Exercise at the end of a Session: 3 sets of 5, no intensity yet. */
export async function addPrescription(
  db: LocalDb,
  sessionId: string,
  exercise: Pick<CatalogExercise, "id" | "unilateral">,
  now: Date,
): Promise<Prescription> {
  return db.transaction("rw", programTables(db), async () => {
    await mustGet(db.programSessions, sessionId);
    const rxs = await livePrescriptions(db, sessionId);
    const rx: Prescription = {
      ...stamp(now),
      session_id: sessionId,
      position: (rxs.at(-1)?.position ?? -1) + 1,
      exercise_id: exercise.id,
      sets: 3,
      reps_min: 5,
      reps_max: null,
      amrap: false,
      per_side: exercise.unilateral,
      percent_min: null,
      percent_max: null,
      rpe_min: null,
      rpe_max: null,
      load_kg: null,
      emom_minutes: null,
      superset_group: null,
      note: null,
    };
    await add(db.prescriptions, [rx], now);
    return rx;
  });
}

export type PrescriptionPatch = Partial<Omit<Prescription, keyof SyncRow | "session_id" | "position">>;

/**
 * Edit a Prescription, checked against the row as stored: moving the bottom of the RPE range
 * above its top clears the top, and a change that would break a range (a top without a
 * bottom, or below it) is dropped, so every stored row is one the server accepts.
 */
export async function updatePrescription(
  db: LocalDb,
  prescriptionId: string,
  changes: PrescriptionPatch,
  now: Date,
): Promise<Prescription> {
  return db.transaction("rw", programTables(db), async () => {
    const current = await mustGet(db.prescriptions, prescriptionId);
    const next = { ...changes };
    if ("rpe_min" in next && next.rpe_max === undefined) {
      const top = current.rpe_max;
      if (next.rpe_min === null || (top !== null && next.rpe_min !== undefined && top < next.rpe_min)) next.rpe_max = null;
    }
    if (!validRanges({ ...current, ...next })) return current;
    return patch(db.prescriptions, prescriptionId, next, now);
  });
}

export async function movePrescription(db: LocalDb, prescriptionId: string, by: -1 | 1, now: Date): Promise<void> {
  await db.transaction("rw", programTables(db), async () => {
    const rx = await mustGet(db.prescriptions, prescriptionId);
    await move(db.prescriptions, await livePrescriptions(db, rx.session_id), prescriptionId, by, now);
  });
}

export async function deletePrescription(db: LocalDb, prescriptionId: string, now: Date): Promise<void> {
  await db.transaction("rw", programTables(db), async () => {
    const rx = await db.prescriptions.get(prescriptionId);
    if (!live(rx)) return;
    await tombstone(db.prescriptions, [rx], now);
    await renumber(db.prescriptions, await livePrescriptions(db, rx.session_id), now, (_r, i) => i);
  });
}

// --- Reference Maxes and Attempt Plans ---------------------------------------------------------

/**
 * Set (or, with null, clear) the Reference Max of an Exercise. One live row per Exercise:
 * the existing row is edited in place. Only the Athlete calls this.
 */
export async function setReferenceMax(db: LocalDb, exerciseId: string, maxKg: number | null, now: Date): Promise<void> {
  await db.transaction("rw", programTables(db), async () => {
    const rows = (await db.referenceMaxes.where("exercise_id").equals(exerciseId).toArray()).filter(live);
    const [current, ...extra] = rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    await tombstone(db.referenceMaxes, extra, now);
    if (maxKg === null) {
      if (current) await tombstone(db.referenceMaxes, [current], now);
    } else if (current) {
      await patch(db.referenceMaxes, current.id, { max_kg: maxKg }, now);
    } else {
      await add(db.referenceMaxes, [{ ...stamp(now), exercise_id: exerciseId, max_kg: maxKg }], now);
    }
  });
}

export async function addAttemptPlan(db: LocalDb, programId: string, exerciseId: string, now: Date): Promise<AttemptPlan> {
  return db.transaction("rw", programTables(db), async () => {
    await mustGet(db.programs, programId);
    const rows = (await db.attemptPlans.where("program_id").equals(programId).toArray()).filter(live);
    const row: AttemptPlan = {
      ...stamp(now),
      program_id: programId,
      exercise_id: exerciseId,
      position: Math.max(-1, ...rows.map((r) => r.position)) + 1,
      opener_kg: null,
      second_kg: null,
      third_kg: null,
      rules: null,
    };
    await add(db.attemptPlans, [row], now);
    return row;
  });
}

export type AttemptPatch = Partial<Pick<AttemptPlan, "opener_kg" | "second_kg" | "third_kg" | "rules">>;

export async function updateAttemptPlan(db: LocalDb, attemptId: string, changes: AttemptPatch, now: Date): Promise<AttemptPlan> {
  return db.transaction("rw", programTables(db), () => patch(db.attemptPlans, attemptId, changes, now));
}

export async function deleteAttemptPlan(db: LocalDb, attemptId: string, now: Date): Promise<void> {
  await db.transaction("rw", programTables(db), async () => {
    const row = await db.attemptPlans.get(attemptId);
    if (live(row)) await tombstone(db.attemptPlans, [row], now);
  });
}

// --- Program Import (#34) ----------------------------------------------------------------------

const cut = (text: string | null, max: number) => (text ? text.slice(0, max) : null);

/**
 * Create the Program an import draft describes, once the Athlete has reviewed it: a new,
 * inactive Program (decision I3) with its Weeks (position = written number − 1), Sessions,
 * Prescriptions and Attempt Plans, all in one transaction and all queued for sync like any
 * edit. `resolutions` maps every written Exercise name to its Exercise id (`MatchReview`);
 * a name left out writes nothing at all.
 */
export async function importProgram(
  db: LocalDb,
  draft: ImportDraft,
  resolutions: Readonly<Record<string, string>>,
  now: Date,
): Promise<Program> {
  const exerciseId = (name: string) => {
    const id = resolutions[name];
    if (!id) throw new Error(`No Exercise for "${name}"`);
    return id;
  };
  return db.transaction("rw", programTables(db), async () => {
    const program: Program = {
      ...stamp(now),
      name: draft.program.name.slice(0, 120),
      active: false,
      note: cut(draft.program.note, 2000),
      competition_name: cut(draft.program.competition_name, 120),
      competition_date: draft.program.competition_date,
    };
    const weeks: ProgramWeek[] = [];
    const sessions: ProgramSession[] = [];
    const prescriptions: Prescription[] = [];
    for (const fileWeek of fileWeeks(draft, exerciseId)) {
      const week: ProgramWeek = { ...stamp(now), program_id: program.id, position: fileWeek.number - 1, phase: fileWeek.phase };
      weeks.push(week);
      for (const [position, { name, weekday, lines }] of fileWeek.sessions.entries()) {
        const session: ProgramSession = { ...stamp(now), week_id: week.id, position, weekday, name, planned_on: null };
        sessions.push(session);
        prescriptions.push(...rowsOf(session.id, lines, now));
      }
    }
    const attemptPlans: AttemptPlan[] = draft.attempts.map((a, position) => ({
      ...stamp(now),
      program_id: program.id,
      exercise_id: exerciseId(a.exercise),
      position,
      opener_kg: a.opener_kg,
      second_kg: a.second_kg,
      third_kg: a.third_kg,
      rules: cut(a.rules, 2000),
    }));
    await add(db.programs, [program], now);
    await add(db.programWeeks, weeks, now);
    await add(db.programSessions, sessions, now);
    await add(db.prescriptions, prescriptions, now);
    await add(db.attemptPlans, attemptPlans, now);
    return program;
  });
}

const rowsOf = (sessionId: string, lines: readonly Line[], now: Date): Prescription[] =>
  lines.map((line, position) => ({ ...line, ...stamp(now), session_id: sessionId, position }));

/**
 * Bring the accepted changes of a new version of the file into the Program, all or nothing.
 * A Session keeps its row, so its planned day; one with a Workout by now is left alone.
 * Returns the file as seen, for the next comparison: a change turned down is not offered again.
 */
export async function applyRevision(
  db: LocalDb,
  programId: string,
  base: readonly BaseWeek[],
  revision: Revision,
  accepted: ReadonlySet<string>,
  now: Date,
): Promise<BaseWeek[]> {
  return db.transaction("rw", programTables(db), async () => {
    await mustGet(db.programs, programId);
    const changes = new Map(revision.changes.filter((c) => accepted.has(c.key)).map((c) => [c.key, c]));
    const isLogged = async (id: string) => (await db.workouts.where("session_id").equals(id).toArray()).some(live);
    const seen: BaseWeek[] = [];
    for (const fileWeek of revision.next) {
      const weeks = await liveWeeks(db, programId);
      let week = weeks.find((w) => w.id === fileWeek.id) ?? weeks.find((w) => w.position === fileWeek.number - 1) ?? null;
      const sessions: BaseSession[] = [];
      for (const [place, content] of fileWeek.sessions.entries()) {
        const change = changes.get(`${fileWeek.number}:${place}`);
        let id = content.id;
        if (change?.kind === "changed" && id !== null && live(await db.programSessions.get(id)) && !(await isLogged(id))) {
          await patch(db.programSessions, id, { name: content.name, weekday: content.weekday }, now);
          await tombstone(db.prescriptions, await livePrescriptions(db, id), now);
          await add(db.prescriptions, rowsOf(id, content.lines, now), now);
        } else if (change?.kind === "added") {
          week ??= await insertWeek(db, programId, fileWeek.number - 1, now);
          id = await insertFileSession(db, week.id, content, sessions, now);
        }
        sessions.push({ ...content, id });
      }
      const phaseBefore = base.find((w) => w.number === fileWeek.number)?.phase ?? null;
      if (week && fileWeek.phase !== phaseBefore && week.phase === phaseBefore) {
        await patch(db.programWeeks, week.id, { phase: fileWeek.phase }, now);
      }
      seen.push({ ...fileWeek, id: week?.id ?? null, sessions });
    }
    for (const change of changes.values()) {
      const session = change.kind === "removed" ? await db.programSessions.get(change.sessionId as string) : undefined;
      if (!live(session) || (await isLogged(session.id))) continue;
      await tombstone(db.prescriptions, await livePrescriptions(db, session.id), now);
      await tombstone(db.programSessions, [session], now);
      const rest = await liveSessions(db, session.week_id);
      const week = await db.programWeeks.get(session.week_id);
      if (rest.length === 0 && live(week) && !revision.next.some((w) => w.number === change.week)) await tombstone(db.programWeeks, [week], now);
      else await renumber(db.programSessions, rest, now, (_s, i) => i);
    }
    return seen;
  });
}

/** Insert a Session right after the one it follows in the file. */
async function insertFileSession(
  db: LocalDb,
  weekId: string,
  content: SessionContent,
  earlier: readonly BaseSession[],
  now: Date,
): Promise<string> {
  const rows = await liveSessions(db, weekId);
  const at = Math.max(-1, ...earlier.map((s) => rows.findIndex((r) => r.id === s.id))) + 1;
  await renumber(db.programSessions, rows, now, (_s, i) => (i < at ? i : i + 1));
  const { name, weekday, lines } = content;
  const session: ProgramSession = { ...stamp(now), week_id: weekId, position: at, weekday, name, planned_on: null };
  await add(db.programSessions, [session], now);
  await add(db.prescriptions, rowsOf(session.id, lines, now), now);
  return session.id;
}

// --- running a Session -------------------------------------------------------------------------

/**
 * Start a Workout that follows a Session: one block per Prescription (linked to it), its sets
 * pre-filled with the targets: the target load (the bottom of a % range) and the bottom of
 * the rep range. The Athlete edits them like any set; nothing is adjusted afterwards.
 * `exercises` gives each Exercise's load kind and step (the effective catalog).
 */
export async function startSession(
  db: LocalDb,
  sessionId: string,
  exercises: ReadonlyMap<string, Pick<CatalogExercise, "load_kind" | "load_step">>,
  now: Date,
  /** The day it was done, when it was not logged at the time. */
  day?: string,
): Promise<Workout> {
  return db.transaction(
    "rw",
    programTables(db),
    async () => {
      await mustGet(db.programSessions, sessionId);
      const rxs = await livePrescriptions(db, sessionId);
      const maxes = await referenceMaxes(db);
      const bodyweight = (await (day === undefined ? latestWeighIn(db) : weighInFor(db, day)))?.bodyweight_kg ?? null;
      const workout: Workout = {
        ...stamp(now),
        started_at: startOn(day, now),
        finished_at: null,
        note: null,
        session_id: sessionId,
        ...NOT_A_COMPETITION,
      };
      await add(db.workouts, [workout], now);
      const groups = sessionGroups(rxs);
      for (const [position, rx] of rxs.entries()) {
        const exercise = exercises.get(rx.exercise_id);
        const kind = exercise?.load_kind ?? "external";
        const target = targetLoad(rx, kind, maxes.get(rx.exercise_id)?.max_kg ?? null, bodyweight, exercise?.load_step ?? 2.5);
        const group = groups.get(rx.id);
        const block: WorkoutBlock = {
          ...stamp(now),
          workout_id: workout.id,
          position,
          kind: group?.kind ?? "exercise",
          exercise_id: rx.exercise_id,
          per_side: rx.per_side,
          prescription_id: rx.id,
          group_id: group?.id ?? null,
          emom_minutes: group?.minutes ?? null,
          note: null,
          tags: [],
        };
        await add(db.workoutBlocks, [block], now);
        const count = group?.kind === "emom" ? emomSetCount(group.minutes ?? 0, group.size, group.index) : rx.sets;
        const rows: WorkoutSet[] = [];
        for (let i = 0; i < count; i++) {
          rows.push(
            ...newSets(block, i, now, {}).map((s) => ({
              ...s,
              set_type: rx.amrap && group?.kind !== "emom" && i === count - 1 ? ("amrap" as const) : s.set_type,
              load_kg: target?.min ?? null,
              reps: prefillReps(rx),
            })),
          );
        }
        await add(db.workoutSets, rows, now);
      }
      return workout;
    },
  );
}

// --- helpers -----------------------------------------------------------------------------------

type SessionGroup = { id: string; kind: "superset" | "emom"; minutes: number | null; size: number; index: number };

/**
 * How a Session's Prescriptions run in the Workout (#30). Prescriptions sharing a Superset
 * label form one group: an EMOM (alternating Exercises) when any of them has EMOM minutes,
 * the longest length winning, else a Superset. A lone Prescription with EMOM minutes is a
 * one-Exercise EMOM; a lone Superset label is an ordinary block. Keyed by Prescription id.
 */
function sessionGroups(rxs: readonly Prescription[]): Map<string, SessionGroup> {
  const byLabel = new Map<string, Prescription[]>();
  const out = new Map<string, SessionGroup>();
  for (const rx of rxs) {
    const label = rx.superset_group?.trim();
    if (label) byLabel.set(label, [...(byLabel.get(label) ?? []), rx]);
    else if (rx.emom_minutes !== null) out.set(rx.id, { id: crypto.randomUUID(), kind: "emom", minutes: rx.emom_minutes, size: 1, index: 0 });
  }
  for (const members of byLabel.values()) {
    const minutes = Math.max(0, ...members.map((m) => m.emom_minutes ?? 0));
    if (members.length < 2 && minutes === 0) continue;
    const id = crypto.randomUUID();
    const kind = minutes > 0 ? "emom" : "superset";
    members.forEach((rx, index) => out.set(rx.id, { id, kind, minutes: minutes || null, size: members.length, index }));
  }
  return out;
}

type SyncTable<T extends SyncRow> = Table<T, string>;

/** Every write transaction takes the Program tables, the logging tables and the outbox. */
const programTables = (db: LocalDb) => [
  db.programs,
  db.programWeeks,
  db.programSessions,
  db.prescriptions,
  db.referenceMaxes,
  db.attemptPlans,
  ...logTables(db),
];

/** Queue rows of `table` for the server; `table.name` is its outbox store name. */
function queue<T extends SyncRow>(table: SyncTable<T>, rows: T[], now: Date): Promise<void> {
  return enqueue(table.db as LocalDb, table.name as SyncedStore, rows, now);
}

async function add<T extends SyncRow>(table: SyncTable<T>, rows: T[], now: Date): Promise<void> {
  await table.bulkAdd(rows);
  await queue(table, rows, now);
}

async function mustGet<T extends SyncRow>(table: SyncTable<T>, id: string): Promise<T> {
  const row = await table.get(id);
  if (!live(row)) throw new Error(`No live row ${id}`);
  return row;
}

async function patch<T extends SyncRow>(table: SyncTable<T>, id: string, changes: Partial<NoInfer<T>>, now: Date): Promise<T> {
  const row = { ...(await mustGet(table, id)), ...changes, updated_at: now.toISOString() };
  await table.put(row);
  await queue(table, [row], now);
  return row;
}

async function tombstone<T extends SyncRow>(table: SyncTable<T>, rows: T[], now: Date): Promise<void> {
  const at = now.toISOString();
  const dead = rows.map((row) => ({ ...row, deleted_at: at, updated_at: at }));
  await table.bulkPut(dead);
  await queue(table, dead, now);
}

/** Give rows new positions; only rows whose position changes are written. */
async function renumber<T extends SyncRow & { position: number }>(
  table: SyncTable<T>,
  rows: T[],
  now: Date,
  position: (row: T, index: number) => number,
): Promise<void> {
  const at = now.toISOString();
  const changed = rows
    .map((row, i) => ({ row, to: position(row, i) }))
    .filter(({ row, to }) => row.position !== to)
    .map(({ row, to }) => ({ ...row, position: to, updated_at: at }));
  await table.bulkPut(changed);
  await queue(table, changed, now);
}

/** Swap a row with its neighbour, then number them 0, 1, 2… */
async function move<T extends SyncRow & { position: number }>(
  table: SyncTable<T>,
  rows: T[],
  id: string,
  by: -1 | 1,
  now: Date,
): Promise<void> {
  const from = rows.findIndex((r) => r.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= rows.length) return;
  const order = [...rows];
  [order[from], order[to]] = [order[to] as T, order[from] as T];
  await renumber(table, order, now, (_r, i) => i);
}
