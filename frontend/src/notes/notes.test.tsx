import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG, CURL, SQUAT } from "../catalog/fixtures";
import { localDb } from "../db/local";
import * as programs from "../programs/repo";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addBlock, addGroup, deleteBlock, finishWorkout, liveSets, startWorkout, tickSet, updateSet } from "../workouts/repo";
import { keepDraft, recoverDrafts } from "./draft";
import * as repo from "./repo";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});
afterEach(() => vi.unstubAllGlobals());

/** A finished Workout `days` ago with one squat block. */
async function past(days: number, exerciseId = SQUAT.id) {
  const workout = await startWorkout(localDb, ago(days));
  const block = await addBlock(localDb, workout.id, exerciseId, ago(days));
  await finishWorkout(localDb, workout.id, ago(days));
  return { workout, block };
}

const blockRow = async (id: string) => (await localDb.workoutBlocks.get(id))!;

describe("notes repo", () => {
  it("stores a blank note as null and queues every write", async () => {
    const { workout, block } = await past(1);
    const [set] = await liveSets(localDb, block.id);
    await localDb.outbox.clear();
    await repo.setBlockNote(localDb, block.id, "Genoux", new Date());
    await repo.setSetNote(localDb, set!.id, "Rapide", new Date());
    await repo.setWorkoutNote(localDb, workout.id, "  \n", new Date());
    expect((await blockRow(block.id)).note).toBe("Genoux");
    expect((await localDb.workoutSets.get(set!.id))?.note).toBe("Rapide");
    expect((await localDb.workouts.get(workout.id))?.note).toBeNull();
    expect((await localDb.outbox.toArray()).map((o) => o.store).sort()).toEqual(["workoutBlocks", "workoutSets", "workouts"]);
  });

  it("remembers the last note before this Workout, and pain that keeps coming back", async () => {
    const first = await past(9);
    await repo.setBlockNote(localDb, first.block.id, "Ancienne", ago(9));
    const second = await past(6);
    await repo.setBlockNote(localDb, second.block.id, "Récente", ago(6));
    await past(3);
    const now = await startWorkout(localDb, new Date());
    const later = await startWorkout(localDb, new Date(Date.now() + DAY));
    const after = await addBlock(localDb, later.id, SQUAT.id, new Date());
    await repo.setBlockNote(localDb, after.id, "Futur", new Date());

    let memory = await repo.exerciseMemory(localDb, SQUAT.id, now.id);
    expect(memory.last?.text).toBe("Récente");
    await repo.toggleTag(localDb, first.block.id, "pain", new Date());
    expect((await repo.exerciseMemory(localDb, SQUAT.id, now.id)).pain).toBeNull(); // once is not a pattern
    await repo.toggleTag(localDb, second.block.id, "pain", new Date());
    memory = await repo.exerciseMemory(localDb, SQUAT.id, now.id);
    expect(memory.pain).toEqual({ count: 2, of: 3 });
  });

  it("finds notes by text, tag or set, and forgets deleted ones", async () => {
    const byTag = await past(4);
    await repo.toggleTag(localDb, byTag.block.id, "hard", new Date());
    await repo.toggleTag(localDb, byTag.block.id, "pain", new Date());
    const bySet = await past(3, CURL.id);
    const [, second] = await liveSets(localDb, bySet.block.id);
    await repo.setSetNote(localDb, second!.id, "Coude", new Date());
    const gone = await past(2);
    await repo.setBlockNote(localDb, gone.block.id, "Effacée", new Date());
    await deleteBlock(localDb, gone.block.id, new Date());
    await past(1); // nothing written

    const all = await repo.allNotes(localDb);
    expect(all.entries.map((e) => e.id)).toEqual([bySet.block.id, byTag.block.id]);
    expect(all.entries[0]!.sets).toMatchObject([{ number: 2, side: null, text: "Coude" }]);
  });

  it("recovers a note typed right before the page was killed, unless the row is newer", async () => {
    const { workout, block } = await past(1);
    keepDraft({ kind: "block", id: block.id }, "Perdue ?", new Date());
    keepDraft({ kind: "workout", id: workout.id }, "Vieux brouillon", ago(5));
    localStorage.setItem("oritank.draft.set.x", "{illisible");
    expect(await recoverDrafts(localDb)).toBe(true);
    expect((await blockRow(block.id)).note).toBe("Perdue ?");
    expect((await localDb.workouts.get(workout.id))?.note).toBeNull();
    expect(await recoverDrafts(localDb)).toBe(false);
  });

  it("keeps several Cues, and removes one when it is emptied", async () => {
    const a = await repo.addCue(localDb, SQUAT.id, "Rack 14", ago(2));
    await repo.addCue(localDb, SQUAT.id, "Prise large", ago(1));
    expect(await repo.addCue(localDb, SQUAT.id, "  ", new Date())).toBeNull();
    await repo.updateCue(localDb, a!.id, "Rack 15", new Date());
    expect((await repo.exerciseNotes(localDb, SQUAT.id)).cues.map((c) => c.text)).toEqual(["Rack 15", "Prise large"]);
    await repo.updateCue(localDb, a!.id, "", new Date());
    expect((await repo.exerciseNotes(localDb, SQUAT.id)).cues.map((c) => c.text)).toEqual(["Prise large"]);
    expect((await localDb.exerciseNotes.get(a!.id))?.deleted_at).not.toBeNull();
  });
});

