import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG, CURL, SQUAT, WEIGHTED_PULL, exercise } from "../catalog/fixtures";
import { localDb } from "../db/local";
import i18n from "../i18n";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addBlock, addWeighIn, liveSets, startWorkout, tickSet, updateSet } from "./repo";

const PLANK = exercise("pl", "Plank", { load_kind: "timed" });
const ASSISTED = exercise("ap", "Assisted pull-up", { load_kind: "assisted" });
const DIP = exercise("bd", "Bar dip", { load_kind: "bodyweight" });
const PICTURED = exercise("pi", "Pictured row", {
  media: [
    {
      kind: "image",
      provider: "wger",
      url: "https://wger.de/media/exercise-images/1/row.png",
      thumb_url: null,
      licence: "CC-BY-SA-4.0",
      licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
      author: "Invented Author",
      source_url: "https://wger.de/en/exercise/1/view-base",
    },
  ],
});
const ALL = [...CATALOG, PLANK, ASSISTED, DIP, PICTURED];

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: ALL };
  await localDb.catalogExercises.bulkPut(ALL);
});

async function openWorkout(...exerciseIds: string[]) {
  const workout = await startWorkout(localDb, new Date());
  const blocks = [];
  for (const id of exerciseIds) blocks.push(await addBlock(localDb, workout.id, id, new Date()));
  renderApp(`/workout/${workout.id}`);
  return { workout, blocks };
}

const table = (name: string) => screen.findByRole("table", { name: `Carnet de ${name}` });
const rows = (t: HTMLElement) => within(t).getAllByRole("row").slice(1);

