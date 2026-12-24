import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { forgetAccount } from "../auth/useMe";
import { localDb } from "../db/local";
import i18n from "../i18n";
import { LAST_SYNC_META_KEY } from "../sync/sync";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { startWorkout } from "../workouts/repo";
import { STEPS, stepOf, TOUR_KEY, tourPath } from "./steps";

beforeEach(async () => {
  backend.signedIn = true;
  await localDb.meta.put({ key: LAST_SYNC_META_KEY, value: "2026-03-01T00:00:00Z" });
});
const offer = () => screen.queryByRole("region", { name: "Bienvenue" });

describe("the welcome on the Workout tab", () => {
  it("leads someone new through every tab, then does not come back", async () => {
    const user = userEvent.setup();
    renderApp("/workout");
    await user.click(await screen.findByRole("link", { name: "Faire la visite (1 min)" }));
    for (const [i, title] of ["Aujourd'hui", "Mode salle", "Programme", "Historique", "Progrès", "Même sans réseau"].entries()) {
      const card = await screen.findByRole("dialog", { name: title });
      expect(card).toHaveTextContent(`${i + 1} sur 6`);
      expect(within(card).getByRole("heading")).toHaveFocus();
      await user.click(within(card).getByRole("button", { name: i === 5 ? "C'est parti" : "Suivant" }));
    }
    expect(await screen.findByRole("button", { name: "Séance libre" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(offer()).not.toBeInTheDocument());
    expect((await localDb.meta.get(TOUR_KEY))?.value).toBe(true);
    // It only shows things.
    expect([await localDb.workouts.count(), await localDb.programs.count(), await localDb.outbox.count()]).toEqual([0, 0, 0]);
  });

  it("goes back a step, and leaves at any time", async () => {
    const user = userEvent.setup();
    renderApp(tourPath(2));
    await user.click(await screen.findByRole("button", { name: "Précédent" }));
    expect(await screen.findByRole("dialog", { name: "Mode salle" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Quitter la visite" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(offer()).not.toBeInTheDocument();
  });

  it("can be declined, and waits for the next Account on this phone", async () => {
    const user = userEvent.setup();
    renderApp("/workout");
    await user.click(await screen.findByRole("button", { name: "Non merci" }));
    expect(offer()).not.toBeInTheDocument();
    await waitFor(async () => expect(await localDb.meta.get(TOUR_KEY)).toBeDefined());
    await forgetAccount(localDb);
    expect(await localDb.meta.get(TOUR_KEY)).toBeUndefined();
  });

  it("is not for an Athlete who already logs", async () => {
    await startWorkout(localDb, new Date());
    renderApp("/workout");
    expect(await screen.findByText(/Pas de programme en cours/)).toBeInTheDocument();
    expect(offer()).not.toBeInTheDocument();
  });

  it("offers it to a guest although the demo is filled", async () => {
    backend.me = { guest_expires_at: new Date(Date.now() + 3_600_000).toISOString() };
    await startWorkout(localDb, new Date());
    renderApp("/workout");
    expect(await screen.findByText(/Cette démo est déjà remplie/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Choisir un programme" })).not.toBeInTheDocument();
  });
});

it("is in the settings for good", async () => {
  renderApp("/settings");
  expect(await screen.findByRole("link", { name: "Revoir la visite guidée" })).toHaveAttribute("href", "/workout?tour=1");
});

it("only answers to a step on its own page, and has its texts in both languages", () => {
  expect(stepOf("/program", "?tour=3")).toBe(2);
  for (const search of ["", "?tour=0", "?tour=1", "?tour=99", "?tour=x"]) expect(stepOf("/program", search)).toBeNull();
  for (const lng of ["fr", "en"]) {
    for (const { id } of STEPS) for (const part of ["title", "text"]) expect(i18n.exists(`tour.${id}.${part}`, { lng, fallbackLng: [] })).toBe(true);
  }
});
