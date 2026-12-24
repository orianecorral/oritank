import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays } from "../calendar/logic";
import { CATALOG } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { fakeSync } from "../test/fakeSync";
import { renderApp } from "../test/render";
import { backend, server } from "../test/server";
import { localDate } from "../workouts/logic";
import { finishWorkout, startWorkout } from "../workouts/repo";
import { adoptServerKey, connect, eraseMeasures, GARMIN_KEY, type GarminLink, isDue, readLink, refresh, spans } from "./link";

const NOW = new Date("2026-03-20T12:00:00Z");
const LINK: GarminLink = { key: "a-garmin-key", expires_on: "2027-01-01", done_at: null, tried_at: null, refused: false };
const keep = (changes: Partial<GarminLink> = {}) => localDb.meta.put({ key: GARMIN_KEY, value: { ...LINK, ...changes } });

const day = (date: string, values: object = {}) => ({
  id: `day-${date}`,
  day: date,
  sleep_s: 7 * 3600 + 12 * 60,
  deep_s: null,
  light_s: null,
  rem_s: null,
  awake_s: null,
  sleep_score: 81,
  resting_bpm: 52,
  body_battery: 88,
  steps: 9214,
  created_at: "2026-03-20T08:00:00Z",
  updated_at: "2026-03-20T08:00:00Z",
  deleted_at: null,
  ...values,
});

/** What the phone asked our server to fetch, and what it answers. */
let asked: { api_key: string; start: string; end: string }[];
let refusal: { status: number; code: string } | null;
beforeEach(async () => {
  asked = [];
  refusal = null;
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
  server.use(
    http.post("*/api/garmin/sync", async ({ request }) => {
      asked.push((await request.json()) as (typeof asked)[number]);
      if (refusal) return HttpResponse.json({ detail: { code: refusal.code } }, { status: refusal.status });
      fakeSync.write("health_days", day(asked[0]!.end));
      return HttpResponse.json({ nights: 1, hearts: 0 });
    }),
    http.delete("*/api/garmin/data", () => {
      for (const row of fakeSync.rows("health_days")) fakeSync.write("health_days", { ...row, deleted_at: NOW.toISOString() });
      return new HttpResponse(null, { status: 204 });
    }),
  );
});

describe("the spans asked for", () => {
  it("looks back twelve weeks the first time, latest first, without a gap or an overlap", () => {
    expect(spans("2026-03-20", null)).toEqual([
      { start: "2026-02-21", end: "2026-03-20" },
      { start: "2026-01-24", end: "2026-02-20" },
      { start: "2025-12-27", end: "2026-01-23" },
    ]);
  });

  it("then reads the last days again, and no more than twelve weeks after a long absence", () => {
    expect(spans("2026-03-20", "2026-03-19T12:00:00Z")).toEqual([{ start: "2026-03-16", end: "2026-03-20" }]);
    expect(spans("2026-03-20", "2025-01-01T12:00:00Z")).toHaveLength(3);
  });
});

