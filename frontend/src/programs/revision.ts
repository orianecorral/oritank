/**
 * What a new version of a Program's file changes, Session by Session. Three versions meet here:
 * what the file said last time (`base`), what it says now, and the Program in the app. Only what
 * the file changed is a change; an Athlete's own edit is not, and a logged Session never is.
 */
import type { ImportDraft } from "./importDraft";
import type { LoadedProgram } from "./repo";
import type { Prescription } from "./types";

const LINE_FIELDS = [
  "exercise_id",
  "sets",
  "reps_min",
  "reps_max",
  "amrap",
  "per_side",
  "percent_min",
  "percent_max",
  "rpe_min",
  "rpe_max",
  "load_kg",
  "emom_minutes",
  "superset_group",
  "note",
] as const satisfies readonly (keyof Prescription)[];

/** A Prescription without its identity: what it asks for. */
export type Line = Pick<Prescription, (typeof LINE_FIELDS)[number]>;
export type SessionContent = { name: string | null; weekday: number | null; lines: Line[] };
export type FileWeek = { number: number; phase: string | null; sessions: SessionContent[] };
/** The file as last seen; `id` is the Program row that followed from it, null when it was turned down. */
export type BaseSession = SessionContent & { id: string | null };
export type BaseWeek = { id: string | null; number: number; phase: string | null; sessions: BaseSession[] };

export type Change = {
  key: string;
  kind: "changed" | "added" | "removed";
  /** The Week's number, as written. */
  week: number;
  /** The Session's place in its Week, from 0. */
  place: number;
  sessionId: string | null;
  before: SessionContent | null;
  after: SessionContent | null;
  /** The Athlete changed or deleted this Session in the app since. */
  edited: boolean;
};

export type Revision = {
  changes: Change[];
  /** Sessions the file changed but that are logged: left as they were trained. */
  locked: number;
  /** The file as it is now, on the rows it matches. */
  next: BaseWeek[];
};

/** The kept Exercise behind an id, after a Merge. */
export type Canon = (exerciseId: string) => string;

const cut = (text: string | null, max: number) => (text ? text.slice(0, max) : null);

/** A range whose top is missing its bottom, or below it, keeps only the bottom. */
function range(min: number | null, max: number | null): [number | null, number | null] {
  return [min, min !== null && max !== null && max >= min ? max : null];
}

/** The draft's Weeks as the Program stores them. `idOf` gives a written name's Exercise. */
export function fileWeeks(draft: Pick<ImportDraft, "weeks">, idOf: (name: string) => string): FileWeek[] {
  return [...draft.weeks]
    .sort((a, b) => a.number - b.number)
    .map((week) => ({
      number: week.number,
      phase: cut(week.phase, 40),
      sessions: week.sessions.map((session) => ({
        name: cut([session.label, session.rest].filter(Boolean).join(" · "), 80),
        weekday: session.weekday,
        lines: session.rows.map((row) => {
          const [reps_min, reps_max] = range(row.reps_min, row.reps_max);
          const [percent_min, percent_max] = range(row.percent_min, row.percent_max);
          const [rpe_min, rpe_max] = range(row.rpe_min, row.rpe_max);
          return {
            exercise_id: idOf(row.exercise),
            sets: row.sets,
            reps_min,
            reps_max,
            amrap: row.amrap,
            per_side: row.per_side,
            percent_min,
            percent_max,
            rpe_min,
            rpe_max,
            load_kg: row.load_kg,
            emom_minutes: row.emom_minutes,
            superset_group: row.superset_group,
            note: cut(row.note, 2000),
          };
        }),
      })),
    }));
}

const lineOf = (rx: Prescription) => Object.fromEntries(LINE_FIELDS.map((f) => [f, rx[f] ?? null])) as Line;

/** The Program as it stands, as if the file had just said so. */
export function snapshot(program: LoadedProgram): BaseWeek[] {
  return program.weeks.map(({ week, sessions }) => ({
    id: week.id,
    number: week.position + 1,
    phase: week.phase,
    sessions: sessions.map(({ session, prescriptions }) => ({
      id: session.id,
      name: session.name,
      weekday: session.weekday,
      lines: prescriptions.map(lineOf),
    })),
  }));
}

export function sameLine(a: Line, b: Line, canon: Canon): boolean {
  return LINE_FIELDS.every((f) => (f === "exercise_id" ? canon(a[f]) === canon(b[f]) : a[f] === b[f]));
}

