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
uv run oritank seed-catalog      # load or refresh the shared Exercise Catalog (idempotent)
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
- **Shared tables** (Rulesets, media mapping) have no `athlete_id` and are read-only for
  athletes. Personal changes to shared rows go in owned override tables.
- **`exercises` is the one table that is shared *or* owned per row** (decision C1): the seeded
  catalog has `athlete_id` NULL, an Athlete's custom Exercises carry their `athlete_id`, so
  logged sets always point at one table. `oritank.catalog.queries.visible_exercises` is the
  read filter. `exercise_aliases` follows the same rule (shared or learned per Athlete).
- Seeded Exercises have deterministic UUIDs (v5 of `exds:<dataset id>` or `oritank:<slug>`).
  Reseeding never deletes: a row dropped from the seed is set `hidden`, because sets may
  point at it.
- Loads are always stored in kg.

## Exercise Catalog seed

`src/oritank/catalog/seed/catalog.json` is generated and committed. It combines the text of
[exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset) (MIT, pinned to one
commit in `scripts/build_catalog.py`) with oritank's own entries in `oritank_entries.json` and
`generic_aliases.json`. To rebuild after editing those files or moving the pinned commit:

```sh
uv run python scripts/build_catalog.py
uv run oritank seed-catalog
```

**Attribution is required.** The MIT notice travels in the seed's `attribution` block, is
served by `GET /api/catalog`, and is shown on the Exercises tab. Never drop it. The dataset's
images and GIFs belong to Gym visual and are **not** covered by the MIT licence: the builder
never downloads or references them.

## Privacy

This repository is public. Never commit rulebooks, the athlete's spreadsheets, personal
training numbers, Hevy data or Lift Videos. Test fixtures use invented values.