describe("the link", () => {
  it("keeps a key only once Garmin took it", async () => {
    refusal = { status: 400, code: "garmin_refused" };
    expect(await connect(localDb, "a-garmin-key", "2027-01-01", NOW)).toBe("refused");
    expect(await readLink(localDb)).toBeNull();
    refusal = null;
    expect(await connect(localDb, "a-garmin-key", "2027-01-01", NOW)).toBe("done");
    expect(await readLink(localDb)).toEqual(LINK);
  });

  it("brings the measures onto the phone, one refresh at a time", async () => {
    await keep();
    expect(await Promise.all([refresh(localDb, NOW), refresh(localDb, NOW)])).toEqual(["done", "done"]);
    expect(asked).toHaveLength(3);
    expect((await localDb.healthDays.toArray()).map((d) => d.day)).toEqual(["2026-03-20"]);
    expect((await readLink(localDb))?.done_at).toBe(NOW.toISOString());
    expect(await localDb.outbox.count()).toBe(0);
  });

  it("reads the past weeks once more when the link is from before steps", async () => {
    await keep({ done_at: "2026-03-20T10:00:00Z" });
    await refresh(localDb, NOW);
    expect(asked).toHaveLength(3);
    asked = [];
    await refresh(localDb, NOW);
    expect(asked).toMatchObject([{ start: "2026-03-17", end: "2026-03-20" }]);
  });

  it("stops asking once the key is refused, and tries again later when Garmin is only busy", async () => {
    await keep();
    refusal = { status: 503, code: "garmin_busy" };
    expect(await refresh(localDb, NOW)).toBe("busy");
    expect(await readLink(localDb)).toMatchObject({ refused: false, done_at: null });
    refusal = { status: 400, code: "garmin_refused" };
    expect(await refresh(localDb, NOW)).toBe("refused");
    expect((await readLink(localDb))?.refused).toBe(true);
    asked = [];
    expect(await refresh(localDb, NOW)).toBe("refused");
    expect(asked).toEqual([]);
  });

  it("does not come back when it is removed during a refresh", async () => {
    await keep();
    server.use(
      http.post("*/api/garmin/sync", async () => {
        asked.push({ api_key: "", start: "", end: "" });
        await localDb.meta.delete(GARMIN_KEY);
        return HttpResponse.json({ nights: 0, hearts: 0 });
      }),
    );
    expect(await refresh(localDb, NOW)).toBe("off");
    expect(asked).toHaveLength(1);
    expect(await readLink(localDb)).toBeNull();
  });

  it("is due at most once an hour, never with a refused or expired key", () => {
    expect(isDue(null, NOW)).toBe(false);
    expect(isDue(LINK, NOW)).toBe(true);
    expect(isDue({ ...LINK, tried_at: "2026-03-20T11:30:00Z" }, NOW)).toBe(false);
    expect(isDue({ ...LINK, tried_at: "2026-03-20T10:30:00Z" }, NOW)).toBe(true);
    expect(isDue({ ...LINK, refused: true }, NOW)).toBe(false);
    expect(isDue({ ...LINK, expires_on: "2026-03-19" }, NOW)).toBe(false);
  });

  it("uses the server's key when this phone has none that works, and never sends one", async () => {
    let server_key = false;
    server.use(http.get("*/api/garmin/config", () => HttpResponse.json({ server_key })));
    await adoptServerKey(localDb, NOW);
    expect(await readLink(localDb)).toBeNull();
    server_key = true;
    await keep();
    await adoptServerKey(localDb, NOW);
    expect((await readLink(localDb))?.key).toBe("a-garmin-key"); // it works: kept
    await keep({ refused: true });
    await adoptServerKey(localDb, NOW);
    expect(await readLink(localDb)).toMatchObject({ key: null, refused: false });
    expect(await refresh(localDb, NOW)).toBe("done");
    expect(asked).toHaveLength(3);
    expect(asked.every((a) => !("api_key" in a))).toBe(true);
  });

  it("tries a refused server key again an hour later, and forgets it once it is gone", async () => {
    await keep({ key: null, expires_on: null });
    refusal = { status: 400, code: "garmin_refused" };
    expect(await refresh(localDb, NOW)).toBe("refused");
    const link = (await readLink(localDb))!;
    expect(isDue(link, NOW)).toBe(false);
    expect(isDue(link, new Date(NOW.getTime() + 2 * 3_600_000))).toBe(true);
    refusal = null;
    expect(await refresh(localDb, NOW)).toBe("done");
    expect((await readLink(localDb))?.refused).toBe(false);
    refusal = { status: 503, code: "garmin_off" };
    expect(await refresh(localDb, NOW)).toBe("off");
    expect(await readLink(localDb)).toBeNull();
  });

  it("does not bring erased measures back by itself with the server's key", async () => {
    await keep({ key: null, expires_on: null });
    await refresh(localDb, NOW);
    await eraseMeasures(localDb);
    const later = new Date(NOW.getTime() + 2 * 3_600_000);
    expect(isDue(await readLink(localDb), later)).toBe(false);
    asked = [];
    expect(await refresh(localDb, later)).toBe("done"); // asked for by hand
    expect(asked).toHaveLength(3);
    expect(isDue(await readLink(localDb), new Date(later.getTime() + 2 * 3_600_000))).toBe(true);
  });

  it("erases the measures here and online, and keeps them when offline", async () => {
    await keep();
    await refresh(localDb, NOW);
    server.use(http.delete("*/api/garmin/data", () => HttpResponse.error(), { once: true }));
    await expect(eraseMeasures(localDb)).rejects.toThrow();
    expect(await localDb.healthDays.count()).toBe(1);
    await eraseMeasures(localDb);
    expect((await localDb.healthDays.toArray()).filter((d) => d.deleted_at === null)).toEqual([]);
  });
});

