# Real backend for the full-stack Playwright specs

The full-stack specs (`frontend/e2e/*.spec.ts`) run when `E2E_EMAIL` and `E2E_PASSWORD` are set, against an API on 127.0.0.1:8000. `npx playwright test` builds and previews the frontend itself; the preview proxies `/api` to port 8000.

Put the throwaway database in a scratch directory outside the repo:

```sh
cd backend
uv run oritank dev-db --data-dir <scratch>/e2e-db   # prints ORITANK_DATABASE_URL=...
export ORITANK_DATABASE_URL=<printed url>
uv run alembic upgrade head
uv run oritank seed-catalog
printf 'e2e-only password 123\ne2e-only password 123\n' | uv run oritank create-account --email e2e@example.com
uv run uvicorn oritank.main:app --host 127.0.0.1 --port 8000   # run in the background
```

Then:

```sh
cd frontend
E2E_EMAIL=e2e@example.com E2E_PASSWORD="e2e-only password 123" npx playwright test
```

The specs share this one account, so Playwright runs with a single worker.

When the specs pass, stop uvicorn. The embedded Postgres keeps running and holds files in the scratch directory, which is why a worktree folder sometimes cannot be deleted afterwards.
