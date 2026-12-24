import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG, CURL, SQUAT, WEIGHTED_PULL, exercise } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { finishWorkout, liveSets, loadWorkout, tickSet, updateSet } from "../workouts/repo";
import * as repo from "./repo";

// Every value below is invented.
const PLANK = exercise("pl", "Plank", { load_kind: "timed" });
const ALL = [...CATALOG, PLANK];
const KINDS = new Map(ALL.map((e) => [e.id, e]));

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: ALL };
  await localDb.catalogExercises.bulkPut(ALL);
});

/** An active Program: Week 1 with two Sessions (squat 2 × 5 @ 70 %; curls), Week 2 with one. */
async function activeProgram() {
  const t = () => new Date();
  const program = await repo.createProgram(localDb, "Bloc force", t());
  await repo.activateProgram(localDb, program.id, t());
  const loaded = (await repo.loadProgram(localDb, program.id))!;
  const week = loaded.weeks[0]!.week;
  const s1 = loaded.weeks[0]!.sessions[0]!.session;
  await repo.updateSession(localDb, s1.id, { name: "Lourd" }, t());
  const squat = await repo.addPrescription(localDb, s1.id, SQUAT, t());
  await repo.updatePrescription(localDb, squat.id, { sets: 2, percent_min: 70 }, t());
  const s2 = await repo.addSession(localDb, week.id, t());
  await repo.addPrescription(localDb, s2.id, CURL, t());
  const week2 = await repo.addWeek(localDb, program.id, t());
  await repo.setPhase(localDb, week2.id, "peak", t());
  const s3 = (await repo.loadProgram(localDb, program.id))!.weeks[1]!.sessions[0]!.session;
  await repo.setReferenceMax(localDb, SQUAT.id, 150, t());
  return { program, s1, s2, s3, squat };
}

const weekList = (n: number) => screen.findByRole("region", { name: `Semaine ${n}` });