describe("notes in a Workout", () => {
  it("saves a note, a tag and a set's note while typing, and shows them once closed", async () => {
    const user = userEvent.setup();
    const workout = await startWorkout(localDb, new Date());
    const block = await addBlock(localDb, workout.id, SQUAT.id, new Date());
    renderApp(`/workout/${workout.id}`);
    await user.click(await screen.findByRole("button", { name: "+ Note" }));
    await user.type(screen.getByLabelText("Note sur Squat"), "Genoux dehors");
    await waitFor(async () => expect((await blockRow(block.id)).note).toBe("Genoux dehors"));
    await user.click(screen.getByRole("button", { name: "douleur" }));
    await waitFor(async () => expect((await blockRow(block.id)).tags).toEqual(["pain"]));

    // Changing to set 2 straight after typing keeps both notes.
    await user.click(screen.getByRole("button", { name: "S2" }));
    await user.type(screen.getByLabelText("Note sur la série 2 de Squat"), "Trop vite");
    await user.click(screen.getByRole("button", { name: "OK" }));
    await waitFor(async () => expect((await liveSets(localDb, block.id))[1]!.note).toBe("Trop vite"));
    expect((await blockRow(block.id)).note).toBe("Genoux dehors");

    await user.click(screen.getByRole("button", { name: /Fermer/ }));
    expect(await screen.findByText("Genoux dehors")).toBeInTheDocument();
    expect(await screen.findByText("Trop vite")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Modifier la note" })).not.toBeInTheDocument();
  });

  it("does not lose a note when the page changes right after typing", async () => {
    const user = userEvent.setup();
    const workout = await startWorkout(localDb, new Date());
    renderApp(`/workout/${workout.id}`);
    await user.click(await screen.findByRole("button", { name: "+ Note de séance" }));
    await user.type(screen.getByLabelText("Note de séance"), "Bien dormi");
    await user.click(screen.getByRole("link", { name: "← Aujourd'hui" }));
    await waitFor(async () => expect((await localDb.workouts.get(workout.id))?.note).toBe("Bien dormi"));
    await user.click(screen.getByRole("link", { name: "Historique" }));
    expect(await screen.findByText("Bien dormi")).toBeInTheDocument();
  });

  it("shows the coach's note, last time's note and Cues, and pins a new one", async () => {
    const user = userEvent.setup();
    const before = await past(2);
    await repo.setBlockNote(localDb, before.block.id, "Dernière série dure", ago(2));
    const program = await programs.createProgram(localDb, "Bloc", new Date());
    const session = (await programs.loadProgram(localDb, program.id))!.weeks[0]!.sessions[0]!.session;
    const rx = await programs.addPrescription(localDb, session.id, SQUAT, new Date());
    await programs.updatePrescription(localDb, rx.id, { note: "Pause 2 s" }, new Date());
    const workout = await programs.startSession(localDb, session.id, new Map(CATALOG.map((e) => [e.id, e])), new Date());
    renderApp(`/workout/${workout.id}`);
    expect(await screen.findByText("Pause 2 s")).toBeInTheDocument();
    expect(screen.getByText("Dernière série dure")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "+ Repère" }));
    await user.type(screen.getByLabelText("Repère"), "Rack 14");
    await user.click(screen.getByRole("button", { name: "Épingler" }));
    expect(await screen.findByRole("button", { name: "Modifier le repère : Rack 14" })).toBeInTheDocument();
  });

  it("takes a note per Exercise in a Superset and an EMOM", async () => {
    const user = userEvent.setup();
    const workout = await startWorkout(localDb, new Date());
    await addGroup(localDb, workout.id, "superset", [SQUAT.id, CURL.id], new Date());
    const view = renderApp(`/workout/${workout.id}`);
    expect(await screen.findAllByRole("button", { name: "+ Note" })).toHaveLength(2);
    view.unmount();
    const other = await startWorkout(localDb, new Date());
    await addGroup(localDb, other.id, "emom", [SQUAT.id], new Date(), { minutes: 4 });
    renderApp(`/workout/${other.id}`);
    await user.click(await screen.findByRole("button", { name: "+ Note" }));
    expect(screen.queryByRole("button", { name: "S1" })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Note sur Squat"), "Tenu");
    await user.click(screen.getByRole("button", { name: "OK" }));
    await waitFor(async () => expect((await repo.allNotes(localDb)).entries[0]?.text).toBe("Tenu"));
  });

  it("copies the Workout as a message for the coach", async () => {
    const user = userEvent.setup();
    const { workout, block } = await past(1);
    const [set] = await liveSets(localDb, block.id);
    await updateSet(localDb, set!.id, { load_kg: 60, reps: 5, rpe: 8 }, new Date());
    await tickSet(localDb, set!.id, "external", new Date());
    await repo.setBlockNote(localDb, block.id, "Facile", new Date());
    renderApp(`/workout/${workout.id}`);
    await user.click(await screen.findByRole("button", { name: "Envoyer à mon coach" }));
    expect(await screen.findByText(/Texte copié/)).toBeInTheDocument();
    const text = await navigator.clipboard.readText();
    expect(text).toContain("SQUAT\nFait : 60 × 5 @8\nMa note : Facile");
  });
});

