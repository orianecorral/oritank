# oritank frontend

React + Vite PWA: TanStack Query, Dexie, React Router, i18next, Tailwind CSS v4, vite-plugin-pwa.

## Setup

Needs Node 22. On a machine without an admin install, unpack the official Node zip anywhere
and put that folder on `PATH`.

```sh
npm install
npm run dev          # http://localhost:5173, proxies /api to the backend on 127.0.0.1:8000
```

Run the backend next to it (see `../backend/README.md`) with `ORITANK_COOKIE_SECURE=false`
for plain-HTTP development.

## Scripts

| Script | What it does |
| --- | --- |
| `npm test` | Vitest unit and component tests (jsdom, MSW fake backend, fake-indexeddb) |
| `npm run lint` | ESLint, including the no-hard-coded-text rule |
| `npm run typecheck` | TypeScript, strict |
| `npm run build` | Production build with the service worker and manifest |
| `npm run e2e` | Playwright on a Pixel 7 viewport against the built app |

`npm run e2e` checks the manifest, the icons and offline start. The sign-in and offline-catalog tests also run when a
backend is up (with `oritank seed-catalog` done) on 127.0.0.1:8000 and `E2E_EMAIL` / `E2E_PASSWORD` name an account made with
`oritank create-account`.

## Rules

- **No hard-coded UI text.** Every string goes through `t()` with keys in `src/i18n/fr.json`
  and `en.json`; a test keeps the two in step and the lint rule fails on literal JSX text.
- **Same origin.** The API lives under `/api` on the same origin. Never add CORS or absolute
  API URLs.
- **Local database.** `src/db/local.ts` is the phone's Dexie database. Never edit a shipped
  `version(n)`; add `version(n + 1)` and bump `SCHEMA_VERSION`. Rows use the server's UUIDs.
- **The service worker caches the app shell only, never `/api`.** Data offline is the sync
  layer's job: the Exercise Catalog lives in Dexie (`catalogExercises`) and is revalidated
  with `If-None-Match` on app open. The last confirmed Account is remembered there too, so a
  signed-in phone opens offline; only a 401 or signing out forgets it (and the cached catalog).
- **Queries that read Dexie use `networkMode: "always"`**, or TanStack Query pauses them offline.
- **Dependencies** are pinned exactly and resolved with `before=` in `.npmrc` (packages at
  least two weeks old). Move that date forward deliberately when upgrading. `overrides` in
  `package.json` pins security fixes that are newer than that date.
