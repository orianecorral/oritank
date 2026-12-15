import "../test/nodeBlobs";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { localDb } from "../db/local";
import { addAttemptPlan, createProgram, updateAttemptPlan } from "../programs/repo";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { attachVideo } from "../videos/repo";
import { addBlock, loadWorkout, startCompetition } from "../workouts/repo";
import { COMPETITION_LIFTS, COMP_SQUAT, MUSCLE_UP, PULL_UP } from "./fixtures";

// Every number below is invented.
const meet = { name: "Open de test", date: "2026-05-09", ruleset: "final_rep" as const, weighInKg: 70, programId: null };

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: COMPETITION_LIFTS };
  await localDb.catalogExercises.bulkPut(COMPETITION_LIFTS);
});

const lift = (name: string) => screen.getByRole("listitem", { name });

describe("Competition edge cases", () => {
  it("shows a gap in the plan as a dash", async () => {
    const program = await createProgram(localDb, "Prépa", new Date());
    const plan = await addAttemptPlan(localDb, program.id, COMP_SQUAT.id, new Date());
    await updateAttemptPlan(localDb, plan.id, { opener_kg: 120, second_kg: null, third_kg: 130 }, new Date());
    const workout = await startCompetition(localDb, { ...meet, programId: program.id }, new Date());
    renderApp(`/workout/${workout.id}`);
    const squat = await screen.findByRole("listitem", { name: "Squat" });
    expect(await within(squat).findByText("Plan : 120 / — / 130")).toBeInTheDocument();
    // No rules written: none shown.
    expect(within(squat).queryByLabelText("Règles du plan")).not.toBeInTheDocument();
  });

  it("names an Exercise the catalog no longer has, and an extra block outside the Ruleset", async () => {
    const workout = await startCompetition(localDb, meet, new Date());
    await localDb.catalogExercises.delete(MUSCLE_UP.id);
    backend.catalog = { version: "v1", attribution: null, exercises: COMPETITION_LIFTS.filter((e) => e !== MUSCLE_UP) };
    await addBlock(localDb, workout.id, "not-a-lift", new Date(), { sets: 0 });
    renderApp(`/workout/${workout.id}`);
    expect(await screen.findByRole("listitem", { name: "Muscle-up" })).toHaveTextContent("Exercice inconnu");
    // A block whose Exercise fills no lift keeps its own name and has no Attempts or best.
    expect(screen.getByRole("listitem", { name: "Exercice inconnu" })).toHaveTextContent("Aucune tentative valide");
    const user = userEvent.setup();
    await user.click(within(lift("Muscle-up")).getByRole("button", { name: "Valide : 1re tentative en Exercice inconnu" }));
    await waitFor(async () => {
      const [mu] = (await loadWorkout(localDb, workout.id))!.blocks[0]!.sets;
      // Judged as an external lift, since its load kind is unknown: no bodyweight.
      expect(mu).toMatchObject({ attempt_result: "good", bodyweight_kg: null });
    });
  });

  it("labels the pull's options even without a name in the catalog", async () => {
    await localDb.catalogExercises.delete(PULL_UP.id);
    backend.catalog = { version: "v1", attribution: null, exercises: COMPETITION_LIFTS.filter((e) => e !== PULL_UP) };
    const workout = await startCompetition(localDb, meet, new Date());
    renderApp(`/workout/${workout.id}`);
    const select = await screen.findByLabelText("Mouvement pour Traction");
    expect([...(select as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(["Exercice inconnu", "Weighted chin-up"]);
  });

  it("counts an Attempt's Lift Videos", async () => {
    const workout = await startCompetition(localDb, meet, new Date());
    const [first] = (await loadWorkout(localDb, workout.id))!.blocks[3]!.sets;
    await attachVideo(localDb, { blob: new Blob([new Uint8Array(4)]), contentType: "video/mp4", durationS: 30, recordedAt: null }, [
      { setId: first!.id, start: 0, end: 10, angle: "side", repCalls: [] },
    ], new Date());
    renderApp(`/workout/${workout.id}`);
    expect(await screen.findByRole("button", { name: `Vidéos de la 1re tentative en ${COMP_SQUAT.name}` })).toHaveTextContent("Vidéos (1)");
  });

  it("shows nothing for a federation this version does not know", async () => {
    const workout = await startCompetition(localDb, meet, new Date());
    await localDb.workouts.update(workout.id, { ruleset: "ipf" as never });
    renderApp(`/workout/${workout.id}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Open de test" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Mouvements de la compétition" })).not.toBeInTheDocument();
  });

  it("keeps the date when the date field is cleared", async () => {
    renderApp("/workout/new-competition");
    const date = await screen.findByLabelText("Date de la compétition");
    fireEvent.change(date, { target: { value: "2026-05-09" } });
    fireEvent.change(date, { target: { value: "" } });
    expect(date).toHaveValue("2026-05-09");
  });
});