describe("reading notes back", () => {
  it("lists them on the Exercise Sheet", async () => {
    const { block } = await past(1);
    await repo.setBlockNote(localDb, block.id, "Talons au sol", new Date());
    renderApp(`/exercises/${SQUAT.id}`);
    expect(within(await screen.findByRole("list", { name: "Notes passées" })).getByText("Talons au sol")).toBeInTheDocument();
  });

  it("searches them without accents, by Exercise and by tag", async () => {
    const user = userEvent.setup();
    const a = await past(2);
    await repo.setBlockNote(localDb, a.block.id, "Épaule gênée", new Date());
    await repo.toggleTag(localDb, a.block.id, "pain", new Date());
    const b = await past(1, CURL.id);
    await repo.setBlockNote(localDb, b.block.id, "Léger", new Date());
    await repo.setWorkoutNote(localDb, b.workout.id, "Mauvaise nuit", new Date());
    renderApp("/history");
    await user.click(await screen.findByRole("link", { name: "Mes notes" }));
    expect(await screen.findByText("Épaule gênée")).toBeInTheDocument();
    expect(screen.getByText("Mauvaise nuit")).toBeInTheDocument();
    const search = screen.getByRole("searchbox");
    await user.type(search, "epaule gene");
    await waitFor(() => expect(screen.queryByText("Léger")).not.toBeInTheDocument());
    expect(screen.getByText("Épaule gênée")).toBeInTheDocument();
    await user.clear(search);
    await user.click(screen.getByRole("button", { name: "douleur" }));
    await waitFor(() => expect(screen.queryByText("Mauvaise nuit")).not.toBeInTheDocument());
    expect(screen.getByText("Épaule gênée")).toBeInTheDocument();
    await user.type(search, "zzz");
    expect(await screen.findByText("Aucune note ne correspond.")).toBeInTheDocument();
  });
});
