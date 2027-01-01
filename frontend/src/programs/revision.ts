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
  /**
   * Its day is behind, or a later Session is logged: it may have been trained without being logged.
   * For a new one: its Week is before the last one trained.
   */
  past: boolean;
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

type WeekTitle = { block: string | null; week: number | null; text: string | null };

/** What a Week calls itself: "BLOC 1 - Semaine 3" is week 3 of block 1. Without a phase its number is its title. */
function titleOf({ number, phase }: Pick<FileWeek, "number" | "phase">): WeekTitle {
  if (phase === null) return { block: null, week: number, text: null };
  const text = phase.trim().toLowerCase();
  const week = /(?:semaine|week)\s*(?:n\s*°\s*)?(\d+)/.exec(text)?.[1];
  const block = /bloc(?:k)?\s*(\d+)/.exec(text)?.[1] ?? null;
  return week === undefined ? { block, week: null, text } : { block, week: Number(week), text: null };
}

const sameTitle = (a: WeekTitle, b: WeekTitle) =>
  a.week === b.week && a.text === b.text && (a.block === b.block || (a.week !== null && (a.block === null || b.block === null)));

/** The number of a Week that comes after all those known: "Semaine 3" after "Semaine 2", or a new block. */
function numberAfter(base: readonly BaseWeek[], week: FileWeek): number | null {
  const title = titleOf(week);
  const last = base.at(-1);
  const known = base.filter((b) => titleOf(b).week !== null).at(-1);
  if (!last) return null;
  // Another name than the Week in its place: a new one. Wrongly added, it shows; wrongly merged, it would not.
  if (title.week === null) return base.find((b) => b.number === week.number)?.phase ? last.number + 1 : null;
  if (!known) return null;
  const before = titleOf(known);
  if (title.block !== null && before.block !== null && title.block !== before.block) {
    return Number(title.block) > Number(before.block) ? last.number + title.week : null;
  }
  const number = known.number + title.week - (before.week as number);
  return number > last.number ? number : null;
}

/**
 * The file's Weeks under the numbers they have in the Program. A coach's sheet numbers its Weeks
 * in order, so when the old ones are deleted from it the rest move up; their titles say which
 * they are. A Week with no counterpart follows on from the one before it.
 */
export function alignWeeks(base: readonly BaseWeek[], file: readonly FileWeek[]): FileWeek[] {
  const titles = base.map(titleOf);
  const used = new Set<number>();
  const found = file.map((week): number | null => {
    const title = titleOf(week);
    const fits = base.filter((b, i) => !used.has(b.number) && sameTitle(titles[i] as WeekTitle, title));
    // Several Weeks may share a phase ("Force"): then only the same number tells.
    const match = fits.find((b) => b.number === week.number) ?? (fits.length === 1 ? fits[0] : undefined);
    if (match) used.add(match.number);
    return match?.number ?? null;
  });
  if (file[0] && !found.some((n) => n !== null)) found[0] = numberAfter(base, file[0]);
  const firstFound = found.findIndex((n) => n !== null);
  if (firstFound < 0) return [...file];
  let last = (found[firstFound] as number) - ((file[firstFound] as FileWeek).number - (file[0] as FileWeek).number) - 1;
  const numbers = file.map((week, i) => {
    const step = i === 0 ? 1 : week.number - (file[i - 1] as FileWeek).number;
    last = found[i] ?? last + step;
    return last;
  });
  // Titles that contradict the order tell nothing.
  if (numbers.some((n, i) => n < 1 || (i > 0 && n <= (numbers[i - 1] as number)))) return [...file];
  return file.map((week, i) => {
    const number = numbers[i] as number;
    if (number === week.number) return week;
    const old = base.find((b) => b.number === number);
    return { ...week, number, phase: week.phase ?? (old ? old.phase : `Semaine ${week.number}`) };
  });
}

/** The Sessions nobody should lose by default: see `Change.past`. */
function pastSessions(program: LoadedProgram, logged: ReadonlySet<string>, today: string): Set<string> {
  const all = program.weeks.flatMap((w) => w.sessions.map((s) => s.session));
  const lastLogged = all.reduce((last, s, i) => (logged.has(s.id) ? i : last), -1);
  return new Set(all.filter((s, i) => i < lastLogged || (s.planned_on !== null && s.planned_on < today)).map((s) => s.id));
}

/** The number of the last Week with a logged Session; 0 when nothing is logged. */
function lastTrainedWeek(program: LoadedProgram, logged: ReadonlySet<string>): number {
  return Math.max(0, ...program.weeks.filter((w) => w.sessions.some((s) => logged.has(s.session.id))).map((w) => w.week.position + 1));
}

/**
 * What is left to take from the file: not the Sessions that are behind, nor, on the first
 * comparison, those the file lacks. The others stay as they are unless the Athlete looks for them.
 */
export const isAhead = (change: Change, first: boolean) => !change.past && !(first && change.kind === "removed");

export function compareVersions(
  base: readonly BaseWeek[],
  program: LoadedProgram,
  written: readonly FileWeek[],
  logged: ReadonlySet<string>,
  canon: Canon,
  today: string,
): Revision {
  const file = alignWeeks(base, written);
  const past = pastSessions(program, logged, today);
  const trained = lastTrainedWeek(program, logged);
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
        changes.push({ ...change, kind: "added", sessionId: null, before: null, edited: was !== undefined, past: week.number < trained });
        return { ...out, id: null };
      }
      if (sameSession(now, after, canon)) return out; // the app already says so
      if (logged.has(id as string)) locked += 1;
      else changes.push({ ...change, kind: "changed", sessionId: id, before: now, edited: !sameSession(now, was as BaseSession, canon), past: past.has(id as string) });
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
        past: past.has(now.id as string),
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