describe("Program tab", () => {
  it("says when no Program is active and links to the list", async () => {
    renderApp("/program");
    expect(await screen.findByText(/Aucun programme actif/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Mes programmes" })).toHaveAttribute("href", "/program/list");
  });

  it("shows today's Session with its targets, and every Session's status", async () => {
    const { program } = await activeProgram();
    renderApp("/program");
    expect(await screen.findByRole("heading", { name: "Bloc force" })).toBeInTheDocument();
    const today = screen.getByRole("region", { name: "Séance du jour" });
    expect(within(today).getByText("Semaine 1 · Jour 1 · Lourd")).toBeInTheDocument();
    expect(within(today).getByText("2 × 5 @ 105 kg · 70 %")).toBeInTheDocument();
    const week1 = await weekList(1);
    expect(within(week1).getAllByText("À venir")).toHaveLength(2);
    expect(await weekList(2)).toHaveTextContent("Semaine 2 · peak");
    expect(screen.getByRole("link", { name: "Modifier" })).toHaveAttribute("href", `/program/${program.id}/edit`);
  });

  it("starts today's Session pre-filled, shows target vs actual, then moves on", async () => {
    const user = userEvent.setup();
    const { s1, squat } = await activeProgram();
    const before = await localDb.prescriptions.get(squat.id);
    renderApp("/program");
    await user.click(await screen.findByRole("button", { name: "Commencer la séance du jour" }));

    // The Workout screen: the target line and each set's target next to the actual values.
    expect(await screen.findByText("Cible : 2 × 5 @ 105 kg · 70 %")).toBeInTheDocument();
    expect(screen.getByLabelText("Charge série 1")).toHaveValue("105");
    expect(screen.getByLabelText("Reps série 1")).toHaveValue("5");
    expect(screen.getAllByText("cible 105")).toHaveLength(2);
    expect(screen.getAllByText("cible 5")).toHaveLength(2);

    const [workout] = await localDb.workouts.where("session_id").equals(s1.id).toArray();
    const [block] = (await loadWorkout(localDb, workout!.id))!.blocks;
    expect(block!.block.prescription_id).toBe(squat.id);
    // The Reference Max and the Prescription were not touched.
    expect((await repo.referenceMaxes(localDb)).get(SQUAT.id)?.max_kg).toBe(150);
    expect(await localDb.prescriptions.get(squat.id)).toEqual(before);
  });

  it("resumes an open Session, marks done and missed ones, and ends after the last", async () => {
    const user = userEvent.setup();
    const { s1, s2 } = await activeProgram();
    await repo.startSession(localDb, s2.id, KINDS, new Date());
    renderApp("/program");
    expect(await screen.findByRole("button", { name: "Reprendre la séance" })).toBeInTheDocument();
    expect(await weekList(1)).toHaveTextContent("Manquée");
    expect(await weekList(1)).toHaveTextContent("En cours");
    await user.click(screen.getByRole("button", { name: "Reprendre la séance" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).not.toHaveTextContent("Bloc force"));
    expect(await screen.findByText(/^Cible : 3 × 5/)).toBeInTheDocument();
    expect(await localDb.workouts.where("session_id").equals(s1.id).count()).toBe(0);
  });

  it("says the Program is finished once the last Session is logged", async () => {
    const { s3 } = await activeProgram();
    const w = await repo.startSession(localDb, s3.id, KINDS, new Date());
    await finishWorkout(localDb, w.id, new Date());
    renderApp("/program");
    expect(await screen.findByText(/Programme terminé/)).toBeInTheDocument();
    expect(await weekList(2)).toHaveTextContent("Faite");
    expect(await weekList(1)).toHaveTextContent("Manquée");
  });
});

describe("Program list", () => {
  it("creates a Program from scratch and opens the editor", async () => {
    const user = userEvent.setup();
    renderApp("/program/list");
    expect(await screen.findByText("Aucun programme pour l'instant.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Créer le programme" })).toBeDisabled();
    await user.type(screen.getByLabelText("Nouveau programme"), "  Prépa  ");
    await user.click(screen.getByRole("button", { name: "Créer le programme" }));
    expect(await screen.findByRole("heading", { name: "Modifier le programme" })).toBeInTheDocument();
    expect((await repo.listPrograms(localDb)).map((p) => p.name)).toEqual(["Prépa"]);
  });

  it("never creates a Program with a blank name", async () => {
    renderApp("/program/list");
    const input = await screen.findByLabelText("Nouveau programme");
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(input.closest("form")!);
    await new Promise((r) => setTimeout(r, 20));
    expect(await repo.listPrograms(localDb)).toEqual([]);
  });

  it("activates a Program", async () => {
    const user = userEvent.setup();
    await repo.createProgram(localDb, "A", new Date());
    renderApp("/program/list");
    await user.click(await screen.findByRole("button", { name: "Activer A" }));
    expect(await screen.findByText("Actif")).toBeInTheDocument();
    expect((await repo.activeProgram(localDb))?.name).toBe("A");
  });
});

describe("Session view", () => {
  it("compares prescribed and done, and flags extra Exercises", async () => {
    const user = userEvent.setup();
    const { program, s1 } = await activeProgram();
    const w = await repo.startSession(localDb, s1.id, KINDS, new Date());
    const [loaded] = (await loadWorkout(localDb, w.id))!.blocks;
    const [first, second] = await liveSets(localDb, loaded!.block.id);
    await tickSet(localDb, first!.id, "external", new Date());
    await updateSet(localDb, second!.id, { reps: 3 }, new Date());
    await tickSet(localDb, second!.id, "external", new Date());
    const { addBlock } = await import("../workouts/repo");
    const extra = await addBlock(localDb, w.id, WEIGHTED_PULL.id, new Date(), { sets: 1 });
    const [pullSet] = await liveSets(localDb, extra.id);
    await tickSet(localDb, pullSet!.id, "weighted_bodyweight", new Date());
    await finishWorkout(localDb, w.id, new Date());

    renderApp(`/program/${program.id}/sessions/${s1.id}`);
    expect(await screen.findByRole("heading", { name: "Semaine 1 · Jour 1 · Lourd" })).toBeInTheDocument();
    expect(screen.getByText("Modifiée")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Prévu et fait" });
    expect(within(list).getByText(/Prévu : 2 × 5 @ 105 kg/)).toBeInTheDocument();
    expect(within(list).getByText("Fait : 105 × 5, 105 × 3 · modifié")).toBeInTheDocument();
    expect(screen.getByText("En plus : Weighted pull-up")).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Ouvrir la séance notée" }));
    expect(await screen.findByText(/^Cible : 2 × 5/)).toBeInTheDocument();
  });

  it("marks a Session done as written", async () => {
    const { program, s1 } = await activeProgram();
    const w = await repo.startSession(localDb, s1.id, KINDS, new Date());
    const [loaded] = (await loadWorkout(localDb, w.id))!.blocks;
    for (const s of await liveSets(localDb, loaded!.block.id)) await tickSet(localDb, s.id, "external", new Date());
    await finishWorkout(localDb, w.id, new Date());
    renderApp(`/program/${program.id}/sessions/${s1.id}`);
    expect(await screen.findByText("Faite")).toBeInTheDocument();
    expect(screen.getByText("Fait : 105 × 5, 105 × 5 · comme prévu")).toBeInTheDocument();
  });

  it("logs a missed Session from the Program view", async () => {
    const user = userEvent.setup();
    const { program, s1, s2 } = await activeProgram();
    const later = await repo.startSession(localDb, s2.id, KINDS, new Date());
    await finishWorkout(localDb, later.id, new Date());
    renderApp(`/program/${program.id}/sessions/${s1.id}`);
    expect(await screen.findByText("Manquée")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Commencer la séance" }));
    expect(await screen.findByText(/^Cible : 2 × 5/)).toBeInTheDocument();
    expect(await localDb.workouts.where("session_id").equals(s1.id).count()).toBe(1);
  });

  it("says when a Session does not exist", async () => {
    const { program } = await activeProgram();
    renderApp(`/program/${program.id}/sessions/nope`);
    expect(await screen.findByText("Cette séance n'existe pas ou a été supprimée.")).toBeInTheDocument();
  });
});

describe("Program tab details", () => {
  it("shows the Competition target, an empty Session, and unknown Exercises", async () => {
    const program = await repo.createProgram(localDb, "Prépa", new Date());
    await repo.activateProgram(localDb, program.id, new Date());
    await repo.updateProgram(localDb, program.id, { competition_name: "Open", competition_date: "2027-05-01" }, new Date());
    renderApp("/program");
    expect(await screen.findByText("Objectif : Open (2027-05-01)")).toBeInTheDocument();
    expect(screen.getByText("Aucun exercice dans cette séance.")).toBeInTheDocument();
  });

  it("names an Exercise missing from the catalog, and a date-less Competition", async () => {
    const program = await repo.createProgram(localDb, "Prépa", new Date());
    await repo.activateProgram(localDb, program.id, new Date());
    await repo.updateProgram(localDb, program.id, { competition_name: "Open" }, new Date());
    const session = (await repo.loadProgram(localDb, program.id))!.weeks[0]!.sessions[0]!.session;
    const rx = await repo.addPrescription(localDb, session.id, { id: "gone", unilateral: false }, new Date());
    await repo.updatePrescription(localDb, rx.id, { note: "Tempo 3-1-1" }, new Date());
    renderApp("/program");
    expect(await screen.findByText("Objectif : Open (—)")).toBeInTheDocument();
    expect(screen.getByText("Exercice inconnu")).toBeInTheDocument();
  });

  it("shows a Prescription's note and an unknown Exercise in the Session view", async () => {
    const program = await repo.createProgram(localDb, "Prépa", new Date());
    const session = (await repo.loadProgram(localDb, program.id))!.weeks[0]!.sessions[0]!.session;
    const rx = await repo.addPrescription(localDb, session.id, { id: "gone", unilateral: false }, new Date());
    await repo.updatePrescription(localDb, rx.id, { note: "Tempo 3-1-1" }, new Date());
    await repo.addPrescription(localDb, session.id, SQUAT, new Date());
    const w = await repo.startSession(localDb, session.id, new Map(), new Date());
    const [blk] = (await loadWorkout(localDb, w.id))!.blocks;
    const [first] = blk!.sets;
    await updateSet(localDb, first!.id, { reps: null }, new Date());
    await tickSet(localDb, first!.id, "external", new Date());
    const { addBlock } = await import("../workouts/repo");
    const extra = await addBlock(localDb, w.id, "also-gone", new Date(), { sets: 1 });
    await tickSet(localDb, (await liveSets(localDb, extra.id))[0]!.id, "external", new Date());
    renderApp(`/program/${program.id}/sessions/${session.id}`);
    expect(await screen.findByText("Tempo 3-1-1")).toBeInTheDocument();
    expect(screen.getAllByText("Exercice inconnu").length).toBeGreaterThan(0);
    expect(screen.getByText("Fait : — × — · modifié")).toBeInTheDocument();
    expect(screen.getByText("En plus : Exercice inconnu")).toBeInTheDocument();
    expect(screen.getByText("Fait : — · modifié")).toBeInTheDocument(); // the squat: nothing done yet
    expect(screen.getByText("En cours")).toBeInTheDocument();
    expect(w.session_id).toBe(session.id);
  });
});

describe("Planned Sessions on the Workout tab", () => {
  it("starts the next Session in one tap", async () => {
    const user = userEvent.setup();
    const { s1 } = await activeProgram();
    renderApp("/workout");
    await user.click(await screen.findByRole("button", { name: "Commencer cette séance" }));
    expect(await screen.findByText("Cible : 2 × 5 @ 105 kg · 70 %")).toBeInTheDocument();
    expect(await localDb.workouts.where("session_id").equals(s1.id).count()).toBe(1);
  });

  it("lists the Week's Sessions, opens one on its own page and starts it with its clock", async () => {
    const user = userEvent.setup();
    const { s1 } = await activeProgram();
    renderApp("/workout");
    const week = await screen.findByRole("group", { name: "Semaine 1" });
    expect(within(week).getAllByRole("button")).toHaveLength(2);
    // The next Session comes first; a tap shows the other one.
    expect(screen.getByRole("article", { name: "Lourd" })).toHaveTextContent("Prochaine séance");
    await user.click(within(week).getByRole("button", { name: "Jour 2" }));
    expect(screen.getByRole("article", { name: "Jour 2" })).not.toHaveTextContent("Prochaine séance");
    await user.click(within(week).getByRole("button", { name: "Lourd" }));
    await user.click(screen.getByRole("link", { name: "Détails, ou déjà faite" }));

    // Its own page: the Exercises as prescribed, nothing logged yet.
    expect(await screen.findByRole("heading", { name: "Semaine 1 · Jour 1 · Lourd" })).toBeInTheDocument();
    expect(screen.getByText("2 × 5 @ 105 kg · 70 %")).toBeInTheDocument();
    expect(await localDb.workouts.count()).toBe(0);
    expect(screen.getByRole("link", { name: "← Aujourd'hui" })).toHaveAttribute("href", "/workout");
    await user.click(screen.getByRole("button", { name: "Commencer la séance" }));

    // The Workout runs: clock, sets out of the planned ones.
    expect(await screen.findByLabelText("Durée de la séance")).toHaveTextContent(/^0:0\d$/);
    expect(await screen.findByText("0/2 séries")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Série 1 faite"));
    expect(await screen.findByText("1/2 séries")).toBeInTheDocument();

    // Elsewhere, a bar leads back to it, and the card's page resumes it.
    await user.click(screen.getByRole("link", { name: "← Aujourd'hui" }));
    expect(await screen.findByRole("link", { name: /Séance en cours/ })).toBeInTheDocument();
    await user.click(await screen.findByRole("link", { name: "Reprendre la séance" }));
    await user.click(await screen.findByRole("button", { name: "Terminer" }));
    expect(await screen.findByText(/^Terminée/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Durée de la séance")).not.toBeInTheDocument();
    expect(await localDb.workouts.where("session_id").equals(s1.id).count()).toBe(1);
  });

  it("says when every Session is logged, and shows nothing without an active Program", async () => {
    const first = renderApp("/workout");
    await screen.findByRole("button", { name: "Séance libre" });
    expect(screen.queryByRole("link", { name: "Tout le programme" })).not.toBeInTheDocument();
    first.unmount();
    const { s3 } = await activeProgram();
    const w = await repo.startSession(localDb, s3.id, KINDS, new Date());
    await finishWorkout(localDb, w.id, new Date());
    renderApp("/workout");
    expect(await screen.findByText(/Programme terminé/)).toBeInTheDocument();
  });
});

describe("Starting any Session", () => {
  it("starts a later Session from its row, and the Program carries on from there", async () => {
    const user = userEvent.setup();
    const { s2 } = await activeProgram();
    renderApp("/program");
    await user.click(await screen.findByRole("button", { name: "Commencer Semaine 1 · Jour 2" }));
    expect(await screen.findByText(/^Cible : 3 × 5/)).toBeInTheDocument();
    expect(await localDb.workouts.where("session_id").equals(s2.id).count()).toBe(1);
    await user.click(screen.getByRole("button", { name: "Terminer" }));
    await screen.findByText(/^Terminée/);
    await user.click(screen.getByRole("link", { name: "Programme" }));
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Séance du jour" })).toHaveTextContent("Semaine 2 · Jour 1"),
    );
    expect(screen.queryByRole("button", { name: "Commencer Semaine 1 · Jour 2" })).not.toBeInTheDocument();
  });
});
