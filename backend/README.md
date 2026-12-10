# oritank backend

FastAPI + SQLAlchemy 2 + Alembic + PostgreSQL. Python 3.12, managed with [uv](https://docs.astral.sh/uv/).

## Run the tests

```sh
uv sync
uv run pytest
```

No database setup is needed: when `TEST_DATABASE_URL` is unset, the tests start an embedded
Postgres with [pgserver](https://pypi.org/project/pgserver/) (no Docker, no admin rights).
CI sets `TEST_DATABASE_URL` to a Postgres service instead.

## Run the API locally

```sh
uv run oritank dev-db            # starts an embedded Postgres in .devdb/ and prints its URL
# put the printed ORITANK_DATABASE_URL=... line in backend/.env
uv run alembic upgrade head
uv run oritank create-account --email you@example.com
ORITANK_COOKIE_SECURE=false uv run uvicorn oritank.main:app --reload   # API under http://127.0.0.1:8000/api
```

There is no signup screen: Accounts are only created with `oritank create-account`.

## Settings

Environment variables, prefixed `ORITANK_` (or a `.env` file):

| Variable | Default | |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql+psycopg://postgres@127.0.0.1:5432/oritank` | |
| `SESSION_DAYS` | `90` | sliding expiry of a signed-in device |
| `COOKIE_SECURE` | `true` | set `false` only for plain-HTTP local development |
| `LOGIN_MAX_FAILURES` / `LOGIN_WINDOW_MINUTES` | `10` / `15` | per-email sign-in lockout |

## Data conventions

- **Account ≠ Athlete.** The Account is the login; the Athlete holds the training. v1 has one
  Athlete per Account, but nothing assumes there is only one Account.
- **Owned tables** mix in `SyncMixin` (UUID id the phone can generate, `created_at`,
  `updated_at`, `deleted_at` tombstone) and `OwnedMixin` (`athlete_id`). Read them only through
  `oritank.ownership.scoped` / `get_owned`, which filter by the signed-in Athlete and hide
  tombstones. Another Athlete's row is a 404, never a 403. **Every owned table needs a
  cross-athlete test.**
- **Shared tables** (catalog, Rulesets, media mapping) have no `athlete_id` and are read-only for
  athletes. Personal changes to shared rows go in owned override tables.
- Loads are always stored in kg.

## Privacy

This repository is public. Never commit rulebooks, the athlete's spreadsheets, personal
training numbers, Hevy data or Lift Videos. Test fixtures use invented values.
