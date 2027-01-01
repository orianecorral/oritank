/**
 * The link between a Program and its spreadsheet in Google Drive. The Athlete signs in at Google
 * and picks the file there; the permission covers that file only, to read it. The token lives on
 * this phone only. A new version is kept here until the Athlete has said what to take from it, so
 * it can be looked through offline; the Program itself changes through `applyRevision`.
 */
import { ApiError, api } from "../api/client";
import type { LocalDb } from "../db/local";
import type { ImportDraft } from "../programs/importDraft";
import { activeProgram, applyRevision, loadProgram, sessionLogs } from "../programs/repo";
import { type BaseWeek, type Canon, type Change, type Revision, compareVersions, fileWeeks, isAhead, snapshot } from "../programs/revision";
import { localDate } from "../workouts/logic";

export const DRIVE_KEY = "drive:link";
export const DRIVE_PENDING_KEY = "drive:pending";
/** The page Google sends the browser back to; registered in the Google Cloud console. */
export const DRIVE_CALLBACK = "/drive";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const TYPES = "application/vnd.google-apps.spreadsheet,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const EVERY_MS = 10 * 60_000;

const PROBLEMS = [
  "drive_expired",
  "drive_missing",
  "drive_setup",
  "drive_off",
  "drive_busy",
  "drive_down",
  "not_xlsx",
  "too_large",
  "xml_entities",
  "no_weeks",
  "no_file",
  "refused",
  "offline",
] as const;
export type DriveProblem = (typeof PROBLEMS)[number];

type Version = { modified: string; draft: ImportDraft };
export type DriveLink = {
  token: string;
  file: { id: string; name: string };
  /** Null while the Program it will become is being reviewed. */
  program_id: string | null;
  /** The file as the Athlete last dealt with it, and which version that was (null: none yet). */
  base: BaseWeek[];
  known: string | null;
  /** A newer version, not dealt with yet. */
  pending: Version | null;
  checked_at: string | null;
  tried_at: string | null;
  problem: DriveProblem | null;
  /** While a picked file waits to become a Program: the one that followed this same file. */
  before?: { program_id: string; base: BaseWeek[]; known: string | null } | null;
};
type Pending = { state: string; programId: string | null };

const redirectUri = () => window.location.origin + DRIVE_CALLBACK;

/** The file holds no Week with a Session. */
class NoWeeks extends Error {}

function problemOf(error: unknown): DriveProblem {
  if (error instanceof NoWeeks) return "no_weeks";
  if (!(error instanceof ApiError)) return "offline";
  const code = (error.detail as { code?: string } | null)?.code;
  return PROBLEMS.find((p) => p === code) ?? "drive_down";
}

export async function readLink(db: LocalDb): Promise<DriveLink | null> {
  return ((await db.meta.get(DRIVE_KEY))?.value as DriveLink | undefined) ?? null;
}

const store = (db: LocalDb, link: DriveLink) => db.meta.put({ key: DRIVE_KEY, value: link });

/** Change the link, unless it was removed or made anew meanwhile. */
async function update(db: LocalDb, token: string, change: (link: DriveLink) => Partial<DriveLink>): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    const link = await readLink(db);
    if (link?.token === token) await store(db, { ...link, ...change(link) });
  });
}

/** Null when the server has no Google client: the feature is not offered. */
export const clientId = async () => (await api.get<{ client_id: string | null }>("/drive/config")).client_id;