function sameSession(a: SessionContent, b: SessionContent, canon: Canon): boolean {
  return (
    a.name === b.name &&
    a.weekday === b.weekday &&
    a.lines.length === b.lines.length &&
    a.lines.every((line, i) => sameLine(line, b.lines[i]!, canon))
  );
}

/**
 * Which old Session each new one continues: the same content first, then the same name, then
 * the same order among those left. So a Session put in the middle does not shift the others.
 */
function pair(before: readonly BaseSession[], after: readonly SessionContent[], canon: Canon): Map<number, BaseSession> {
  const pairs = new Map<number, BaseSession>();
  const free = new Set(before);
  const pass = (fits: (old: BaseSession, now: SessionContent) => boolean) =>
    after.forEach((now, i) => {
      if (pairs.has(i)) return;
      const old = [...free].find((o) => fits(o, now));
      if (!old) return;
      pairs.set(i, old);
      free.delete(old);
    });
  pass((old, now) => sameSession(old, now, canon));
  pass((old, now) => old.name !== null && old.name === now.name);
  // As many left on both sides: renamed. Else two different names are two different Sessions.
  const renamed = free.size === after.length - pairs.size;
  pass((old, now) => renamed || old.name === null || now.name === null);
  return pairs;
}

export function compareVersions(
  base: readonly BaseWeek[],
  program: LoadedProgram,
  file: readonly FileWeek[],
  logged: ReadonlySet<string>,
  canon: Canon,
): Revision {
  const current = new Map(snapshot(program).flatMap((w) => w.sessions.map((s) => [s.id as string, s])));
  const changes: Change[] = [];
  let locked = 0;

  const next = file.map((week): BaseWeek => {
    const old = base.find((w) => w.number === week.number);
    const pairs = pair(old?.sessions ?? [], week.sessions, canon);
    const sessions = week.sessions.map((after, place): BaseSession => {
      const was = pairs.get(place);
      const id = was?.id ?? null;
      const out = { ...after, id };
      if (was && sameSession(was, after, canon)) return out;
      const now = id === null ? undefined : current.get(id);
      const change = { key: `${week.number}:${place}`, week: week.number, place, after };
      if (!now) {
        changes.push({ ...change, kind: "added", sessionId: null, before: null, edited: was !== undefined });
        return { ...out, id: null };
      }
      if (sameSession(now, after, canon)) return out; // the app already says so
      if (logged.has(id as string)) locked += 1;
      else changes.push({ ...change, kind: "changed", sessionId: id, before: now, edited: !sameSession(now, was as BaseSession, canon) });
      return out;
    });
    remove(old?.sessions.filter((s) => ![...pairs.values()].includes(s)) ?? [], week.number);
    return { id: old?.id ?? null, number: week.number, phase: week.phase, sessions };
  });
  for (const week of base) {
    if (!file.some((w) => w.number === week.number)) remove(week.sessions, week.number);
  }
  changes.sort((a, b) => a.week - b.week || a.place - b.place);
  return { changes, locked, next };

  function remove(gone: readonly BaseSession[], number: number) {
    for (const was of gone) {
      const now = was.id === null ? undefined : current.get(was.id);
      if (!now) continue;
      if (logged.has(now.id as string)) {
        locked += 1;
        continue;
      }
      const place = base.find((w) => w.number === number)!.sessions.indexOf(was);
      changes.push({
        key: `gone:${now.id}`,
        kind: "removed",
        week: number,
        place,
        sessionId: now.id,
        before: now,
        after: null,
        edited: !sameSession(now, was, canon),
      });
    }
  }
}

export type LineChange = { before: Line | null; after: Line | null };

/** The lines of a changed Session, paired by Exercise in order; an untouched line has both sides equal. */
export function lineChanges(before: readonly Line[], after: readonly Line[], canon: Canon): LineChange[] {
  const left = [...before];
  const take = (fits: (line: Line) => boolean) => {
    const at = left.findIndex(fits);
    return at < 0 ? null : left.splice(at, 1)[0]!;
  };
  const same = after.map((line) => take((l) => sameLine(l, line, canon)));
  const pairs = after.map((line, i) => ({
    before: same[i] ?? take((l) => canon(l.exercise_id) === canon(line.exercise_id)),
    after: line as Line | null,
  }));
  return [...pairs, ...left.map((line) => ({ before: line as Line | null, after: null }))];
}