describe("Workout screen", () => {
  it("shows the credited Schema beside the open block's logbook, linking to the Sheet", async () => {
    await openWorkout(PICTURED.id);
    await table("Pictured row");
    const link = await screen.findByRole("link", { name: "Ouvrir la fiche de Pictured row" });
    expect(link).toHaveAttribute("href", `/exercises/${PICTURED.id}`);
    expect(link).toHaveTextContent("Invented Author");
  });

  it("shows no Schema when the Exercise has no media", async () => {
    await openWorkout(SQUAT.id);
    await table("Squat");
    expect(screen.queryByRole("link", { name: /Ouvrir la fiche/ })).not.toBeInTheDocument();
  });

  it("adds an Exercise from the offline catalog and logs a set", async () => {
    const user = userEvent.setup();
    const { workout } = await openWorkout();
    await user.type(await screen.findByRole("searchbox"), "squat");
    const results = await screen.findByRole("list", { name: "Résultats" });
    await user.click(within(results).getAllByRole("button")[0]!);
    const logbook = await table("Squat");
    expect(rows(logbook)).toHaveLength(3);
    expect(screen.getByRole("searchbox")).toHaveValue("");

    await user.type(screen.getByLabelText("Charge série 1"), "102,5");
    await user.type(screen.getByLabelText("Reps série 1"), "5");
    await user.selectOptions(screen.getByLabelText("RPE série 1"), "8.5");
    await user.click(screen.getByLabelText("Série 1 faite"));
    await waitFor(() => expect(screen.getByLabelText("Série 1 faite")).toHaveAttribute("aria-pressed", "true"));

    const [block] = await localDb.workoutBlocks.where("workout_id").equals(workout.id).toArray();
    const [first] = await liveSets(localDb, block!.id);
    expect(first).toMatchObject({ load_kg: 102.5, reps: 5, rpe: 8.5, bodyweight_kg: null });
    expect(first?.done_at).not.toBeNull();
  });

  it("marks invalid entries and does not save them", async () => {
    const user = userEvent.setup();
    const { blocks } = await openWorkout(SQUAT.id);
    await table("Squat");
    const reps = screen.getByLabelText("Reps série 1");
    await user.type(reps, "2.5");
    expect(reps).toHaveAttribute("aria-invalid", "true");
    await user.clear(reps);
    expect(reps).toHaveAttribute("aria-invalid", "false");
    await user.selectOptions(screen.getByLabelText("RPE série 1"), "8");
    await user.selectOptions(screen.getByLabelText("RPE série 1"), "");
    await waitFor(async () => expect((await liveSets(localDb, blocks[0]!.id))[0]?.reps).toBeNull());
    expect((await liveSets(localDb, blocks[0]!.id))[0]?.rpe).toBeNull();
  });

  it("shows added kg and the total for weighted sets, and snapshots the bodyweight", async () => {
    const user = userEvent.setup();
    await addWeighIn(localDb, 72.5, "2026-03-01", new Date());
    const { blocks } = await openWorkout(WEIGHTED_PULL.id);
    const logbook = await table("Weighted pull-up");
    expect(within(logbook).getByRole("columnheader", { name: "+kg" })).toBeInTheDocument();
    expect(await screen.findByText(/PDC 72,5 kg/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Charge série 1"), "20");
    expect(await screen.findByText("92,5 kg au total")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Série 1 faite"));
    await waitFor(async () => expect((await liveSets(localDb, blocks[0]!.id))[0]?.bodyweight_kg).toBe(72.5));
  });

  it("finishing a block closes it to chips and opens the next", async () => {
    const user = userEvent.setup();
    const { blocks } = await openWorkout(SQUAT.id, CURL.id);
    await table("Squat");
    expect(screen.queryByRole("table", { name: "Carnet de dumbbell curl" })).not.toBeInTheDocument();
    const [, second] = await liveSets(localDb, blocks[0]!.id);
    await updateSet(localDb, second!.id, { load_kg: 100, reps: 5, uncounted: true }, new Date());
    for (const n of [1, 2, 3]) await user.click(screen.getByLabelText(`Série ${n} faite`));
    await table("dumbbell curl");
    expect(screen.queryByRole("table", { name: "Carnet de Squat" })).not.toBeInTheDocument();
    const chips = within(screen.getByRole("list", { name: "Séries de Squat" })).getAllByRole("listitem");
    expect(chips).toHaveLength(3);
    expect(chips[1]).toHaveTextContent("2 · 100 × 5");
    expect(chips[1]?.className).toMatch(/line-through/);
    expect(chips[0]?.className).not.toMatch(/line-through/);
  });

  it("opens, closes and reopens blocks from their headers", async () => {
    const user = userEvent.setup();
    await openWorkout(SQUAT.id, CURL.id);
    await table("Squat");
    await user.click(screen.getByRole("button", { name: /dumbbell curl/ }));
    await table("dumbbell curl");
    expect(screen.queryByRole("table", { name: "Carnet de Squat" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /dumbbell curl/ }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("unticking a set keeps the block open", async () => {
    const user = userEvent.setup();
    await openWorkout(SQUAT.id);
    await table("Squat");
    await user.click(screen.getByLabelText("Série 1 faite"));
    await user.click(screen.getByLabelText("Série 1 faite"));
    await waitFor(() => expect(screen.getByLabelText("Série 1 faite")).toHaveAttribute("aria-pressed", "false"));
    expect(screen.getByRole("table", { name: "Carnet de Squat" })).toBeInTheDocument();
  });

  it("shows the same set from the last time", async () => {
    const before = await startWorkout(localDb, new Date(Date.now() - 86_400_000));
    const blk = await addBlock(localDb, before.id, SQUAT.id, new Date());
    const [first, second] = await liveSets(localDb, blk.id);
    await updateSet(localDb, first!.id, { load_kg: 100, reps: 5 }, new Date());
    await updateSet(localDb, second!.id, { load_kg: 102.5, reps: 4, rpe: 9 }, new Date());
    for (const s of [first!, second!]) await tickSet(localDb, s.id, "external", new Date());
    await openWorkout(SQUAT.id);
    await table("Squat");
    // Shown greyed inside the empty fields, so the row fits a phone.
    await waitFor(() => expect(screen.getByLabelText("Charge série 1")).toHaveAttribute("placeholder", "100"));
    expect(screen.getByLabelText("Reps série 1")).toHaveAttribute("placeholder", "5");
    expect(screen.getByLabelText("Charge série 2")).toHaveAttribute("placeholder", "102,5");
    expect(screen.getByLabelText("Reps série 2")).toHaveAttribute("placeholder", "4");
    expect(screen.getByLabelText("Charge série 3")).not.toHaveAttribute("placeholder");
  });

  it("adds and deletes sets, cycles the set type and logs per side", async () => {
    const user = userEvent.setup();
    const { blocks } = await openWorkout(SQUAT.id);
    const logbook = await table("Squat");
    await user.click(screen.getByRole("button", { name: "+ Série" }));
    await waitFor(() => expect(rows(logbook)).toHaveLength(4));
    await user.click(screen.getByLabelText("Supprimer la série 4"));
    await waitFor(() => expect(rows(logbook)).toHaveLength(3));

    const type = screen.getByRole("button", { name: /Série 1, travail/ });
    await user.click(type);
    await waitFor(() => expect(screen.getByRole("button", { name: /Série É1, échauffement/ })).toHaveTextContent("É"));
    await user.click(screen.getByRole("button", { name: /Série É1, échauffement/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Série 1, AMRAP/ })).toHaveTextContent("AMRAP"));

    await user.click(screen.getByLabelText("Par côté"));
    await waitFor(() => expect(rows(logbook)).toHaveLength(6));
    expect(screen.getByLabelText("Reps série 2 G")).toBeInTheDocument();
    expect(screen.getByLabelText("Reps série 2 D")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Série 1 G, AMRAP/ })).toHaveTextContent("AMRAP G");
    expect((await localDb.workoutBlocks.get(blocks[0]!.id))?.per_side).toBe(true);
  });

  it("removes a block after a second tap", async () => {
    const user = userEvent.setup();
    await openWorkout(SQUAT.id);
    await table("Squat");
    await user.click(screen.getByRole("button", { name: "Retirer" }));
    await user.click(screen.getByRole("button", { name: "Confirmer" }));
    expect(await screen.findByText("Aucun exercice pour l'instant.")).toBeInTheDocument();
  });

  it("renders timed, assisted and bodyweight Exercises", async () => {
    await addWeighIn(localDb, 70, "2026-03-01", new Date());
    await openWorkout(PLANK.id, ASSISTED.id, DIP.id, "missing");
    const plank = await table("Plank");
    expect(within(plank).getByRole("columnheader", { name: "s" })).toBeInTheDocument();
    expect(screen.getByLabelText("Secondes série 1")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Secondes série 1"), "45");
    await user.click(screen.getByLabelText("Série 1 faite"));
    await user.click(screen.getByRole("button", { name: /Assisted pull-up/ }));
    const assisted = await table("Assisted pull-up");
    expect(within(assisted).getByRole("columnheader", { name: "−kg" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Charge série 1"), "20");
    expect(await screen.findByText("50 kg au total")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Bar dip/ }));
    const dip = await table("Bar dip");
    expect(within(dip).getAllByText("PDC").length).toBeGreaterThan(0);
    expect(screen.getByRole("list", { name: "Séries de Plank" })).toHaveTextContent("45 s");
    expect(screen.getByRole("list", { name: "Séries de Assisted pull-up" })).toHaveTextContent("−20 × —");
    expect(screen.getByText("Exercice inconnu")).toBeInTheDocument();
  });

  it("shows a block logged under a merged-away Exercise as the kept one", async () => {
    const kept = { ...SQUAT, merged_ids: ["merged-away"] };
    await localDb.catalogExercises.put(kept);
    backend.catalog = { version: "v2", attribution: null, exercises: [...ALL.filter((e) => e.id !== SQUAT.id), kept] };
    await openWorkout("merged-away");
    expect(await table("Squat")).toBeInTheDocument();
    expect(screen.queryByText("Exercice inconnu")).not.toBeInTheDocument();
  });

  it("finishes the Workout and stays on it, where its summary appears (#36)", async () => {
    const user = userEvent.setup();
    const { workout } = await openWorkout(SQUAT.id);
    await table("Squat");
    await user.click(screen.getByRole("button", { name: "Terminer la séance" }));
    expect(await screen.findByText("Terminée")).toBeInTheDocument();
    expect((await localDb.workouts.get(workout.id))?.finished_at).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByRole("button", { name: "Séance libre" })).toBeInTheDocument();
  });

  it("edits a finished Workout without changing when it finished", async () => {
    const user = userEvent.setup();
    const { workout } = await openWorkout(SQUAT.id);
    await table("Squat");
    await user.click(screen.getByRole("button", { name: "Terminer la séance" }));
    await screen.findByText("Terminée");
    const finished = (await localDb.workouts.get(workout.id))?.finished_at;
    await user.click(screen.getByRole("link", { name: "← Aujourd'hui" }));
    await user.click(screen.getByRole("link", { name: "Historique" }));
    await user.click(await screen.findByRole("link", { name: /Squat/ }));
    expect(await screen.findByText("Terminée")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    // Back to the History it was opened from.
    await screen.findByRole("list", { name: "Séances passées" });
    expect((await localDb.workouts.get(workout.id))?.finished_at).toBe(finished);
  });

  it("deletes the Workout after a second tap", async () => {
    const user = userEvent.setup();
    const { workout } = await openWorkout(SQUAT.id);
    await table("Squat");
    await user.click(screen.getByRole("button", { name: "Supprimer la séance" }));
    await user.click(screen.getByRole("button", { name: "Confirmer la suppression" }));
    expect(await screen.findByRole("button", { name: "Séance libre" })).toBeInTheDocument();
    expect((await localDb.workouts.get(workout.id))?.deleted_at).not.toBeNull();
  });

  it("explains that the picker needs the catalog, and says when nothing matches", async () => {
    await localDb.catalogExercises.clear();
    backend.catalogOffline = true;
    const user = userEvent.setup();
    await openWorkout();
    expect(await screen.findByText(/première connexion/)).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox"), "zzz");
    expect(await screen.findByText("Aucun exercice trouvé.")).toBeInTheDocument();
  });

  it("says when a Workout does not exist", async () => {
    renderApp("/workout/nope");
    expect(await screen.findByText(/n'existe pas/)).toBeInTheDocument();
  });

  it("speaks English too", async () => {
    backend.settings.language = "en";
    await i18n.changeLanguage("en");
    await openWorkout(WEIGHTED_PULL.id);
    expect(await screen.findByRole("table", { name: "Logbook for Weighted pull-up" })).toBeInTheDocument();
    expect(screen.getByLabelText("Set 1 done")).toBeInTheDocument();
  });
});
