import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG, CURL, SQUAT } from "../catalog/fixtures";
import { longDay } from "../calendar/text";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addBlock, finishWorkout, liveSets, startWorkout, tickSet, workoutSummaries } from "./repo";

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});

/** A Workout of one Exercise, at noon UTC so its day never depends on the time zone. */
async function past(day: string, exercise = SQUAT.id, more: Record<string, unknown> = {}) {
  const w = await startWorkout(localDb, new Date(`${day}T12:00:00Z`));
  await addBlock(localDb, w.id, exercise, new Date());
  await localDb.workouts.update(w.id, more);
  return w;
}
const rows = async () => within(await screen.findByRole("list", { name: "Séances passées" })).getAllByRole("listitem");

describe("History tab", () => {
  it("says when nothing was logged, and leads to the notes and the Hevy import", async () => {
    renderApp("/history");
    expect(await screen.findByText("Aucune séance pour l'instant.")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Mes notes" })).toHaveAttribute("href", "/workout/notes");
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
    renderApp("/history");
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

  it("shows one month, skips the empty ones, and narrows to a day", async () => {
    const user = userEvent.setup();
    await past("2026-01-14", CURL.id);
    await past("2026-03-03");
    await past("2026-03-05");
    renderApp("/history");
    expect(await screen.findByRole("heading", { name: "mars 2026" })).toBeInTheDocument();
    expect(await rows()).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Mois suivant" })).toBeDisabled();

    const day = screen.getByRole("button", { name: `${longDay("2026-03-03", "fr")} : 1 séance` });
    await user.click(day);
    expect(await rows()).toHaveLength(1);
    await user.click(day);
    expect(await rows()).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Mois précédent" }));
    expect(await screen.findByRole("heading", { name: "janvier 2026" })).toBeInTheDocument();
    expect(await rows()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Mois précédent" })).toBeDisabled();
  });

  it("comes back from a Workout to the month it was opened from", async () => {
    const user = userEvent.setup();
    await past("2026-01-14");
    await past("2026-03-03");
    renderApp("/history");
    await user.click(await screen.findByRole("button", { name: "Mois précédent" }));
    await user.click(within((await rows())[0]!).getByRole("link"));
    await user.click(await screen.findByRole("link", { name: "← Aujourd'hui" }));
    expect(await screen.findByRole("heading", { name: "janvier 2026" })).toBeInTheDocument();
  });

  it("filters by kind", async () => {
    const user = userEvent.setup();
    await past("2026-03-03");
    await past("2026-03-05", CURL.id, { session_id: "s1" });
    await past("2026-02-01", SQUAT.id, { ruleset: "fnsl", competition_name: "Open de test" });
    renderApp("/history");
    await user.click(await screen.findByRole("button", { name: "Programme" }));
    expect(await rows()).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Compétitions" }));
    expect(await screen.findByRole("heading", { name: "février 2026" })).toBeInTheDocument();
    expect((await rows())[0]).toHaveTextContent("Open de test");
    await user.click(screen.getByRole("button", { name: "Toutes" }));
    expect(await rows()).toHaveLength(2);
  });

  it("searches every month by Exercise, note or Competition, without accents", async () => {
    const user = userEvent.setup();
    await past("2025-06-10", CURL.id, { note: "Épaule gênée" });
    await past("2026-03-03");
    renderApp("/history");
    const search = await screen.findByRole("searchbox");
    await user.type(search, "epaule");
    expect(await screen.findByText("1 séance trouvée")).toBeInTheDocument();
    expect((await rows())[0]).toHaveTextContent("Épaule gênée");
    await user.clear(search);
    await user.type(search, "zzz");
    await waitFor(() => expect(screen.queryByRole("list", { name: "Séances passées" })).not.toBeInTheDocument());
    await user.clear(search);
    expect(await screen.findByRole("heading", { name: "mars 2026" })).toBeInTheDocument();
  });

  it("leaves deleted Workouts, Exercises and unticked sets out of the summaries", async () => {
    const kept = await past("2026-03-03");
    const gone = await past("2026-03-04");
    await localDb.workouts.update(gone.id, { deleted_at: "2026-03-05T00:00:00Z" });
    const removed = await addBlock(localDb, kept.id, CURL.id, new Date());
    await localDb.workoutBlocks.update(removed.id, { deleted_at: "2026-03-05T00:00:00Z" });
    const list = await workoutSummaries(localDb);
    expect(list.map((s) => [s.workout.id, s.exerciseIds, s.doneSets])).toEqual([[kept.id, [SQUAT.id], 0]]);
  });
});
