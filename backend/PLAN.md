# Plan: Backend foundation (issue #24)

**Goal:** a FastAPI + PostgreSQL backend where an Account (created by a server command) signs in with email and password and only ever reaches its own Athlete's data.

## Layout

```
backend/
  pyproject.toml          # uv-managed, Python 3.13
  alembic.ini, migrations/
  src/oritank/
    config.py             # settings from env (DATABASE_URL, SESSION_DAYS, COOKIE_SECURE)
    db.py                 # engine, session factory, Base, mixins
    models.py             # Account, Athlete, AuthSession
    security.py           # argon2id hashing, session tokens
    ownership.py          # owned-row mixin + scoped query helper
    api/auth.py           # POST /auth/login, POST /auth/logout, GET /auth/me
    api/athlete.py        # GET/PATCH /athlete/settings
    cli.py                # `oritank create-account`
    main.py               # app factory
  tests/
docker-compose.yml        # Postgres 17 for dev and tests
.github/workflows/backend.yml
```

## Steps (each: failing test first, then code)

1. **Skeleton.** pyproject, app factory, `GET /health`. Test: `/health` returns 200.
2. **Database and migrations.** Engine, Base, Alembic env, first empty migration. Test: `alembic upgrade head` runs from an empty database, and `downgrade base` works.
3. **Models.** Account (email unique case-insensitive, password hash, created_at), Athlete (account_id one-to-one, language `fr`, units `kg`, timezone `Europe/Paris`), AuthSession (token hash, account_id, expires_at, last_seen_at). Plus mixins:
   - `OwnedMixin`: `athlete_id` foreign key, indexed.
   - `SyncMixin`: `id` UUID (client-generatable), `created_at`, `updated_at`, `deleted_at`.
   Test: the migration creates the tables; the email uniqueness ignores case.
4. **Password hashing.** argon2id via argon2-cffi. Tests: a hash verifies, a wrong password fails, rehash is flagged when parameters change.
5. **create-account command.** `oritank create-account --email` prompts for a password twice and creates the Account and its Athlete in one transaction. Tests: creates both; a duplicate email fails cleanly; a password under 12 characters is refused.
6. **Login and logout.** `POST /auth/login` sets an HTTP-only, SameSite=Lax cookie holding a random 32-byte token. Only its SHA-256 is stored. 90-day sliding expiry. `POST /auth/logout` deletes the session. Tests:
   - right password → cookie and 204;
   - wrong password or unknown email → the same 401 and similar timing (dummy hash);
   - logout invalidates the token;
   - an expired session → 401;
   - the session survives an app restart (it lives in the database).
7. **Current Athlete dependency.** `current_athlete` resolves the cookie to the Athlete and returns 401 otherwise. `GET /auth/me`. Tests: with and without a cookie.
8. **Ownership helper.** `scoped(select(Model), athlete)` adds `athlete_id = …` and `deleted_at IS NULL`. Fetching a row by id under another Athlete returns 404, not 403. Test: a throwaway owned test table plus two Athletes proves cross-athlete reads return 404 and lists are filtered.
9. **Athlete settings.** `GET` and `PATCH /athlete/settings` (language in {fr, en}, units in {kg}, timezone a valid IANA name). Tests: validation errors, owner-only.
10. **Login rate limit.** At most 10 failed attempts per email per 15 minutes, then 429. Test included.
11. **CI and README.** GitHub Actions: Postgres service, ruff, pytest with coverage. The README documents dev setup and the shared-vs-owned table convention.

## Hard-to-reverse decisions (confirm before building)

- **D1. UUID primary keys on every synced row, generatable by the phone.** Offline logging creates rows before the server sees them, so server-assigned integer ids would force an id-remapping step in sync.
- **D2. Database-backed sessions** (random token in an HTTP-only cookie, hash stored, 90-day sliding expiry), not signed stateless cookies, so a lost phone's session can be revoked.
- **D3. Ownership enforced in the application** (a scoped query helper plus a cross-athlete test for every owned table), not Postgres Row-Level Security. RLS is stronger but adds per-request connection state and migration complexity for a single-user v1.
- **D4. Sync columns on every owned table from day one** (`updated_at`, `deleted_at` tombstones), so the offline sync issue doesn't need to migrate every table later.
- **D5. Monorepo:** `backend/` now, `frontend/` next to it later. Python **3.12** managed by uv (changed from 3.13: pgserver, the embedded test Postgres used because Docker is unavailable, ships wheels only up to 3.12).

## Out of this issue

Exercise tables, Workouts, R2 and deployment. Hosting (Hetzner vs Fly.io) is chosen at the first deploy.

All five decisions were accepted by the athlete.

## Status

- [x] Steps 1–11 built test-first; 58 tests pass. A real `uvicorn` + embedded Postgres smoke test passed: migrate, create-account (piped), login, settings, invalid timezone → 422, logout → 401.
- [x] Added beyond the plan: `create-account` reads the password from stdin when piped, because `getpass` on Windows ignores piped input (needed for scripted deploys).

## Security pass

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Medium | Failed logins for random unknown emails added rows that were never deleted (unbounded table growth). | **Fixed**: failures older than the window are pruned on each failed login. Test: `test_failed_logins_prune_failures_older_than_the_window`. |
| 2 | Low | Expired sessions were never deleted. | **Fixed**: an account's expired sessions are pruned at login. Test: `test_login_prunes_the_accounts_expired_sessions`. |
| 3 | Low | The rate limit is per email only, not per IP, and concurrent requests can slightly exceed it. | Open. Acceptable for a single-account v1; revisit when other athletes are added. |
| 4 | Low | `/docs` and `/openapi.json` are public. | Open. Decide at the first deploy. |
| 5 | Info | `oritank dev-db` uses trust authentication on 127.0.0.1. | Accepted: local development only, documented in the README. |

Checked and fine:
- **CSRF:** the cookie is SameSite=Lax, and the JSON bodies reject `text/plain` form posts.
- **Injection:** there are no raw SQL strings except `DROP/CREATE DATABASE` in test setup, with fixed names.
- **Login timing:** a dummy hash is checked for unknown emails, so they take as long as known ones.
- **Secrets:** no passwords are logged.
- **Passwords:** length is capped at 1024, which bounds argon2 cost.
- **Session tokens:** 256-bit, stored only as a SHA-256 hash, rotated at every login.
- **Dependencies:** pgserver is in the dev group only.

## Test pass

- **Coverage:** 97% → 99% of lines (`--cov`).
- **Tests added:** CLI invalid-email and weak-password messages, password rehash on login, explicit null timezone.
- **Untested by unit tests:** `db.get_engine`/`get_db` (the production engine; the tests inject their own session) and `oritank dev-db` (it starts a long-lived server). The smoke test exercised both.
