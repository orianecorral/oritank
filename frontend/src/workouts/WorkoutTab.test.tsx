import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addWeighIn, startWorkout } from "./repo";
import { LAST_SYNC_META_KEY } from "../sync/sync";
import { localDate } from "./logic";

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});

describe("Workout tab", () => {
  it("says there is no Program and links to the list, without listing past Workouts", async () => {
    await localDb.meta.put({ key: LAST_SYNC_META_KEY, value: "2026-03-01T00:00:00Z" });
    await startWorkout(localDb, new Date("2026-03-01T18:00:00Z"));
    renderApp("/workout");
    expect(await screen.findByRole("link", { name: "En choisir un" })).toHaveAttribute("href", "/program/list");
    expect(screen.queryByRole("list", { name: "Séances passées" })).not.toBeInTheDocument();
  });

  it("nudges for a Weigh-in and records one with a French comma", async () => {
    const user = userEvent.setup();
    renderApp("/workout");
    expect(await screen.findByText("Aucune pesée enregistrée.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Pèse-toi pour des charges totales justes.");
    await user.click(screen.getByRole("button", { name: "Me peser" }));
    await user.type(screen.getByLabelText("Poids du corps (kg)"), "72,5");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText(/Dernière pesée : 72,5 kg/)).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    const [row] = await localDb.weighIns.toArray();
    expect([row?.bodyweight_kg, row?.measured_on]).toEqual([72.5, localDate(new Date())]);
    expect(screen.queryByLabelText("Poids du corps (kg)")).not.toBeInTheDocument();
  });

  it("nudges again when the latest Weigh-in is older than 7 days", async () => {
    await addWeighIn(localDb, 70, "2020-01-01", new Date());
    renderApp("/workout");
    expect(await screen.findByText(/70 kg/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("refuses a Weigh-in that is not a weight", async () => {
    const user = userEvent.setup();
    renderApp("/workout");
    await user.click(await screen.findByRole("button", { name: "Me peser" }));
    const field = screen.getByLabelText("Poids du corps (kg)");
    for (const bad of ["abc", "0"]) {
      await user.clear(field);
      await user.type(field, bad);
      await user.click(screen.getByRole("button", { name: "Enregistrer" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("72,5");
    }
    await user.clear(field);
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(await localDb.weighIns.count()).toBe(0);
  });

  it("starts an empty Workout and opens it", async () => {
    const user = userEvent.setup();
    renderApp("/workout");
    await user.click(await screen.findByRole("button", { name: "Séance libre" }));
    expect(await screen.findByRole("button", { name: "Terminer la séance" })).toBeInTheDocument();
    expect(screen.getByText("Aucun exercice pour l'instant.")).toBeInTheDocument();
    expect(screen.getByText("En cours")).toBeInTheDocument();
    expect(await localDb.workouts.count()).toBe(1);
  });
});
