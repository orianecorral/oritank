/**
 * The server side of sync, faked with the backend's rules (`oritank.workouts.sync` and
 * `oritank.changes`): idempotent PUT by id where the latest `updated_at` wins, sticky
 * tombstones (a PUT to one is a 404), cascading DELETEs, parents checked, merged Exercises
 * resolved, and a change feed with an opaque cursor. (The cap on a future `updated_at` is
 * tested on the backend and left out here.) Timestamps come back in the server's
 * spelling (no milliseconds when they are zero), as Pydantic writes them.
 */
import { HttpResponse, http } from "msw";
import { SYNCED } from "../sync/registry";

type Row = Record<string, unknown> & { id: string; updated_at: string; deleted_at: string | null };
type Stored = { row: Row; seq: number };

const PARENTS: Record<string, [field: string, table: string][] | undefined> = {
  workout_blocks: [["workout_id", "workouts"]],
  workout_sets: [["block_id", "workout_blocks"]],
  program_weeks: [["program_id", "programs"]],
  program_sessions: [["week_id", "program_weeks"]],
  prescriptions: [["session_id", "program_sessions"]],
  attempt_plans: [["program_id", "programs"]],
  rep_reviews: [["set_id", "workout_sets"]],
  lift_videos: [
    ["file_id", "video_files"],
    ["set_id", "workout_sets"],
  ],
};
const CHILDREN: Record<string, [table: string, field: string][]> = {
  workouts: [["workout_blocks", "workout_id"]],
  workout_blocks: [["workout_sets", "block_id"]],
  workout_sets: [
    ["lift_videos", "set_id"],
    ["rep_reviews", "set_id"],
  ],
  video_files: [["lift_videos", "file_id"]],
  programs: [
    ["program_weeks", "program_id"],
    ["attempt_plans", "program_id"],
  ],
  program_weeks: [["program_sessions", "week_id"]],
  program_sessions: [["prescriptions", "session_id"]],
};

export const fakeSync = {
  tables: new Map<string, Map<string, Stored>>(),
  seq: 0,
  /** Every sync request, as "METHOD /path". */
  requests: [] as string[],
  /** Simulate the network being down (fetch rejects). */
  networkDown: false,
  /** Answer every sync request with this status instead. */
  failWith: null as number | null,
  /** Merged-away Exercise id → kept id (#27). */
  merges: {} as Record<string, string>,
  /** Rows per page of the change feed. */
  pageSize: 1000,
  /** Requests whose answer is held back until `release()`. */
  held: [] as (() => void)[],
  holding: false,
  reset() {
    this.tables = new Map(SYNCED.map((t) => [t.server, new Map()]));
    this.seq = 0;
    this.requests = [];
    this.networkDown = false;
    this.failWith = null;
    this.merges = {};
    this.pageSize = 1000;
    this.held = [];
    this.holding = false;
  },
  release() {
    const held = this.held;
    this.held = [];
    this.holding = false;
    for (const go of held) go();
  },
  /** A table's rows as stored, tombstones included. */
  rows(table: string): Row[] {
    return [...this.tables.get(table)!.values()].map((s) => s.row);
  },
  get(table: string, id: string): Row | undefined {
    return this.tables.get(table)?.get(id)?.row;
  },
  /** Write a row as another device would have (bumps the change feed). */
  write(table: string, row: Row) {
    this.tables.get(table)!.set(row.id, { row: { ...row }, seq: ++this.seq });
  },
};
fakeSync.reset();

function out(row: Row, withTombstone: boolean): Row {
  const copy: Row = { ...row };
  for (const [key, value] of Object.entries(copy)) {
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) copy[key] = value.replace(/\.000Z$/, "Z");
  }
  if (!withTombstone) delete (copy as Partial<Row>).deleted_at;
  return copy;
}

type Resolver = Parameters<typeof http.get>[1];

