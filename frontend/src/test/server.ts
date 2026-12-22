import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { exercise } from "../catalog/fixtures";
import type { CatalogExercise } from "../catalog/types";
import type { HevyImportResult, HevyPreview } from "../hevy/api";
import type { ImportDraft } from "../programs/importDraft";
import { fakeSync, syncHandlers } from "./fakeSync";
import { fakeVideos, videoHandlers } from "./fakeVideos";

export type Settings = { language: string; units: string; timezone: string };

export type CatalogBody = {
  version: string;
  attribution: { dataset: string; repository: string; licence: string } | null;
  exercises: Record<string, unknown>[];
};

/** In-memory fake of the backend, reset before each test. */
export const backend = {
  signedIn: false,
  /** Added to what `/auth/me` answers, such as a guest's end or the right to invite. */
  me: {} as { guest_expires_at?: string; can_invite?: boolean },
  /** Every request that opens or erases an Account: its path and body. */
  accountRequests: [] as [string, unknown][],
  /** Refuse those with this status and code. */
  accountRefusal: null as { status: number; code: string } | null,
  invitations: [] as { id: string; name: string; state: string; created_at: string; expires_at: string }[],
  password: "correct horse battery",
  settings: { language: "fr", units: "kg", timezone: "Europe/Paris" } as Settings,
  failLoginWith: null as number | null,
  /** Every password request, as [path, body]; refused with this code or status when set. */
  passwordRequests: [] as [string, unknown][],
  passwordRefusal: null as { status: number; code?: string } | null,
  catalog: null as CatalogBody | null,
  catalogOffline: false,
  catalogRequests: [] as (string | null)[],
  /** Every /api/exercises write, in order. */
  exerciseRequests: [] as { method: string; path: string; body: unknown }[],
  failExercisesWith: null as number | null,
  /** What `POST /api/programs/import` answers: a draft, or a refusal code. */
  importDraft: null as ImportDraft | null,
  importRefusal: null as string | null,
  /** Every import upload: its filename, content type and size. */
  importRequests: [] as { filename: string | null; type: string | null; size: number }[],
  /** What `POST /api/hevy/preview` and `/api/hevy/import` answer (#37), or a refusal code. */
  hevyPreview: null as HevyPreview | null,
  hevyResult: null as HevyImportResult | null,
  hevyRefusal: null as { status: number; code: string } | null,
  /** Every Hevy request body, as "preview" or "import" with its JSON. */
  hevyRequests: [] as { path: string; body: unknown }[],
  /** Every export download, as its path under /api. */
  exportRequests: [] as string[],
  /** Answer every export with this status instead. */
  exportFailWith: null as number | null,
  /** Leave out the Content-Disposition header. */
  exportNoName: false,
  reset() {
    this.hevyPreview = null;
    this.hevyResult = null;
    this.hevyRefusal = null;
    this.hevyRequests = [];
    this.exportNoName = false;
    this.exportRequests = [];
    this.exportFailWith = null;
    this.importDraft = null;
    this.importRefusal = null;
    this.importRequests = [];
    fakeSync.reset();
    fakeVideos.reset();
    this.exerciseRequests = [];
    this.failExercisesWith = null;
    this.signedIn = false;
    this.me = {};
    this.accountRequests = [];
    this.accountRefusal = null;
    this.invitations = [];
    this.failLoginWith = null;
    this.passwordRequests = [];
    this.passwordRefusal = null;
    this.catalog = null;
    this.catalogOffline = false;
    this.catalogRequests = [];
    this.settings = { language: "fr", units: "kg", timezone: "Europe/Paris" };
  },
};

/** The fake catalog after a personal write: a new version, so the phone's sync downloads it. */
function catalogRows(): CatalogExercise[] {
  backend.catalog ??= { version: "empty", attribution: null, exercises: [] };
  backend.catalog.version = `${backend.catalog.version}+`;
  return backend.catalog.exercises as CatalogExercise[];
}

async function recordExercise(request: Request, path: string): Promise<Record<string, unknown>> {
  const body = (await request.json()) as Record<string, unknown>;
  backend.exerciseRequests.push({ method: request.method, path, body });
  return body;
}

