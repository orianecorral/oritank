import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays } from "../calendar/logic";
import { CATALOG } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { syncNow } from "../sync/sync";
import { fakeSync } from "../test/fakeSync";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { localDate } from "../workouts/logic";
import { finishWorkout, startWorkout } from "../workouts/repo";
import { deletePeriods, isCycleOn, listPeriods, savePeriod, setCycleOn } from "./repo";

const today = localDate(new Date());
const ago = (n: number) => addDays(today, -n);

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});

describe("the menstrual cycle", () => {
  it("is nowhere until it is turned on in Settings, which says what is stored", async () => {
    const user = userEvent.setup();
    const { unmount } = renderApp("/workout");
    expect(await screen.findByText("Aucune pesée enregistrée.")).toBeInTheDocument();
    expect(screen.queryByText("Cycle menstruel")).not.toBeInTheDocument();
    unmount();
    renderApp("/settings");
    const setting = within(await screen.findByRole("region", { name: "Cycle menstruel" }));
    expect(setting.getByText(/tu acceptes que les dates que tu notes soient enregistrées/)).toBeInTheDocument();
    await user.click(setting.getByRole("button", { name: "Activer" }));
    await user.click(await setting.findByRole("link", { name: "Ouvrir mon cycle" }));
    expect(await screen.findByText("Note le premier jour de tes dernières règles.")).toBeInTheDocument();
  });

  it("notes a start, then its end, and syncs them", async () => {
    await setCycleOn(localDb, true);
    const user = userEvent.setup();
    renderApp("/cycle");
    fireEvent.change(await screen.findByLabelText("Premier jour"), { target: { value: ago(3) } });
    await user.click(screen.getByRole("button", { name: "Noter le début des règles" }));
    fireEvent.change(await screen.findByLabelText("Dernier jour"), { target: { value: today } });
    await user.click(screen.getByRole("button", { name: "Noter la fin des règles" }));
    expect(await screen.findByRole("button", { name: "Noter le début des règles" })).toBeInTheDocument();
    expect(await listPeriods(localDb)).toMatchObject([{ start_on: ago(3), end_on: today }]);
    await syncNow(localDb);
    expect(fakeSync.rows("periods")).toMatchObject([{ start_on: ago(3), end_on: today }]);
  });

  it("takes a whole history in one go, and refuses the same period twice", async () => {
    await setCycleOn(localDb, true);
    const user = userEvent.setup();
    renderApp("/cycle");
    await user.click(await screen.findByRole("button", { name: "Ajouter des règles passées" }));
    const sheet = within(screen.getByRole("dialog"));
    async function add(start: string) {
      fireEvent.change(sheet.getByLabelText("Premier jour"), { target: { value: start } });
      await user.click(sheet.getByRole("button", { name: "Ajouter" }));
    }
    for (const [i, n] of [67, 39, 11].entries()) {
      await add(ago(n));
      expect(await sheet.findByRole("status")).toBeInTheDocument();
      await waitFor(async () => expect(await listPeriods(localDb)).toHaveLength(i + 1));
    }
    await add(ago(12));
    expect(await sheet.findByRole("alert")).toHaveTextContent("déjà notées");
    await user.click(sheet.getByRole("button", { name: "Fermer" }));
    expect(screen.getByText("12")).toBeInTheDocument();
    expect(screen.getByText("sur 28 en moyenne")).toBeInTheDocument();
    expect(screen.getAllByText("cycle de 28 jours")).toHaveLength(2);
    expect(screen.getByText(/pas un moyen de contraception/)).toBeInTheDocument();
  });

  it("adds a pasted list after showing what it understood", async () => {
    await setCycleOn(localDb, true);
    const user = userEvent.setup();
    renderApp("/cycle");
    await user.click(await screen.findByRole("button", { name: "Coller une liste" }));
    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByRole("button", { name: "Ajouter" })).toBeDisabled();
    const box = sheet.getByLabelText("Liste de dates");
    fireEvent.change(box, { target: { value: "rien ici" } });
    expect(sheet.getByRole("alert")).toHaveTextContent("Aucune date");
    fireEvent.change(box, { target: { value: [70, 40, 5].map((n) => `${ago(n)} - ${ago(n - 4)}`).join("\n") } });
    expect(within(sheet.getByRole("list", { name: "Dates comprises" })).getAllByRole("listitem")).toHaveLength(3);
    await user.click(sheet.getByRole("button", { name: "Ajouter ces 3 dates" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await listPeriods(localDb)).toHaveLength(3);
    // 30 then 35 days: a range, not one date.
    expect(screen.getByText(/^Prochaines règles entre le/)).toBeInTheDocument();
    await syncNow(localDb);
    expect(fakeSync.rows("periods")).toHaveLength(3);
  });

  it("shows the day on Today and on a finished Workout", async () => {
    await savePeriod(localDb, { start_on: ago(4), end_on: null }, new Date());
    const { unmount } = renderApp("/workout");
    const row = await screen.findByRole("link", { name: /Cycle menstruel/ });
    expect(row).toHaveTextContent("Jour 5 du cycle");
    expect(row).toHaveAttribute("href", "/cycle");
    unmount();
    const workout = await startWorkout(localDb, new Date(`${ago(3)}T12:00:00`));
    await finishWorkout(localDb, workout.id, new Date(`${ago(3)}T13:00:00`));
    renderApp(`/workout/${workout.id}`);
    expect(await screen.findByText("Jour 2 du cycle")).toBeInTheDocument();
  });

  it("corrects and deletes one", async () => {
    await savePeriod(localDb, { start_on: ago(40), end_on: null }, new Date());
    const user = userEvent.setup();
    renderApp("/cycle");
    const past = within(await screen.findByRole("region", { name: "Règles notées" }));
    await user.click(past.getAllByRole("button")[0]!);
    fireEvent.change(screen.getByLabelText("Dernier jour (facultatif)"), { target: { value: ago(36) } });
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(async () => expect(await listPeriods(localDb)).toMatchObject([{ end_on: ago(36) }]));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Enregistrer" })).toBeNull()); // the sheet has closed
    await user.click(past.getAllByRole("button")[0]!);
    await user.click(screen.getByRole("button", { name: "Supprimer ces règles" }));
    await user.click(screen.getByRole("button", { name: /^Supprimer.\?$/ }));
    await waitFor(async () => expect(await listPeriods(localDb)).toEqual([]));
  });

  it("erases everything, dates included, here and online", async () => {
    await savePeriod(localDb, { start_on: ago(40), end_on: ago(36) }, new Date());
    await savePeriod(localDb, { start_on: ago(12), end_on: null }, new Date());
    await syncNow(localDb);
    expect(await isCycleOn(localDb)).toBe(true);
    const user = userEvent.setup();
    renderApp("/settings");
    await user.click(await screen.findByRole("button", { name: "Effacer mon cycle" }));
    await user.click(screen.getByRole("button", { name: /Tout effacer/ }));
    expect(await screen.findByRole("button", { name: "Activer" })).toBeInTheDocument();
    expect((await localDb.periods.toArray()).every((p) => p.start_on === "" || p.start_on == null)).toBe(true);
    await syncNow(localDb);
    expect(fakeSync.rows("periods").every((r) => r.deleted_at !== null)).toBe(true);
  });

  it("can be hidden without losing anything", async () => {
    await savePeriod(localDb, { start_on: ago(12), end_on: null }, new Date());
    await setCycleOn(localDb, false);
    renderApp("/workout");
    expect(await screen.findByText("Aucune pesée enregistrée.")).toBeInTheDocument();
    expect(screen.queryByText("Cycle menstruel")).not.toBeInTheDocument();
    await deletePeriods(localDb, new Date());
    expect(await isCycleOn(localDb)).toBe(false);
  });
});