/** Google's page, where the Athlete signs in and picks the file. */
export async function signInUrl(db: LocalDb, client: string, programId: string | null): Promise<string> {
  const pending: Pending = { state: crypto.randomUUID(), programId };
  await db.meta.put({ key: DRIVE_PENDING_KEY, value: pending });
  const query = new URLSearchParams({
    client_id: client,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    trigger_onepick: "true",
    mimetypes: TYPES,
    state: pending.state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${query}`;
}

export type SignInResult = { goTo: string; problem: DriveProblem | null };

/** Back from Google: trade the code for a token, then read the picked file once. */
export async function finishSignIn(db: LocalDb, params: URLSearchParams): Promise<SignInResult> {
  const pending = await db.transaction("rw", db.meta, async () => {
    const row = await db.meta.get(DRIVE_PENDING_KEY);
    await db.meta.delete(DRIVE_PENDING_KEY);
    return row?.value as Pending | undefined;
  });
  const goTo = pending?.programId ? `/program/${pending.programId}/edit` : "/program/import";
  if (!pending || params.get("state") !== pending.state) return { goTo, problem: "drive_down" };
  const code = params.get("code");
  if (!code) return { goTo, problem: params.get("error") === "access_denied" ? "refused" : "drive_down" };
  const fileId = params.get("picked_file_ids")?.split(",")[0];
  if (!fileId) return { goTo, problem: "no_file" };
  try {
    const { refresh_token } = await api.post<{ refresh_token: string }>("/drive/connect", { code, redirect_uri: redirectUri() });
    const program = pending.programId ? await loadProgram(db, pending.programId) : null;
    const before = await readLink(db);
    // Signed in again for the same file: what was already dealt with stays dealt with.
    const same = program !== null && before?.program_id === program.program.id && before.file.id === fileId ? before : null;
    const { name, version } = await read(refresh_token, fileId, same?.known ?? null);
    const now = new Date().toISOString();
    const followed = program === null && before?.file.id === fileId ? before : null;
    await store(db, {
      token: refresh_token,
      file: { id: fileId, name },
      program_id: program?.program.id ?? null,
      // Nothing known about older versions: whatever differs from the Program is news.
      base: same?.base ?? (program ? snapshot(program) : []),
      known: same?.known ?? null,
      pending: version,
      checked_at: now,
      tried_at: now,
      problem: null,
      before: followed?.program_id ? { program_id: followed.program_id, base: followed.base, known: followed.known } : (followed?.before ?? null),
    });
    return { goTo: program ? `/program/${program.program.id}/update` : "/program/import?from=drive", problem: null };
  } catch (error) {
    return { goTo, problem: problemOf(error) };
  }
}

async function read(token: string, fileId: string, known: string | null): Promise<{ name: string; version: Version | null }> {
  const answer = await api.post<{ name: string; modified: string; draft: ImportDraft | null }>("/drive/read", {
    refresh_token: token,
    file_id: fileId,
    known,
  });
  // An emptied or rearranged file must not read as "every Session was removed".
  if (answer.draft && !answer.draft.weeks.some((w) => w.sessions.length > 0)) throw new NoWeeks();
  return { name: answer.name, version: answer.draft && { modified: answer.modified, draft: answer.draft } };
}

/** The draft picked at Google for a new Program, if one waits. */
export async function draftToImport(db: LocalDb): Promise<ImportDraft | null> {
  const link = await readLink(db);
  return link?.program_id === null ? (link.pending?.draft ?? null) : null;
}

/** The Program made from that draft follows the file from now on. */
export async function follow(db: LocalDb, programId: string): Promise<void> {
  const program = await loadProgram(db, programId);
  const link = await readLink(db);
  if (!program || link?.program_id !== null || !link.pending) return;
  const known = link.pending.modified;
  await update(db, link.token, () => ({ program_id: programId, base: snapshot(program), known, pending: null, before: null }));
}

/**
 * The picked file goes on with a Program that exists instead of making another: what it lacks is
 * then offered like any update. Picked again for the Program that followed it, nothing starts over.
 */
export async function join(db: LocalDb, programId: string): Promise<void> {
  const program = await loadProgram(db, programId);
  const link = await readLink(db);
  if (!program || link?.program_id !== null || !link.pending) throw new Error("no file to join");
  const before = link.before?.program_id === programId ? link.before : null;
  await update(db, link.token, () => ({ program_id: programId, base: before?.base ?? snapshot(program), known: before?.known ?? null, before: null }));
}

/** Put before a name the Athlete has not settled yet, it stands for its Exercise. */
const UNKNOWN = "?";
export const unsettled = (draft: ImportDraft) => draft.matches.filter((m) => !m.exact);

export type WaitingRevision = { link: DriveLink; draft: ImportDraft; revision: Revision; canon: Canon };

/** The changes worth telling the Athlete about. */
export const ahead = ({ link, revision }: WaitingRevision): Change[] => revision.changes.filter((c) => isAhead(c, link.known === null));

/** What the waiting version changes in the Program as it is now; null when none waits. */
export async function readRevision(db: LocalDb): Promise<WaitingRevision | null> {
  const link = await readLink(db);
  if (!link?.pending || !link.program_id) return null;
  const program = await loadProgram(db, link.program_id);
  if (!program) return null;
  const { draft } = link.pending;
  const kept = new Map<string, string>();
  for (const e of await db.catalogExercises.toArray()) for (const from of e.merged_ids ?? []) kept.set(from, e.id);
  const canon: Canon = (id) => kept.get(id) ?? id;
  const ids = new Map(draft.matches.flatMap((m) => (m.exact ? [[m.name, m.exact.exercise_id]] : [])));
  const logs = await sessionLogs(
    db,
    program.weeks.flatMap((w) => w.sessions.map((s) => s.session.id)),
  );
  const file = fileWeeks(draft, (name) => ids.get(name) ?? UNKNOWN + name);
  return { link, draft, revision: compareVersions(link.base, program, file, new Set(logs.keys()), canon, localDate(new Date())), canon };
}

/** Remember which Exercise each name of the waiting version is. */
export async function settleNames(db: LocalDb, resolutions: Readonly<Record<string, string>>): Promise<void> {
  const link = await readLink(db);
  if (!link) return;
  await update(db, link.token, ({ pending }) => {
    if (!pending) return {};
    const matches = pending.draft.matches.map((m) => {
      const id = resolutions[m.name];
      return m.exact || !id ? m : { ...m, exact: { exercise_id: id, name: m.name, score: 1 } };
    });
    return { pending: { ...pending, draft: { ...pending.draft, matches } } };
  });
}

/** Take the accepted changes of the version they were read from, and be done with it. */
export async function settleVersion(db: LocalDb, version: string, accepted: ReadonlySet<string>, now: Date): Promise<void> {
  const found = await readRevision(db);
  if (!found || found.link.pending?.modified !== version || unsettled(found.draft).length > 0) throw new Error("not this version");
  const { link, revision } = found;
  const base = await applyRevision(db, link.program_id as string, link.base, revision, accepted, now);
  await update(db, link.token, (l) => ({
    base,
    known: version,
    // A newer version may have come in meanwhile.
    pending: l.pending?.modified === version ? null : l.pending,
  }));
}

const running = new WeakMap<LocalDb, Promise<void>>();

/** Ask Google whether the file changed. One at a time; the outcome is in the link. */
export function check(db: LocalDb, now: Date): Promise<void> {
  let run = running.get(db);
  if (!run) {
    run = checkOnce(db, now).finally(() => running.delete(db));
    running.set(db, run);
  }
  return run;
}

async function checkOnce(db: LocalDb, now: Date): Promise<void> {
  const link = await readLink(db);
  if (!link) return;
  const at = now.toISOString();
  await update(db, link.token, () => ({ tried_at: at }));
  try {
    const { name, version } = await read(link.token, link.file.id, link.pending?.modified ?? link.known);
    await update(db, link.token, (l) => ({ file: { ...l.file, name }, checked_at: at, problem: null, pending: version ?? l.pending }));
  } catch (error) {
    await update(db, link.token, () => ({ problem: problemOf(error) }));
    return;
  }
  // Only a colour, or a Session already logged, changed: nothing to decide.
  const found = await readRevision(db);
  if (found && found.revision.changes.length === 0 && unsettled(found.draft).length === 0) {
    await settleVersion(db, found.link.pending!.modified, new Set(), now);
  }
}

/** Whether opening the app is a good time to look: only for the Program in use. */
export async function isDue(db: LocalDb, now: Date): Promise<boolean> {
  const link = await readLink(db);
  if (!link?.program_id || link.problem === "drive_expired") return false;
  if ((await activeProgram(db))?.id !== link.program_id) return false;
  return link.tried_at === null || now.getTime() - Date.parse(link.tried_at) > EVERY_MS;
}

/** Stop following the file. The Program stays as it is. */
export async function disconnect(db: LocalDb): Promise<void> {
  const link = await readLink(db);
  await db.meta.bulkDelete([DRIVE_KEY, DRIVE_PENDING_KEY]);
  // Best effort: the token is gone from the phone either way.
  if (link) await api.post("/drive/disconnect", { refresh_token: link.token }).catch(() => undefined);
}