const refused = () =>
  backend.failExercisesWith
    ? HttpResponse.json({ detail: "refused" }, { status: backend.failExercisesWith })
    : null;

const unauthorized = () => HttpResponse.json({ detail: "Not signed in" }, { status: 401 });

export const server = setupServer(
  ...syncHandlers,
  ...videoHandlers,
  http.post("*/api/auth/login", async ({ request }) => {
    if (backend.failLoginWith) {
      return HttpResponse.json({ detail: "x" }, { status: backend.failLoginWith });
    }
    const body = (await request.json()) as { password?: string };
    if (body.password !== backend.password) {
      return HttpResponse.json({ detail: "Invalid email or password" }, { status: 401 });
    }
    backend.signedIn = true;
    return new HttpResponse(null, { status: 204 });
  }),
  ...["forgot-password", "reset-password", "password"].map((path) =>
    http.post(`*/api/auth/${path}`, async ({ request }) => {
      backend.passwordRequests.push([path, await request.json()]);
      const refusal = backend.passwordRefusal;
      if (refusal) return HttpResponse.json({ detail: { code: refusal.code } }, { status: refusal.status });
      if (path === "reset-password") backend.signedIn = false;
      return new HttpResponse(null, { status: 204 });
    }),
  ),
  http.post("*/api/auth/logout", () => {
    backend.signedIn = false;
    return new HttpResponse(null, { status: 204 });
  }),
  http.get("*/api/auth/me", () =>
    backend.signedIn
      ? HttpResponse.json({ account_id: "a1", email: "me@example.com", athlete_id: "t1", ...backend.me })
      : unauthorized(),
  ),
  ...["auth/guest", "auth/delete-account", "invitations/check", "invitations/join"].map((path) =>
    http.post(`*/api/${path}`, async ({ request }) => {
      backend.accountRequests.push([path, await request.json()]);
      const refusal = backend.accountRefusal;
      if (refusal) return HttpResponse.json({ detail: { code: refusal.code } }, { status: refusal.status });
      if (path === "auth/guest") backend.me = { guest_expires_at: new Date(Date.now() + 86_400_000).toISOString() };
      if (path !== "invitations/check") backend.signedIn = path !== "auth/delete-account";
      return new HttpResponse(null, { status: 204 });
    }),
  ),
  http.get("*/api/invitations", () =>
    HttpResponse.json({ invitations: backend.invitations, left: 10 - backend.invitations.length }),
  ),
  http.post("*/api/invitations", async ({ request }) => {
    const { name } = (await request.json()) as { name: string };
    if (backend.accountRefusal) {
      return HttpResponse.json({ detail: { code: backend.accountRefusal.code } }, { status: backend.accountRefusal.status });
    }
    const made = { id: `i${backend.invitations.length}`, name, state: "waiting", created_at: "2031-01-01T10:00:00Z", expires_at: "2031-01-08T10:00:00Z" };
    backend.invitations.unshift(made);
    return HttpResponse.json({ ...made, token: "secret-token" }, { status: 201 });
  }),
  http.delete("*/api/invitations/:id", ({ params }) => {
    backend.invitations = backend.invitations.filter((i) => i.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
  http.get("*/api/athlete/settings", () =>
    backend.signedIn ? HttpResponse.json(backend.settings) : unauthorized(),
  ),
  http.get("*/api/catalog", ({ request }) => {
    if (backend.catalogOffline) return HttpResponse.error();
    if (!backend.signedIn) return unauthorized();
    const sent = request.headers.get("if-none-match");
    backend.catalogRequests.push(sent);
    const catalog = backend.catalog ?? { version: "empty", attribution: null, exercises: [] };
    const etag = `W/"${catalog.version}"`;
    if (sent === etag) return new HttpResponse(null, { status: 304, headers: { etag } });
    return HttpResponse.json(catalog, { headers: { etag } });
  }),
  http.post("*/api/exercises/match", async ({ request }) => {
    const body = await recordExercise(request, "/exercises/match");
    const names = body.names as string[];
    return HttpResponse.json({
      results: names.map((name) => ({ name, exact: null, candidates: [] })),
    });
  }),
  http.post("*/api/exercises/aliases", async ({ request }) => {
    const body = await recordExercise(request, "/exercises/aliases");
    return refused() ?? HttpResponse.json(body, { status: 201 });
  }),
  http.post("*/api/exercises/:id/merge", async ({ request, params }) => {
    const body = (await recordExercise(request, `/exercises/${String(params.id)}/merge`)) as { into_id: string };
    const failure = refused();
    if (failure) return failure;
    const rows = catalogRows();
    rows.splice(rows.findIndex((e) => e.id === params.id), 1);
    return HttpResponse.json(rows.find((e) => e.id === body.into_id));
  }),
  http.post("*/api/exercises", async ({ request }) => {
    const body = await recordExercise(request, "/exercises");
    const failure = refused();
    if (failure) return failure;
    const rows = catalogRows();
    const created = exercise(`new-${rows.length}`, body.name as string, { custom: true, parent_id: (body.parent_id as string) ?? null });
    rows.push(created);
    return HttpResponse.json(created, { status: 201 });
  }),
  ...(["/programs/template", "/programs/:id/export", "/exports/training"] as const).map((path) =>
    http.get(`*/api${path}`, ({ request, params }) => {
      if (!backend.signedIn) return unauthorized();
      backend.exportRequests.push(new URL(request.url).pathname.replace(/^\/api/, ""));
      if (backend.exportFailWith) return HttpResponse.json({ detail: "x" }, { status: backend.exportFailWith });
      // Like the server: a Program it does not hold (not synced yet) is a 404.
      if (params.id !== undefined && !fakeSync.get("programs", String(params.id))) {
        return HttpResponse.json({ detail: "Not found" }, { status: 404 });
      }
      const name = { "/programs/template": "oritank-modele.xlsx", "/programs/:id/export": "Bloc été.xlsx", "/exports/training": "oritank-journal-2031-01-01.xlsx" }[path];
      const headers: Record<string, string> = { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
      if (!backend.exportNoName) headers["content-disposition"] = `attachment; filename="x.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`;
      return new HttpResponse("PK invented", { headers });
    }),
  ),
  http.post("*/api/programs/import", async ({ request }) => {
    backend.importRequests.push({
      filename: new URL(request.url).searchParams.get("filename"),
      type: request.headers.get("content-type"),
      size: (await request.arrayBuffer()).byteLength,
    });
    if (backend.importRefusal) return HttpResponse.json({ detail: { code: backend.importRefusal } }, { status: 422 });
    return backend.importDraft ? HttpResponse.json(backend.importDraft) : HttpResponse.error();
  }),
  http.post("*/api/hevy/:step", async ({ request, params }) => {
    const step = String(params.step);
    backend.hevyRequests.push({ path: step, body: await request.json() });
    if (backend.hevyRefusal) {
      return HttpResponse.json({ detail: { code: backend.hevyRefusal.code } }, { status: backend.hevyRefusal.status });
    }
    const answer = step === "preview" ? backend.hevyPreview : backend.hevyResult;
    return answer ? HttpResponse.json(answer) : HttpResponse.error();
  }),
  http.patch("*/api/exercises/:id", async ({ request, params }) => {
    const body = await recordExercise(request, `/exercises/${String(params.id)}`);
    const failure = refused();
    if (failure) return failure;
    const rows = catalogRows();
    const row = rows.find((e) => e.id === params.id)!;
    for (const [field, value] of Object.entries(body)) {
      if (value === null) row.overridden = row.overridden.filter((f) => f !== field);
      else Object.assign(row, { [field]: value });
    }
    return HttpResponse.json(row);
  }),
  http.patch("*/api/athlete/settings", async ({ request }) => {
    if (!backend.signedIn) return unauthorized();
    backend.settings = { ...backend.settings, ...((await request.json()) as Partial<Settings>) };
    return HttpResponse.json(backend.settings);
  }),
);
