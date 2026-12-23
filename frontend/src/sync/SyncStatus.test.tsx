import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ME_META_KEY } from "../auth/useMe";
import { CATALOG } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { fakeSync } from "../test/fakeSync";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addWeighIn, startWorkout } from "../workouts/repo";
import { STALE_MS } from "./outbox";

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});
afterEach(() => {
  fakeSync.holding = false;
  fakeSync.release();
  vi.restoreAllMocks();
});

const offline = () => vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

describe("sync icon", () => {
  it("says everything is synced once the app-open sync has sent the outbox", async () => {
    const w = await startWorkout(localDb, new Date());
    renderApp("/workout");
    // The first app-open sync takes most of a second under a loaded suite: wait longer for it.
    expect(await screen.findByRole("button", { name: "Tout est synchronisé" }, { timeout: 5000 })).toBeInTheDocument();
    expect(fakeSync.get("workouts", w.id)).toBeDefined();
  });

  it("counts waiting changes while offline, then syncs on reconnect", async () => {
    const spy = offline();
    await startWorkout(localDb, new Date());
    await addWeighIn(localDb, 80, "2026-03-02", new Date());
    renderApp("/workout");
    const badge = await screen.findByRole("button", { name: "2 modifications en attente de synchronisation" });
    expect(badge).toHaveTextContent("2");
    spy.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    expect(await screen.findByRole("button", { name: "Tout est synchronisé" })).toBeInTheDocument();
    expect(fakeSync.rows("weigh_ins")).toHaveLength(1);
  });

  it("turns into a warning after 24 h unsynced", async () => {
    offline();
    await startWorkout(localDb, new Date(Date.now() - STALE_MS - 60_000));
    renderApp("/workout");
    const badge = await screen.findByRole("button", {
      name: "1 modification non synchronisée depuis plus de 24 h",
    });
    expect(badge).toHaveClass("text-danger");
  });

  it("tapping it syncs now", async () => {
    const spy = offline();
    await startWorkout(localDb, new Date());
    renderApp("/workout");
    const badge = await screen.findByRole("button", { name: "1 modification en attente de synchronisation" });
    spy.mockReturnValue(true);
    await userEvent.setup().click(badge);
    expect(await screen.findByRole("button", { name: "Tout est synchronisé" })).toBeInTheDocument();
  });

  it("tries again by itself when the network looks there but answers nothing", async () => {
    await startWorkout(localDb, new Date());
    const real = globalThis.fetch;
    let dead = true;
    const fetching = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
      dead && String(input instanceof Request ? input.url : input).includes("/workouts/") ? Promise.reject(new TypeError("Failed to fetch")) : real(input, init),
    );
    renderApp("/workout");
    expect(await screen.findByRole("button", { name: "1 modification en attente de synchronisation" })).toBeInTheDocument();
    await waitFor(() => expect(fetching.mock.calls.some(([url]) => String(url).includes("/workouts/"))).toBe(true));
    dead = false;
    expect(await screen.findByRole("button", { name: "Tout est synchronisé" }, { timeout: 8000 })).toBeInTheDocument();
  }, 15_000);

  it("shows rows another device logged after a pull", async () => {
    fakeSync.write("weigh_ins", {
      id: "desk",
      created_at: "2026-03-01T08:00:00Z",
      updated_at: "2026-03-01T08:00:00Z",
      deleted_at: null,
      measured_on: "2099-01-01",
      bodyweight_kg: 77.5,
    });
    renderApp("/workout");
    expect(await screen.findByText(/77,5 kg/)).toBeInTheDocument();
  });
});

describe("logging never waits on the network", () => {
  it("records a Weigh-in while every sync request hangs", async () => {
    fakeSync.holding = true;
    const user = userEvent.setup();
    renderApp("/workout");
    await user.click(await screen.findByRole("button", { name: "Me peser" }));
    await user.type(screen.getByLabelText("Poids du corps (kg)"), "72,5");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText(/Dernière pesée : 72,5 kg/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "1 modification en attente de synchronisation" })).toBeInTheDocument();
    expect(fakeSync.held.length).toBeGreaterThan(0);
  });
});

describe("signing out", () => {
  it("signs out at once when everything is synced", async () => {
    renderApp("/settings");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Se déconnecter" }));
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
  });

  it("sends waiting changes first when it can, then signs out", async () => {
    const w = await startWorkout(localDb, new Date());
    renderApp("/settings");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Se déconnecter" }));
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
    expect(fakeSync.get("workouts", w.id)).toBeDefined();
  });

  it("asks before erasing unsynced changes, and can be cancelled", async () => {
    offline();
    await startWorkout(localDb, new Date());
    await addWeighIn(localDb, 80, "2026-03-02", new Date());
    const user = userEvent.setup();
    renderApp("/settings");
    await user.click(await screen.findByRole("button", { name: "Se déconnecter" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "2 modifications ne sont pas encore sur le serveur. Se déconnecter les effacera de ce téléphone.",
    );
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(backend.signedIn).toBe(true);
    expect(await localDb.outbox.count()).toBe(2);

    await user.click(screen.getByRole("button", { name: "Se déconnecter" }));
    await user.click(await screen.findByRole("button", { name: "Se déconnecter quand même" }));
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
    await waitFor(async () => expect(await localDb.outbox.count()).toBe(0));
    expect(await localDb.meta.get(ME_META_KEY)).toBeUndefined();
  });
});
