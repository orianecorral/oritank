/**
 * The link to the Athlete's Garmin data. Their key is either set on our server, and no phone
 * holds it, or lives on this phone only: it then goes to the server with each refresh, which
 * uses it and forgets it. What comes back is synced like the
 * training, so it is there offline and on the other devices.
 */
import { ApiError, api } from "../api/client";
import { addDays } from "../calendar/logic";
import type { LocalDb } from "../db/local";
import { syncNow } from "../sync/sync";
import { localDate } from "../workouts/logic";

export const GARMIN_KEY = "garmin:link";

export type GarminLink = {
  /** Null: the server has its own. */
  key: string | null;
  /** The day the Athlete said the key ends; Garmin does not tell. Null: unknown. */
  expires_on: string | null;
  /** The last time everything asked for came back. */
  done_at: string | null;
  tried_at: string | null;
  /** Garmin turned the key down: nothing is asked until it is replaced. */
  refused: boolean;
  /** Set once the past weeks were read with their steps; a link from before reads them all again. */
  steps?: true;
  /** The measures were erased: with the server's key, nothing is read again until asked. */
  paused?: boolean;
};

export type Refresh = "done" | "refused" | "busy" | "failed" | "off";

/** Garmin answers four weeks at a time; a new link looks back over three of those. */
const SPAN_DAYS = 28;
const FIRST_SPANS = 3;
/** The watch sends its data late, so each refresh reads the last days again. */
const OVERLAP_DAYS = 3;
const EVERY_MS = 60 * 60_000;

/** The spans to ask for, latest first. */
export function spans(today: string, doneAt: string | null): { start: string; end: string }[] {
  const oldest = addDays(today, 1 - SPAN_DAYS * FIRST_SPANS);
  const since = doneAt === null ? oldest : addDays(localDate(new Date(doneAt)), -OVERLAP_DAYS);
  const from = since > oldest ? since : oldest;
  const out = [];
  for (let end = today; end >= from; end = addDays(end, -SPAN_DAYS)) {
    const start = addDays(end, 1 - SPAN_DAYS);
    out.push({ start: start > from ? start : from, end });
  }
  return out;
}

export async function readLink(db: LocalDb): Promise<GarminLink | null> {
  return ((await db.meta.get(GARMIN_KEY))?.value as GarminLink | undefined) ?? null;
}

/** Change the link, unless it was removed or its key replaced meanwhile. */
async function update(db: LocalDb, key: string | null, changes: Partial<GarminLink>): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    const link = await readLink(db);
    if (link && link.key === key) await db.meta.put({ key: GARMIN_KEY, value: { ...link, ...changes } });
  });
}

function outcome(error: unknown): Refresh {
  const code = error instanceof ApiError ? (error.detail as { code?: string } | null)?.code : undefined;
  if (code === "garmin_refused") return "refused";
  return code === "garmin_busy" ? "busy" : "failed";
}

const ask = (key: string | null, span: { start: string; end: string }) =>
  api.post<{ nights: number; hearts: number }>("/garmin/sync", { ...(key !== null && { api_key: key }), ...span });

/** Try the key on the last four weeks; it is kept only if Garmin takes it. The rest follows with `refresh`. */
export async function connect(db: LocalDb, key: string, expiresOn: string, now: Date): Promise<Refresh> {
  try {
    await ask(key, spans(localDate(now), null)[0]!);
  } catch (error) {
    return outcome(error);
  }
  const link: GarminLink = { key, expires_on: expiresOn, done_at: null, tried_at: null, refused: false };
  await db.meta.put({ key: GARMIN_KEY, value: link });
  return "done";
}

/** A key that will not work any more: turned down, or past its last day. */
export const isDead = (link: GarminLink, today: string): boolean => link.refused || (link.expires_on !== null && link.expires_on < today);

/** Without a working key on this phone, use the server's, if it has one. */
export async function adoptServerKey(db: LocalDb, now: Date): Promise<void> {
  const link = await readLink(db);
  if (link && (link.key === null || !isDead(link, localDate(now)))) return;
  if (!(await api.get<{ server_key: boolean }>("/garmin/config")).server_key) return;
  await db.transaction("rw", db.meta, async () => {
    if ((await readLink(db))?.key !== link?.key) return; // changed meanwhile
    await db.meta.put({ key: GARMIN_KEY, value: { key: null, expires_on: null, done_at: null, tried_at: null, refused: false } satisfies GarminLink });
  });
}

const running = new WeakMap<LocalDb, Promise<Refresh>>();

/** Bring what is new from Garmin, then onto this phone. One at a time. */
export function refresh(db: LocalDb, now: Date): Promise<Refresh> {
  let run = running.get(db);
  if (!run) {
    run = refreshOnce(db, now).finally(() => running.delete(db));
    running.set(db, run);
  }
  return run;
}

async function refreshOnce(db: LocalDb, now: Date): Promise<Refresh> {
  const link = await readLink(db);
  if (!link) return "off";
  if (link.refused && link.key !== null) return "refused";
  const at = now.toISOString();
  await update(db, link.key, { tried_at: at, paused: false });
  let result: Refresh = "done";
  try {
    // The Workouts first: the server cuts the heart rate at their times.
    await syncNow(db);
    for (const span of spans(localDate(now), link.steps ? link.done_at : null)) {
      const current = await readLink(db);
      if (!current || current.key !== link.key || current.paused) return "off";
      await ask(link.key, span);
    }
    await update(db, link.key, { done_at: at, steps: true, refused: false });
  } catch (error) {
    if (error instanceof ApiError && (error.detail as { code?: string } | null)?.code === "garmin_off") {
      await disconnect(db); // the key was taken off the server
      return "off";
    }
    result = outcome(error);
    if (result === "refused") await update(db, link.key, { refused: true });
  }
  await syncNow(db);
  return result;
}

/** Whether opening the app is a good time to ask Garmin again. */
export function isDue(link: GarminLink | null, now: Date): boolean {
  if (!link || link.paused) return false;
  // The server's key may have been replaced since it was refused: worth another try.
  if (link.key !== null && isDead(link, localDate(now))) return false;
  return link.tried_at === null || now.getTime() - Date.parse(link.tried_at) > EVERY_MS;
}

/** Forget this phone's key. The measures stay. */
export const disconnect = (db: LocalDb) => db.meta.delete(GARMIN_KEY);

/** Erase every measure, here and online. Needs the network. */
export async function eraseMeasures(db: LocalDb): Promise<void> {
  const link = await readLink(db);
  if (link?.key === null) await update(db, null, { paused: true, done_at: null });
  else await disconnect(db);
  await running.get(db);
  await api.delete("/garmin/data");
  await db.transaction("rw", [db.healthDays, db.workoutHearts], async () => {
    await Promise.all([db.healthDays.clear(), db.workoutHearts.clear()]);
  });
  await syncNow(db);
}
