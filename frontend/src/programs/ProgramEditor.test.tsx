import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG, SQUAT, WEIGHTED_PULL, exercise } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addBlock, addWeighIn, liveSets, startWorkout, tickSet, updateSet } from "../workouts/repo";
import * as repo from "./repo";

// Every value below is invented.
const LUNGE = exercise("lu", "Lunge", { unilateral: true });
const DIP = exercise("bd", "Bar dip", { load_kind: "bodyweight" });
const ALL = [...CATALOG, LUNGE, DIP];

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: ALL };
  await localDb.catalogExercises.bulkPut(ALL);
});

async function openEditor() {
  const program = await repo.createProgram(localDb, "Bloc", new Date());
  renderApp(`/program/${program.id}/edit`);
  await screen.findByRole("heading", { name: "Modifier le programme" });
  return program;
}

const loadedProgram = async (id: string) => (await repo.loadProgram(localDb, id))!;

async function addExercise(user: ReturnType<typeof userEvent.setup>, session: string, query: string) {
  await user.click(screen.getByRole("button", { name: `Ajouter un exercice à ${session}` }));
  await user.type(screen.getByRole("searchbox"), query);
  const results = await screen.findByRole("list", { name: "Résultats" });
  await user.click(within(results).getAllByRole("button")[0]!);
}

