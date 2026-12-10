import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";

export type Settings = { language: string; units: string; timezone: string };

/** In-memory fake of the backend, reset before each test. */
export const backend = {
  signedIn: false,
  password: "correct horse battery",
  settings: { language: "fr", units: "kg", timezone: "Europe/Paris" } as Settings,
  failLoginWith: null as number | null,
  reset() {
    this.signedIn = false;
    this.failLoginWith = null;
    this.settings = { language: "fr", units: "kg", timezone: "Europe/Paris" };
  },
};

const unauthorized = () => HttpResponse.json({ detail: "Not signed in" }, { status: 401 });

export const server = setupServer(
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
  http.post("*/api/auth/logout", () => {
    backend.signedIn = false;
    return new HttpResponse(null, { status: 204 });
  }),
  http.get("*/api/auth/me", () =>
    backend.signedIn
      ? HttpResponse.json({ account_id: "a1", email: "me@example.com", athlete_id: "t1" })
      : unauthorized(),
  ),
  http.get("*/api/athlete/settings", () =>
    backend.signedIn ? HttpResponse.json(backend.settings) : unauthorized(),
  ),
  http.patch("*/api/athlete/settings", async ({ request }) => {
    if (!backend.signedIn) return unauthorized();
    backend.settings = { ...backend.settings, ...((await request.json()) as Partial<Settings>) };
    return HttpResponse.json(backend.settings);
  }),
);
