import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { localDb } from "../db/local";
import { activateProgram, addAttemptPlan, createProgram, updateAttemptPlan, updateProgram } from "../programs/repo";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { loadWorkout, setAttemptResult, startCompetition, updateSet } from "../workouts/repo";
import { CHIN_UP, COMPETITION_LIFTS, COMP_SQUAT, DIP, MUSCLE_UP, PULL_UP } from "./fixtures";

// Every number below is invented.
const meet = { name: "Open de test", date: "2026-05-09", ruleset: "fnsl" as const, weighInKg: 81.5, programId: null };

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: COMPETITION_LIFTS };
  await localDb.catalogExercises.bulkPut(COMPETITION_LIFTS);
});

const lift = (name: string) => screen.getByRole("listitem", { name });

describe("starting a Competition", () => {
  it("logs name, date, federation and weigh-in, then shows the four lifts", async () => {
    const user = userEvent.setup();
    renderApp("/workout");
    await user.click(await screen.findByRole("button", { name: "Autre séance" }));
    await user.click(screen.getByRole("link", { name: "Nouvelle compétition" }));
    await user.type(await screen.findByLabelText("Nom de la compétition"), "Open de test");
    fireEvent.change(screen.getByLabelText("Date de la compétition"), { target: { value: "2026-05-09" } });
    await user.selectOptions(screen.getByLabelText("Fédération"), "FNSL");
    await user.type(screen.getByLabelText("Pesée (kg)"), "81,5");
    await user.click(screen.getByRole("button", { name: "Commencer la compétition" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Open de test" })).toBeInTheDocument();
    expect(screen.getByText(/FNSL · 9 mai 2026 · pesée 81,5 kg/)).toBeInTheDocument();
    const lifts = screen.getByRole("list", { name: "Mouvements de la compétition" });
    expect(within(lifts).getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Muscle-up",
      `Traction${PULL_UP.name}`,
      `Dips${DIP.name}`,
      "Squat",
    ]);
    const [workout] = await localDb.workouts.toArray();
    expect(workout).toMatchObject({ ruleset: "fnsl", competition_name: "Open de test", competition_date: "2026-05-09", weigh_in_kg: 81.5 });
    // A Competition has no Exercise picker: its lifts come from the Ruleset.
    expect(screen.queryByRole("button", { name: "Ajouter un exercice" })).not.toBeInTheDocument();
  });

  it("asks for a name and a weigh-in in kg", async () => {
    const user = userEvent.setup();
    renderApp("/workout/new-competition");
    await user.click(await screen.findByRole("button", { name: "Commencer la compétition" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Donne un nom à la compétition.");
    await user.type(screen.getByLabelText("Nom de la compétition"), "Open");
    await user.type(screen.getByLabelText("Pesée (kg)"), "lourd");
    await user.click(screen.getByRole("button", { name: "Commencer la compétition" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Entre la pesée en kg");
    expect(await localDb.workouts.count()).toBe(0);
  });

  it("follows the active Program's Attempt Plan: loads pre-filled, rules shown", async () => {
    const program = await createProgram(localDb, "Prépa", new Date());
    await updateProgram(localDb, program.id, { competition_name: "Open de test", competition_date: "2026-05-09" }, new Date());
    await activateProgram(localDb, program.id, new Date());
    const plan = await addAttemptPlan(localDb, program.id, CHIN_UP.id, new Date());
    await updateAttemptPlan(localDb, plan.id, { opener_kg: 35, second_kg: 40, third_kg: 42.5, rules: "Si l'ouverture passe vite : +5" }, new Date());
    const user = userEvent.setup();
    renderApp("/workout/new-competition");
    await waitFor(() => expect(screen.getByLabelText("Plan de tentatives")).toHaveDisplayValue("Prépa (Open de test)"));
    await user.type(screen.getByLabelText("Nom de la compétition"), "Open de test");
    await user.type(screen.getByLabelText("Pesée (kg)"), "80");
    await user.click(screen.getByRole("button", { name: "Commencer la compétition" }));

    const pull = await screen.findByRole("listitem", { name: "Traction" });
    expect(await within(pull).findByText("Plan : 35 / 40 / 42,5")).toBeInTheDocument();
    expect(within(pull).getByLabelText("Règles du plan")).toHaveTextContent("Si l'ouverture passe vite : +5");
    expect(within(pull).getByLabelText(`Charge de la 1re tentative en ${CHIN_UP.name}`)).toHaveValue("35");
    expect(within(pull).getByLabelText(`Charge de la 3e tentative en ${CHIN_UP.name}`)).toHaveValue("42,5");
  });
});

describe("a Competition", () => {
  async function open() {
    const workout = await startCompetition(localDb, meet, new Date());
    renderApp(`/workout/${workout.id}`);
    await screen.findByRole("heading", { level: 1, name: "Open de test" });
    return workout;
  }

  it("judges Attempts and shows the best Good Lift, then the Total once every lift has one", async () => {
    const workout = await open();
    const user = userEvent.setup();
    expect(screen.getByRole("status")).toHaveTextContent("Pas de Total tant qu'un mouvement n'a aucune tentative valide.");
    const loads: [string, string, number][] = [
      ["Muscle-up", MUSCLE_UP.name, 10],
      ["Traction", PULL_UP.name, 40],
      ["Dips", DIP.name, 50],
      ["Squat", COMP_SQUAT.name, 160],
    ];
    for (const [liftName, name, kg] of loads) {
      await user.type(within(lift(liftName)).getByLabelText(`Charge de la 1re tentative en ${name}`), String(kg));
      await user.click(within(lift(liftName)).getByRole("button", { name: `Valide : 1re tentative en ${name}` }));
    }
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Total : 260 kg"));
    expect(within(lift("Squat")).getByText("Meilleure tentative valide : 160 kg")).toBeInTheDocument();
    // A first Good Lift is a new Competition PR.
    expect(within(lift("Squat")).getByText("Record de compétition")).toBeInTheDocument();
    const [squat] = (await loadWorkout(localDb, workout.id))!.blocks[3]!.sets;
    expect(squat).toMatchObject({ attempt_result: "good", load_kg: 160, bodyweight_kg: null });
    const [mu] = (await loadWorkout(localDb, workout.id))!.blocks[0]!.sets;
    expect(mu).toMatchObject({ attempt_result: "good", bodyweight_kg: 81.5 });
  });

  it("marks a No Lift, and clears a judgement when tapped again", async () => {
    await open();
    const user = userEvent.setup();
    const no = within(lift("Squat")).getByRole("button", { name: `Non valide : 2e tentative en ${COMP_SQUAT.name}` });
    await user.click(no);
    await waitFor(() => expect(no).toHaveAttribute("aria-pressed", "true"));
    expect(within(lift("Squat")).getByText("Aucune tentative valide")).toBeInTheDocument();
    await user.click(no);
    await waitFor(() => expect(no).toHaveAttribute("aria-pressed", "false"));
  });

  it("lets the pull be a chin-up until an Attempt is judged", async () => {
    await open();
    const user = userEvent.setup();
    await user.selectOptions(within(lift("Traction")).getByLabelText("Mouvement pour Traction"), CHIN_UP.name);
    await waitFor(() => expect(within(lift("Traction")).getByRole("heading")).toHaveTextContent(CHIN_UP.name));
    await user.click(within(lift("Traction")).getByRole("button", { name: `Valide : 1re tentative en ${CHIN_UP.name}` }));
    await waitFor(() => expect(within(lift("Traction")).queryByLabelText("Mouvement pour Traction")).not.toBeInTheDocument());
  });

  it("marks only Good Lifts that beat an earlier Competition", async () => {
    const earlier = await startCompetition(localDb, { ...meet, date: "2026-01-10" }, new Date(Date.now() - 86_400_000));
    const [first] = (await loadWorkout(localDb, earlier.id))!.blocks[3]!.sets;
    await updateSet(localDb, first!.id, { load_kg: 170 }, new Date());
    await setAttemptResult(localDb, first!.id, "good", "external", new Date());
    await open();
    const user = userEvent.setup();
    await user.type(within(lift("Squat")).getByLabelText(`Charge de la 1re tentative en ${COMP_SQUAT.name}`), "165");
    await user.click(within(lift("Squat")).getByRole("button", { name: `Valide : 1re tentative en ${COMP_SQUAT.name}` }));
    await waitFor(() => expect(within(lift("Squat")).getByText("Meilleure tentative valide : 165 kg")).toBeInTheDocument());
    expect(within(lift("Squat")).queryByText("Record de compétition")).not.toBeInTheDocument();
  });

  it("opens an Attempt's Lift Videos", async () => {
    await open();
    const user = userEvent.setup();
    await user.click(within(lift("Squat")).getByRole("button", { name: `Vidéos de la 1re tentative en ${COMP_SQUAT.name}` }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("is listed with its name and federation", async () => {
    await startCompetition(localDb, meet, new Date());
    renderApp("/history");
    expect(await screen.findByText("Open de test · FNSL")).toBeInTheDocument();
  });
});
