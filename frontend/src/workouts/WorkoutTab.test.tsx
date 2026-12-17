import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG, SQUAT } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addBlock, addWeighIn, finishWorkout, liveSets, startWorkout, tickSet } from "./repo";
import { localDate } from "./logic";

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});

describe("Workout tab", () => {
  it("nudges for a Weigh-in and records one with a French comma", async () => {
    const user = userEvent.setup();
    renderApp("/workout");
    expect(await screen.findByText("Aucune pesée enregistrée.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Pèse-toi pour des charges totales justes.");
    await user.type(screen.getByLabelText("Poids du corps (kg)"), "72,5");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText(/Dernière pesée : 72,5 kg/)).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    const [row] = await localDb.weighIns.toArray();
    expect([row?.bodyweight_kg, row?.measured_on]).toEqual([72.5, localDate(new Date())]);
    expect(screen.getByLabelText("Poids du corps (kg)")).toHaveValue("");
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
    const field = await screen.findByLabelText("Poids du corps (kg)");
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
    expect(await screen.findByText("Aucune séance pour l'instant.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Commencer une séance vide" }));
    expect(await screen.findByRole("button", { name: "Terminer la séance" })).toBeInTheDocument();
    expect(screen.getByText("Aucun exercice pour l'instant.")).toBeInTheDocument();
    expect(screen.getByText("En cours")).toBeInTheDocument();
    expect(await localDb.workouts.count()).toBe(1);
  });

  it("lists past Workouts newest first with their Exercises", async () => {
    const old = await startWorkout(localDb, new Date("2026-03-01T18:00:00Z"));
    const blk = await addBlock(localDb, old.id, SQUAT.id, new Date());
    const [first] = await liveSets(localDb, blk.id);
    await tickSet(localDb, first!.id, "external", new Date());
    await finishWorkout(localDb, old.id, new Date());
    const unknown = await startWorkout(localDb, new Date("2026-03-03T18:00:00Z"));
    await addBlock(localDb, unknown.id, "gone", new Date());
    await startWorkout(localDb, new Date("2026-03-05T18:00:00Z"));
    renderApp("/workout");
    const list = await screen.findByRole("list", { name: "Séances passées" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Aucun exercice pour l'instant.");
    expect(items[0]).toHaveTextContent("En cours");
    expect(items[1]).toHaveTextContent("Exercice inconnu");
    expect(items[2]).toHaveTextContent("Squat");
    expect(items[2]).toHaveTextContent("1 série faite");
    expect(items[2]).not.toHaveTextContent("En cours");
    await waitFor(() => expect(within(items[2]!).getByRole("link")).toHaveAttribute("href", `/workout/${old.id}`));
  });
});