/** Record the request, hold it if asked, then fail it or answer it. */
function guarded(method: string, resolver: Resolver): Resolver {
  return async (info) => {
    fakeSync.requests.push(`${method} ${new URL(info.request.url).pathname.replace(/^\/api/, "")}`);
    if (fakeSync.holding) await new Promise<void>((go) => fakeSync.held.push(go));
    if (fakeSync.networkDown) return HttpResponse.error();
    if (fakeSync.failWith) return HttpResponse.json({ detail: "refused" }, { status: fakeSync.failWith });
    return resolver(info);
  };
}

const notFound = () => HttpResponse.json({ detail: "Not found" }, { status: 404 });

function live(table: string, id: unknown): boolean {
  const row = fakeSync.get(table, String(id));
  return row !== undefined && row.deleted_at === null;
}

function tombstone(table: string, id: string, at: string) {
  const stored = fakeSync.tables.get(table)!.get(id)!;
  if (stored.row.deleted_at !== null) return;
  fakeSync.write(table, { ...stored.row, deleted_at: at, updated_at: at });
  for (const [child, field] of CHILDREN[table] ?? []) {
    for (const row of fakeSync.rows(child)) if (row[field] === id) tombstone(child, row.id, at);
  }
}

export const syncHandlers = [
  ...SYNCED.flatMap((t) => [
    http.put(
      `*/api${t.path}/:id`,
      guarded("PUT", async ({ request, params }) => {
        const id = String(params.id);
        const body = (await request.json()) as Record<string, unknown>;
        if ((PARENTS[t.server] ?? []).some(([field, table]) => !live(table, body[field]))) return notFound();
        if (typeof body.exercise_id === "string")
          body.exercise_id = fakeSync.merges[body.exercise_id] ?? body.exercise_id;
        const updatedAt = String(body.updated_at);
        const existing = fakeSync.get(t.server, id);
        if (existing?.deleted_at) return notFound();
        if (existing && Date.parse(updatedAt) <= Date.parse(existing.updated_at))
          return HttpResponse.json(out(existing, false));
        const row: Row = {
          ...existing,
          ...body,
          id,
          created_at: existing?.created_at ?? body.created_at,
          updated_at: updatedAt,
          deleted_at: null,
        };
        fakeSync.write(t.server, row);
        return HttpResponse.json(out(row, false));
      }),
    ),
    http.delete(
      `*/api${t.path}/:id`,
      guarded("DELETE", ({ params }) => {
        const id = String(params.id);
        if (!fakeSync.get(t.server, id)) return notFound();
        tombstone(t.server, id, new Date().toISOString());
        return new HttpResponse(null, { status: 204 });
      }),
    ),
  ]),
  http.get(
    "*/api/sync/changes",
    guarded("GET", ({ request }) => {
      // Fake cursor: "s.<seq>" final, "p.<since>.<upto>.<offset>" mid-walk.
      const raw = new URL(request.url).searchParams.get("cursor");
      const [kind, a, b, c] = (raw ?? "s.0").split(".");
      const since = Number(a);
      const upto = kind === "p" ? Number(b) : fakeSync.seq;
      const offset = kind === "p" ? Number(c) : 0;
      const all = SYNCED.flatMap((t) =>
        [...fakeSync.tables.get(t.server)!.values()]
          .filter((s) => (since === 0 ? s.row.deleted_at === null : s.seq > since))
          .sort((x, y) => x.seq - y.seq)
          .map((s) => ({ table: t.server, row: s.row })),
      );
      const slice = all.slice(offset, offset + fakeSync.pageSize);
      const more = offset + slice.length < all.length;
      const changes = Object.fromEntries(SYNCED.map((t) => [t.server, [] as Row[]]));
      for (const { table, row } of slice) changes[table]!.push(out(row, true));
      const cursor = more ? `p.${since}.${upto}.${offset + slice.length}` : `s.${upto}`;
      return HttpResponse.json({ changes, cursor, more });
    }),
  ),
];