describe("Program editor", () => {
  it("builds a Session: adds Exercises, edits a Prescription, reorders and removes", async () => {
    const user = userEvent.setup();
    const program = await openEditor();
    await addExercise(user, "Semaine 1 · Jour 1", "squat");
    await screen.findByLabelText("Séries – Squat");
    await addExercise(user, "Semaine 1 · Jour 1", "lunge");
    await screen.findByLabelText("Séries – Lunge");

    await user.clear(screen.getByLabelText("Séries – Squat"));
    await user.type(screen.getByLabelText("Séries – Squat"), "4");
    await user.clear(screen.getByLabelText("Reps – Squat"));
    await user.type(screen.getByLabelText("Reps – Squat"), "3");
    await user.type(screen.getByLabelText("Reps max – Squat"), "5");
    await user.type(screen.getByLabelText("% – Squat"), "72,5");
    await waitFor(async () =>
      expect((await loadedProgram(program.id)).weeks[0]!.sessions[0]!.prescriptions[0]!.percent_min).toBe(72.5),
    );
    // Below the minimum: refused, once the screen has caught up with the stored minimum.
    await waitFor(async () => {
      await user.clear(screen.getByLabelText("% max – Squat"));
      await user.type(screen.getByLabelText("% max – Squat"), "70");
      expect(screen.getByLabelText("% max – Squat")).toHaveAttribute("aria-invalid", "true");
    });
    await user.selectOptions(screen.getByLabelText("RPE – Squat"), "7");
    await user.selectOptions(await screen.findByLabelText("RPE max – Squat"), "8");
    await user.type(screen.getByLabelText("kg – Squat"), "100");
    await user.type(screen.getByLabelText("EMOM min – Squat"), "10");
    await user.click(screen.getAllByRole("checkbox", { name: "AMRAP" })[0]!);
    await user.click(screen.getAllByRole("checkbox", { name: "Par côté" })[0]!);
    await user.type(screen.getByLabelText("Superset – Squat"), "A");
    await user.type(screen.getByLabelText("Note – Squat"), "Pause en bas");

    await waitFor(async () => {
      const [squat] = (await loadedProgram(program.id)).weeks[0]!.sessions[0]!.prescriptions;
      expect(squat).toMatchObject({
        exercise_id: SQUAT.id,
        sets: 4,
        reps_min: 3,
        reps_max: 5,
        percent_min: 72.5,
        percent_max: null,
        rpe_min: 7,
        rpe_max: 8,
        load_kg: 100,
        emom_minutes: 10,
        amrap: true,
        per_side: true,
        superset_group: "A",
        note: "Pause en bas",
      });
    });
    const lunge = (await loadedProgram(program.id)).weeks[0]!.sessions[0]!.prescriptions[1]!;
    expect(lunge.per_side).toBe(true);

    // Clearing the RPE minimum clears the range.
    await user.selectOptions(screen.getByLabelText("RPE – Squat"), "");
    await waitFor(async () =>
      expect((await loadedProgram(program.id)).weeks[0]!.sessions[0]!.prescriptions[0]).toMatchObject({ rpe_min: null, rpe_max: null }),
    );

    await user.click(screen.getByRole("button", { name: "Monter Lunge" }));
    await waitFor(async () =>
      expect((await loadedProgram(program.id)).weeks[0]!.sessions[0]!.prescriptions.map((p) => p.exercise_id)).toEqual([LUNGE.id, SQUAT.id]),
    );
    const lungeCard = screen.getByLabelText("Séries – Lunge").closest("li")!;
    await user.click(within(lungeCard).getByRole("button", { name: "Retirer" }));
    await user.click(within(lungeCard).getByRole("button", { name: "Confirmer" }));
    await waitFor(async () => expect((await loadedProgram(program.id)).weeks[0]!.sessions[0]!.prescriptions).toHaveLength(1));
  });

  it("names the Program, Sessions and phases, sets a weekday, reorders Sessions", async () => {
    const user = userEvent.setup();
    const program = await openEditor();
    const name = screen.getByLabelText("Nom du programme");
    await user.clear(name);
    expect(name).toHaveAttribute("aria-invalid", "true"); // never saved empty
    await user.type(name, "Prépa");
    await user.type(screen.getByLabelText("Phase de la Semaine 1"), "build");
    await user.type(screen.getByLabelText("Nom de Semaine 1 · Jour 1"), "Lourd");
    await user.selectOptions(screen.getByLabelText("Jour de la semaine de Semaine 1 · Jour 1"), "2");
    await user.selectOptions(screen.getByLabelText("Jour de la semaine de Semaine 1 · Jour 1"), "");
    await user.selectOptions(screen.getByLabelText("Jour de la semaine de Semaine 1 · Jour 1"), "0");
    expect(screen.getByRole("option", { name: "lundi" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "+ Séance" }));
    const down = screen.getByRole("button", { name: "Descendre Semaine 1 · Jour 1" });
    await waitFor(() => expect(down).toBeEnabled());
    await user.click(down);

    await waitFor(async () => {
      const loaded = await loadedProgram(program.id);
      expect(loaded.program.name).toBe("Prépa");
      expect(loaded.weeks[0]!.week.phase).toBe("build");
      expect(loaded.weeks[0]!.sessions.map((s) => [s.session.name, s.session.weekday])).toEqual([
        [null, null],
        ["Lourd", 0],
      ]);
    });
  });

  it("adds, duplicates and deletes Weeks, and deletes a Session", async () => {
    const user = userEvent.setup();
    const program = await openEditor();
    await addExercise(user, "Semaine 1 · Jour 1", "squat");
    await screen.findByLabelText("Séries – Squat");
    await user.click(screen.getByRole("button", { name: "Dupliquer la Semaine 1" }));
    await screen.findByRole("region", { name: "Semaine 2" });
    await user.click(screen.getByRole("button", { name: "+ Semaine" }));
    await screen.findByRole("region", { name: "Semaine 3" });
    let loaded = await loadedProgram(program.id);
    expect(loaded.weeks[1]!.sessions[0]!.prescriptions.map((p) => p.exercise_id)).toEqual([SQUAT.id]);

    const week3 = screen.getByRole("region", { name: "Semaine 3" });
    await user.click(within(week3).getByRole("button", { name: "Supprimer la séance" }));
    await user.click(within(week3).getByRole("button", { name: "Confirmer" }));
    await waitFor(async () => expect((await loadedProgram(program.id)).weeks[2]!.sessions).toHaveLength(0));
    await user.click(within(screen.getByRole("region", { name: "Semaine 3" })).getByRole("button", { name: "Supprimer la semaine" }));
    await user.click(within(screen.getByRole("region", { name: "Semaine 3" })).getByRole("button", { name: "Confirmer" }));
    await waitFor(async () => expect((await loadedProgram(program.id)).weeks).toHaveLength(2));
    loaded = await loadedProgram(program.id);
    expect(loaded.weeks.map((w) => w.week.position)).toEqual([0, 1]);
  });

  it("sets Reference Maxes and offers the best e1RM without applying it", async () => {
    const user = userEvent.setup();
    const program = await repo.createProgram(localDb, "Bloc", new Date());
    const session = (await loadedProgram(program.id)).weeks[0]!.sessions[0]!.session;
    await repo.addPrescription(localDb, session.id, SQUAT, new Date());
    await repo.addPrescription(localDb, session.id, WEIGHTED_PULL, new Date());
    await repo.addPrescription(localDb, session.id, DIP, new Date());
    // History: a weighted pull-up single at +30 kg on 70 kg bodyweight.
    await addWeighIn(localDb, 70, "2026-03-01", new Date());
    const w = await startWorkout(localDb, new Date());
    const block = await addBlock(localDb, w.id, WEIGHTED_PULL.id, new Date(), { sets: 1 });
    const [set] = await liveSets(localDb, block.id);
    await updateSet(localDb, set!.id, { load_kg: 30, reps: 1 }, new Date());
    await tickSet(localDb, set!.id, "weighted_bodyweight", new Date());

    renderApp(`/program/${program.id}/edit`);
    const section = await screen.findByRole("region", { name: "Max de référence" });
    expect(within(section).queryByText("Bar dip")).not.toBeInTheDocument(); // bodyweight only
    const suggest = await within(section).findByRole("button", { name: "Utiliser l'e1RM : 30 kg" });
    expect((await repo.referenceMaxes(localDb)).size).toBe(0); // offered, not applied
    await user.click(suggest);
    await waitFor(async () => expect((await repo.referenceMaxes(localDb)).get(WEIGHTED_PULL.id)?.max_kg).toBe(30));
    await waitFor(() => expect(within(section).getByLabelText("Max de référence – Weighted pull-up")).toHaveValue("30"));
    await waitFor(() => expect(within(section).queryByRole("button", { name: /e1RM/ })).not.toBeInTheDocument());

    await user.type(within(section).getByLabelText("Max de référence – Squat"), "150");
    await waitFor(async () => expect((await repo.referenceMaxes(localDb)).get(SQUAT.id)?.max_kg).toBe(150));
  });

  it("sets a Competition target and an Attempt Plan", async () => {
    const user = userEvent.setup();
    const program = await repo.createProgram(localDb, "Bloc", new Date());
    await repo.addAttemptPlan(localDb, program.id, "gone", new Date());
    renderApp(`/program/${program.id}/edit`);
    const section = await screen.findByRole("region", { name: "Compétition" });
    expect(within(section).getByText("Exercice inconnu")).toBeInTheDocument();
    await user.click(within(section).getAllByRole("button", { name: "Retirer" })[0]!);
    await user.click(within(section).getByRole("button", { name: "Confirmer" }));
    await user.type(within(section).getByLabelText("Nom de la compétition"), "Open régional");
    await user.type(within(section).getByLabelText("Date de la compétition"), "2027-05-01");
    await user.click(within(section).getByRole("button", { name: "+ Mouvement" }));
    await user.type(within(section).getByRole("searchbox"), "squat");
    await user.click(within(await within(section).findByRole("list", { name: "Résultats" })).getAllByRole("button")[0]!);
    await user.type(await within(section).findByLabelText("1re – Squat"), "180");
    await user.type(within(section).getByLabelText("2e – Squat"), "190");
    await user.type(within(section).getByLabelText("3e – Squat"), "197,5");
    await user.type(within(section).getByLabelText("Règles – Squat"), "Monter si facile");
    await waitFor(async () => {
      const loaded = await loadedProgram(program.id);
      expect(loaded.program).toMatchObject({ competition_name: "Open régional", competition_date: "2027-05-01" });
      expect(loaded.attemptPlans[0]).toMatchObject({ opener_kg: 180, second_kg: 190, third_kg: 197.5, rules: "Monter si facile" });
    });
    await user.click(within(section).getByRole("button", { name: "Retirer" }));
    await user.click(within(section).getByRole("button", { name: "Confirmer" }));
    await waitFor(async () => expect((await loadedProgram(program.id)).attemptPlans).toHaveLength(0));
    await user.clear(within(section).getByLabelText("Date de la compétition"));
    await waitFor(async () => expect((await loadedProgram(program.id)).program.competition_date).toBeNull());
  });

  it("activates and deletes the Program", async () => {
    const user = userEvent.setup();
    const program = await openEditor();
    await user.click(screen.getByRole("button", { name: "Rendre ce programme actif" }));
    expect(await screen.findByText("Actif")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Supprimer le programme" }));
    await user.click(screen.getByRole("button", { name: "Confirmer la suppression" }));
    expect(await screen.findByRole("heading", { name: "Mes programmes" })).toBeInTheDocument();
    expect(await repo.loadProgram(localDb, program.id)).toBeNull();
  });

  it("says when a Program does not exist", async () => {
    renderApp("/program/nope/edit");
    expect(await screen.findByText("Ce programme n'existe pas ou a été supprimé.")).toBeInTheDocument();
  });
});
