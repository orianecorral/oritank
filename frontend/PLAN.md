# Plan: Frontend foundation (issue #25)

**Goal:** an installable French PWA shell (React + Vite) that signs in against the backend, works offline as a shell, and is ready for the logging screens.

## Layout

```
frontend/
  package.json, vite.config.ts, tsconfig*.json, eslint.config.js, playwright.config.ts
  public/icons/                  # PWA icons (generated, no third-party art)
  src/
    main.tsx, App.tsx            # providers + router
    i18n/index.ts, i18n/fr.json, i18n/en.json
    api/client.ts                # fetch wrapper: same-origin /api, credentials, typed errors
    auth/                        # useMe, LoginPage, RequireAuth
    db/local.ts                  # Dexie database, versioned schema
    storage/persist.ts           # navigator.storage.persist() once, status shown in Settings
    shell/                       # tab bar: Workout, Program, Progress, Exercises; Settings page
  e2e/                           # Playwright, Pixel 7 viewport
```

## Steps (each: failing test first, then code)

1. **Scaffold.** Vite + React + TypeScript (strict), Vitest + Testing Library, ESLint. Dependencies are pinned exactly and resolved with `npm install --before=<two weeks ago>`. Test: a trivial render test passes; `npm run build` succeeds.
2. **Same-origin API.** Backend routes move under `/api`. Vite dev proxies `/api` to `127.0.0.1:8000`. `api/client.ts` sends credentials, turns 401 into `Unauthenticated` and maps the other errors. Tests: client unit tests with a mocked `fetch`; the backend tests are updated for the prefix.
3. **i18n.** i18next + react-i18next with `fr` (default) and `en` JSON files. Every UI string goes through `t()`. ESLint `i18next/no-literal-string` (JSX) fails the lint on hard-coded text. Tests: the lint rule catches a planted literal (fixture); `fr` and `en` have the same keys.
4. **Sign-in.** A `LoginPage` form, `useMe` (TanStack Query on `/api/auth/me`), and a `RequireAuth` route guard. Sign-out lives in Settings. Tests (MSW-mocked API): redirect to login when 401; a successful login lands on the Workout tab; a wrong password shows the French error; sign-out returns to login.
5. **App shell.** A bottom tab bar (Workout, Program, Progress, Exercises) with placeholder pages and a Settings page that reads and writes `/api/athlete/settings` (language switch changes the UI language live). Tests: navigation; the settings form saves.
6. **Dexie.** `db/local.ts` with versioned schema v1 (a `meta` table only for now; later issues add tables through new versions), and a documented migration rule. Test: opens with fake-indexeddb; an upgrade from an empty database works.
7. **Persistent storage.** `navigator.storage.persist()` is requested once after sign-in, and the result is shown in Settings. Test: mocked `storage.persist` is called once and its state is shown.
8. **PWA.** vite-plugin-pwa: manifest (name oritank, `lang: fr`, standalone, theme colours, 192/512 and maskable icons), and a service worker precaching the app shell with offline navigation fallback to `index.html`. API calls are never cached here (sync issues own data). E2E (Playwright, built app via `vite preview`): manifest valid and linked, service worker registers, reloading offline still renders the shell.
9. **README.** Dev setup (Node 22, backend + `npm run dev`), scripts, and the i18n and Dexie rules. CI is added later, when the token has `workflow` scope.

## Hard-to-reverse decisions (confirm before building)

- **F1. Same origin, API under `/api`.** The backend serves the API at `/api/*`, and in production the built frontend is served from the same origin. There is no CORS, the SameSite=Lax cookie just works, and dev uses a Vite proxy. This changes the backend routes from `/auth/...` to `/api/auth/...`.
- **F2. React Router v7** (library mode) for routing. It's familiar and stable; TanStack Router is the alternative.
- **F3. i18next + react-i18next**, JSON files per language, with a lint rule banning literal JSX text.
- **F4. Tailwind CSS v4** for styling, with design tokens (colours, spacing) defined once as CSS variables, light and dark.
- **F5. npm**, which ships with Node, with exact pinned versions and a committed lockfile.

## Out of this issue

Catalog, logging and sync data, and charts. The Lighthouse PWA audit no longer exists (removed in Lighthouse 12), so installability is checked by the E2E test (manifest + service worker + offline reload) instead.
