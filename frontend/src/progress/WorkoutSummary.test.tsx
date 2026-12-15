import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG, exercise, SQUAT, WEIGHTED_PULL } from "../catalog/fixtures";
import { localDb } from "../db/local";
import i18n from "../i18n";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { block, prescription, set, workout } from "./fixtures";

const HOLD = exercise("fl", "front lever hold", { load_kind: "timed" });

beforeEach(async () => {
  backend.signedIn = true;
  const catalog = [...CATALOG, HOLD];
  backend.catalog = { version: "v1", attribution: null, exercises: catalog };
  await localDb.catalogExercises.bulkPut(catalog);
});

/** Last week's squats, then today's Workout following a Session: squat (prescribed) and pull-ups. */
async function seed(today: Partial<Parameters<typeof workout>[2]> = {}) {
  const past = workout("past", "2026-11-01T12:00:00Z");
  const now = workout("now", "2026-11-08T12:00:00Z", { session_id: "session", ...today });
  const b0 = block("b0", "past", SQUAT.id);
  const b1 = block("b1", "now", SQUAT.id, { prescription_id: "rx" });
  const b2 = block("b2", "now", WEIGHTED_PULL.id, { position: 1 });
  await localDb.workouts.bulkPut([past, now]);
  await localDb.workoutBlocks.bulkPut([b0, b1, b2]);
  await localDb.workoutSets.bulkPut([
    set(b0, { load_kg: 100, reps: 5 }),
    set(b0, { load_kg: 110, reps: 3 }),
    set(b1, { load_kg: 105, reps: 5 }),
    set(b1, { load_kg: 105, reps: 5 }),
    set(b1, { load_kg: 105, reps: 5 }),
    set(b2, { load_kg: 10, reps: 5, bodyweight_kg: 80 }),
  ]);
  await localDb.prescriptions.put(prescription("rx", SQUAT.id, { sets: 3, reps_min: 5, load_kg: 105 }));
}

describe("Workout summary", () => {
  it("shows new Training PRs, the e1RM change and sets done vs prescribed on a finished Workout", async () => {
    await seed();
    renderApp("/workout/now");
    const card = await screen.findByRole("region", { name: "Bilan de la séance" });
    expect(card).toHaveTextContent("2 nouveaux records !");
    expect(within(card).getByText("Record : 105 kg × 5 (avant 100 kg)")).toBeInTheDocument();
    expect(within(card).getByText("Premier record : +10 kg × 5")).toBeInTheDocument();
    // Squat: 105 × 5 → 122.5 kg against 121 kg before.
    expect(within(card).getByText(/e1RM du jour 122,5 kg · \+1,5 kg sur l'e1RM · meilleur e1RM/)).toBeInTheDocument();
    expect(within(card).getByText(/e1RM du jour \+25 kg · premier e1RM/)).toBeInTheDocument();
    expect(within(card).getByText("Squat : 3 séries faites sur 3 prévues · comme prévu")).toBeInTheDocument();
  });

  it("says when nothing beat the past, and shows a drop in e1RM", async () => {
    const past = workout("past", "2026-11-01T12:00:00Z");
    const now = workout("now", "2026-11-08T12:00:00Z");
    const b0 = block("b0", "past", SQUAT.id);
    const b1 = block("b1", "now", SQUAT.id);
    await localDb.workouts.bulkPut([past, now]);
    await localDb.workoutBlocks.bulkPut([b0, b1]);
    await localDb.workoutSets.bulkPut([set(b0, { load_kg: 100, reps: 5 }), set(b1, { load_kg: 90, reps: 5 })]);
    renderApp("/workout/now");
    const card = await screen.findByRole("region", { name: "Bilan de la séance" });
    expect(card).toHaveTextContent("Pas de nouveau record cette fois.");
    expect(within(card).getByText(/−11,7 kg sur l'e1RM/)).toBeInTheDocument();
    expect(within(card).queryByText("Prévu et fait")).not.toBeInTheDocument();
  });

  it("lists a longer hold as a PR on a timed Exercise", async () => {
    const past = workout("past", "2026-11-01T12:00:00Z");
    const now = workout("now", "2026-11-08T12:00:00Z");
    const b0 = block("b0", "past", HOLD.id);
    const b1 = block("b1", "now", HOLD.id);
    const b2 = block("b2", "now", "unknown-exercise", { position: 1, prescription_id: "rx-gone" });
    await localDb.workouts.bulkPut([past, now]);
    await localDb.workoutBlocks.bulkPut([b0, b1, b2]);
    await localDb.workoutSets.bulkPut([set(b0, { reps: null, duration_s: 10 }), set(b1, { reps: null, duration_s: 12 })]);
    renderApp("/workout/now");
    const card = await screen.findByRole("region", { name: "Bilan de la séance" });
    expect(within(card).getByText("Record de maintien : 12 s (avant 10 s)")).toBeInTheDocument();
  });

  it("shows a first hold, and an exercise matched with a prescription missing from the catalog", async () => {
    const now = workout("now", "2026-11-08T12:00:00Z");
    const b1 = block("b1", "now", HOLD.id, { prescription_id: "rx" });
    await localDb.workouts.put(now);
    await localDb.workoutBlocks.put(b1);
    await localDb.workoutSets.put(set(b1, { reps: null, duration_s: 8 }));
    await localDb.prescriptions.put(prescription("rx", "not-in-catalog", { sets: 2, reps_min: null }));
    renderApp("/workout/now");
    const card = await screen.findByRole("region", { name: "Bilan de la séance" });
    expect(within(card).getByText("Premier maintien : 8 s")).toBeInTheDocument();
    expect(within(card).getByText("Exercice inconnu : 1 séries faites sur 2 prévues")).toBeInTheDocument();
  });

  it("appears once the Workout is finished, and not before", async () => {
    await seed({ finished_at: null });
    const user = userEvent.setup();
    renderApp("/workout/now");
    await user.click(await screen.findByRole("button", { name: "Terminer la séance" }));
    expect(await screen.findByRole("region", { name: "Bilan de la séance" })).toBeInTheDocument();
  });

  it("stays away from an unfinished Workout", async () => {
    await seed({ finished_at: null });
    renderApp("/workout/now");
    await screen.findByRole("button", { name: "Terminer la séance" });
    expect(screen.queryByRole("region", { name: "Bilan de la séance" })).not.toBeInTheDocument();
  });

  it("speaks English too", async () => {
    await seed();
    backend.settings.language = "en";
    await i18n.changeLanguage("en");
    renderApp("/workout/now");
    const card = await screen.findByRole("region", { name: "Workout summary" });
    expect(card).toHaveTextContent("2 new PRs!");
  });
});