describe("Settings", () => {
  it("is offered to the owner only", async () => {
    renderApp("/settings");
    expect(await screen.findByRole("button", { name: "Se déconnecter" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Montre Garmin" })).not.toBeInTheDocument();
  });

  it("says what is stored, connects, then lets the Athlete remove the key and erase", async () => {
    backend.me = { can_invite: true };
    const user = userEvent.setup();
    renderApp("/settings");
    const form = within(await screen.findByRole("form", { name: "Relier ma montre" }));
    expect(form.getByText(/tu acceptes que ton sommeil/)).toBeInTheDocument();
    await user.type(form.getByLabelText("Ta clé Garmin"), " a-garmin-key ");
    refusal = { status: 400, code: "garmin_refused" };
    await user.click(form.getByRole("button", { name: "Relier ma montre" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Garmin refuse cette clé");
    refusal = null;
    await user.selectOptions(form.getByLabelText("Durée choisie chez Garmin"), "30 jours");
    await user.click(form.getByRole("button", { name: "Relier ma montre" }));
    expect(await screen.findByText("C'est à jour.")).toBeInTheDocument();
    expect(asked.at(-1)!.api_key).toBe("a-garmin-key");
    expect((await readLink(localDb))?.expires_on).toBe(addDays(localDate(new Date()), 30));
    expect(screen.getByText(/Dernière mise à jour/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retirer la clé" }));
    expect(await screen.findByRole("form", { name: "Relier ma montre" })).toBeInTheDocument();
    expect(await localDb.healthDays.count()).toBe(1);
    await user.click(screen.getByRole("button", { name: "Effacer les données de la montre" }));
    await user.click(screen.getByRole("button", { name: /Tout effacer/ }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /effacer/i })).not.toBeInTheDocument());
  });

  it("needs no key on the phone when the server has one", async () => {
    backend.me = { can_invite: true };
    server.use(http.get("*/api/garmin/config", () => HttpResponse.json({ server_key: true })));
    renderApp("/settings");
    expect(await screen.findByText(/Ta clé est enregistrée sur le serveur/)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Relier ma montre" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retirer la clé" })).not.toBeInTheDocument();
    await waitFor(() => expect(asked).toHaveLength(3));
  });

  it("asks for a new key when Garmin refuses the old one", async () => {
    backend.me = { can_invite: true };
    await keep({ refused: true });
    renderApp("/settings");
    expect(await screen.findByText(/Garmin refuse cette clé/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Changer de clé" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mettre à jour maintenant" })).not.toBeInTheDocument();
  });
});

describe("the measures in the app", () => {
  it("asks for news when the app opens with a link, and shows last night", async () => {
    await keep({ expires_on: "2999-01-01" });
    renderApp("/workout");
    const today = within(await screen.findByRole("region", { name: "Ta journée" }));
    expect(today.getByRole("link")).toHaveTextContent(/Sommeil 7 h 12 bpm au repos 52 Pas 9.214/);
    expect(today.getByRole("link")).toHaveAttribute("href", "/progress?part=health");
    expect(await today.findByText(/^Montre lue à \d/)).toBeInTheDocument();
  });

  it("shows the usual value next to today's, and never yesterday's as today's", async () => {
    const today = localDate(new Date());
    await localDb.healthDays.bulkPut([day(addDays(today, -1)), day(addDays(today, -2), { sleep_s: 6 * 3600, resting_bpm: 50, steps: 8786 })]);
    renderApp("/workout");
    const mine = within(await screen.findByRole("region", { name: "Ta journée" }));
    expect(mine.getByRole("link")).toHaveTextContent(/Sommeil — moy. 6 h 36 bpm au repos — moy. 51 Pas — moy. 9.000/);
    // The key is on another phone: nothing to refresh here.
    expect(mine.queryByRole("button")).not.toBeInTheDocument();
  });

  it("reads the watch again on request, and says when it did not answer", async () => {
    await localDb.healthDays.put(day(localDate(new Date())));
    const now = new Date().toISOString();
    await keep({ expires_on: "2999-01-01", done_at: now, tried_at: now });
    const user = userEvent.setup();
    renderApp("/workout");
    const button = await screen.findByRole("button", { name: "Actualiser" });
    expect(asked).toHaveLength(0);
    refusal = { status: 503, code: "garmin_busy" };
    await user.click(button);
    expect(await screen.findByText(/Garmin est occupé/)).toBeInTheDocument();
    refusal = { status: 400, code: "garmin_refused" };
    await user.click(await screen.findByRole("button", { name: "Actualiser" }));
    expect(await screen.findByRole("link", { name: /Ta clé Garmin ne marche plus/ })).toHaveAttribute("href", "/settings");
  });

  it("shows nothing without a watch, or once it has been silent for a week", async () => {
    await localDb.healthDays.put(day(addDays(localDate(new Date()), -7)));
    renderApp("/workout");
    expect(await screen.findByText("Aucune pesée enregistrée.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Ta journée" })).not.toBeInTheDocument();
  });

  it("adds a part to Progress, only with a watch", async () => {
    const { unmount } = renderApp("/progress?part=health");
    expect(await screen.findByRole("button", { name: "Force", pressed: true })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Forme" })).not.toBeInTheDocument();
    unmount();
    const today = localDate(new Date());
    await localDb.healthDays.bulkPut([
      day(today, { steps: 300 }),
      day(addDays(today, -1), { sleep_s: 6 * 3600, resting_bpm: 50, steps: 8000 }),
      day(addDays(today, -2), { sleep_s: null, resting_bpm: null, steps: 10_000 }),
      day(addDays(today, -3), { sleep_s: null, resting_bpm: null, steps: undefined }),
    ]);
    renderApp("/progress?part=health");
    const averages = within(await screen.findByRole("region", { name: "En moyenne" }));
    // Today's steps are not over: they stay out of the average.
    expect(averages.getAllByRole("definition").map((d) => d.textContent!.replace(/\s/g, " "))).toEqual(["6 h 36", "51", "9 000"]);
    const rows = screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent!.replace(/\s/g, " ")));
    expect(rows).toEqual([
      ["7 h 12", "52", "300"],
      ["6 h 00", "50", "8 000"],
      ["—", "—", "10 000"],
    ]);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("lists two weeks, then more on request", async () => {
    const today = localDate(new Date());
    await localDb.healthDays.bulkPut(Array.from({ length: 20 }, (_, i) => day(addDays(today, -i))));
    renderApp("/progress?part=health");
    const table = await screen.findByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(15);
    await userEvent.setup().click(screen.getByRole("button", { name: "Afficher plus" }));
    expect(within(table).getAllByRole("row")).toHaveLength(21);
    expect(screen.queryByRole("button", { name: "Afficher plus" })).not.toBeInTheDocument();
  });

  it("shows the heart rate on a finished Workout, with the night before", async () => {
    const started = new Date();
    started.setHours(0, 5, 0, 0);
    const workout = await startWorkout(localDb, started);
    await finishWorkout(localDb, workout.id, new Date(started.getTime() + 3_600_000));
    await localDb.healthDays.put(day(localDate(started)));
    await localDb.workoutHearts.put({
      ...day("x"),
      id: "h1",
      workout_id: workout.id,
      avg_bpm: 118,
      max_bpm: 156,
      samples: [[0, 90], [1800, 156], [3600, 108]],
    } as never);
    renderApp(`/workout/${workout.id}`);
    const card = within(await screen.findByRole("region", { name: "Côté montre" }));
    expect(card.getByText("118 bpm")).toBeInTheDocument();
    expect(card.getByText("156 bpm")).toBeInTheDocument();
    expect(card.getByRole("img", { name: /118 bpm en moyenne, 156 au maximum/ })).toBeInTheDocument();
    expect(card.getByText(/7 h 12 de sommeil/)).toBeInTheDocument();
  });
});
