# Plan: #31 Offline sync (outbox, latest edit wins, sync status)

**Goal:** logging writes reach the server through a phone-side outbox, desktop changes come back
through one pull endpoint, and the phone shows how many changes are waiting.

## Decisions (hard to reverse; all four accepted as recommended)

- **D1 Outbox shape: one entry per row, coalesced.** Dexie store `outbox` keyed
  `"<table>/<id>"`. An entry only says "this row is dirty" (plus when it was first queued). The
  sender reads the row as it is now and sends a PUT (or a DELETE for a tombstone). Ten edits of
  one set are one request. The PUT already carries the whole row and the latest `updated_at`, so
  no operation history is needed.
- **D2 Pull: `GET /api/sync/changes?cursor=<opaque>`.** Each synced table gets a `sync_xid`
  BIGINT, set by a Postgres trigger to the writing transaction's id on every insert and update.
  The cursor is the snapshot's `xmin` (every transaction below it has finished), so a row
  committed late is never skipped. A repeat delivery is harmless, because applying a row is
  idempotent. The client never sends timestamps for the pull, so phone clocks don't matter.
  Migration `0006_sync` adds the column, an index on `(athlete_id, sync_xid)` and the trigger.
- **D3 Conflict and rejection rules on the phone.**
  - A pulled row replaces the local one unless the local row has an outbox entry and a strictly
    newer `updated_at`. A pulled tombstone always wins and drops the local entry.
  - A local tombstone is sent as a DELETE even if the server has a newer edit (delete beats edit).
  - A PUT answered 404 or 422 (row deleted on the server, parent gone, invalid) drops the entry.
    The next pull brings the server's truth. A network error, a 5xx or a 401 stops the run and
    keeps every entry.
  - Clocks: the server keeps capping a future `updated_at` at its own now. A phone whose clock
    is behind loses ties to the desktop, which is accepted.
- **D4 The catalog keeps its own ETag sync.** Overrides, merges and custom Exercises stay
  online-only writes through `/api/exercises` and reach the phone through `GET /api/catalog`.

## Generic registry (#33's Program rows join with one entry)

- Backend `oritank/sync/registry.py`: `SYNCED = [SyncedTable("workouts", Workout, WorkoutOut), ...]`
  in parent-first order. The pull iterates over it. Migration helper `oritank.sync.ddl.track(table)`
  adds the column, index and trigger.
- Frontend `src/sync/registry.ts`: `{ table: "workouts", path: "/workouts", dexie: "workouts" }`
  in parent-first order. The repo enqueues through `enqueue(db, "workoutSets", rows)`; the sender
  and pull apply loop are generic over the registry.

## Steps (test-first; commit after each green step)

1. [x] **Backend: `sync_xid` + trigger** (migration 0006_sync, models). Test: an insert, an update
   and a cascading tombstone each raise `sync_xid` above the cursor taken before.
2. [x] **Backend: `GET /api/sync/changes`.** (`limit` counts all rows of a page, not per table.) Tests:
   - the first pull returns live rows only; later pulls include tombstones;
   - a second pull with the returned cursor is empty;
   - paging with `limit` returns every row exactly once, then `more=false`;
   - a PUT whose `exercise_id` was resolved by a merge comes back resolved;
   - **cross-athlete:** the other Athlete's rows never appear;
   - a malformed cursor or an out-of-range limit is a 422; unauthenticated is a 401.
3. [x] **Frontend: Dexie `version(4)` with `outbox`; `src/sync/registry.ts`, `outbox.ts`.**
   `repo.ts` enqueues in the same transaction as every write. Tests: every repo write leaves one
   coalesced entry per touched row, and `queued_at` keeps the first time.
4. [x] **Frontend: `push` (sender).** MSW tests: PUT body, DELETE for tombstones, parent-first
   order, server row applied back (resolved `exercise_id`), an entry edited mid-flight kept,
   404/422 dropped, network/5xx/401 stop and keep.
5. [x] **Frontend: `pull` and `syncNow`.** Tests: apply rules (D3), cursor stored in `meta`,
   paging, and a single in-flight run (calls coalesce).
6. [x] **Convergence tests:** two Dexie clients against an in-memory fake server built on the
   same rules. Offline edits on both converge; a delete beats a concurrent edit.
7. [x] **Triggers:** `SyncProvider` runs sync on app open, on the `online` event, and after each
   `useLogWrite` (fire and forget; the write resolves before any network). Test: a log write
   resolves with the network hanging.
8. [x] **Sync icon** in the Shell header: count of waiting changes, and a warning style and label
   when the oldest entry is over 24 h. i18n fr/en.
9. [x] **Sign-out confirmation** when the outbox is not empty; `forgetAccount` clears `outbox` and
   the cursor, after waiting for a sync run in flight (`syncIdle`).
10. [x] **Playwright** `e2e/sync.spec.ts`: go offline, log a set, reconnect, and the server has it.
11. [x] Docs: backend/frontend READMEs, GLOSSARY if a term is needed.

## Then

Security pass (pull scoping, cursor validation), coverage pass, PR via the oritank-pr skill.
