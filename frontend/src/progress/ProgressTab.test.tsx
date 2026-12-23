import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { ME_META_KEY } from "../auth/useMe";
import { CATALOG, SQUAT, WEIGHTED_PULL } from "../catalog/fixtures";
import { localDb } from "../db/local";
import i18n from "../i18n";
import { renderApp } from "../test/render";
import { backend, server } from "../test/server";
import { localDate } from "../workouts/logic";
import { block, referenceMax, set, weighIn, workout } from "./fixtures";

/** Noon, `n` days ago, so the local date never depends on the time zone. */
function daysAgo(n: number): Date {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d;
}

/** An invented log: two squat Workouts, one weighted pull-up Workout, one 8 months old. */
async function seedLog() {
  const w1 = workout("w1", daysAgo(20).toISOString());
  const w2 = workout("w2", daysAgo(10).toISOString());
  const old = workout("old", daysAgo(240).toISOString());
  const sq1 = block("sq1", "w1", SQUAT.id);
  const sq2 = block("sq2", "w2", SQUAT.id);
  const wp = block("wp", "w2", WEIGHTED_PULL.id, { position: 1 });
  const sqOld = block("sqOld", "old", SQUAT.id);
  await localDb.workouts.bulkPut([w1, w2, old]);
  await localDb.workoutBlocks.bulkPut([sq1, sq2, wp, sqOld]);
  await localDb.workoutSets.bulkPut([
    set(sq1, { load_kg: 90, reps: 5 }),
    set(sq2, { load_kg: 105, reps: 5 }),
    set(sq2, { set_type: "warmup", load_kg: 60, reps: 5 }),
    set(wp, { load_kg: 20, reps: 5, bodyweight_kg: 80 }),
    set(sqOld, { load_kg: 80, reps: 5 }),
  ]);
  await localDb.weighIns.bulkPut([weighIn("wi1", localDate(daysAgo(12)), 80), weighIn("wi2", localDate(daysAgo(300)), 78)]);
  await localDb.referenceMaxes.put(referenceMax(SQUAT.id, 120));
}

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});

const card = (name: string) => screen.getByRole("region", { name });

describe("Progress tab", () => {
  it("shows a card per Competition Lift with its PRs, e1RM, Reference Max and sparkline", async () => {
    await seedLog();
    renderApp("/progress");
    expect(await screen.findByRole("heading", { level: 1, name: "Progrès" })).toBeInTheDocument();

    const squat = await screen.findByRole("region", { name: "Squat" });
    expect(within(squat).getByText("PR entraînement").nextSibling).toHaveTextContent("105 kg × 5");
    expect(within(squat).getByText("PR compétition").nextSibling).toHaveTextContent("—");
    expect(within(squat).getByText("e1RM").nextSibling).toHaveTextContent("122,5 kg");
    expect(within(squat).getByText("Max de référence").nextSibling).toHaveTextContent("120 kg");
    // 105 kg ÷ the 80 kg Weigh-in nearest to the PR set.
    expect(within(squat).getByText("PR entraînement").nextSibling).toHaveTextContent("×1,31 PDC");
    expect(within(squat).getByRole("img", { name: "e1RM de Squat sur la période" })).toBeInTheDocument();
    expect(within(squat).getByRole("link", { name: "Squat" })).toHaveAttribute("href", "/exercises/sq");

    const pull = card("Weighted pull-up");
    expect(within(pull).getByText("PR entraînement").nextSibling).toHaveTextContent("+20 kg × 5");
    expect(within(pull).getByText("e1RM").nextSibling).toHaveTextContent("+36,7 kg");
    expect(within(pull).getByText("Max de référence").nextSibling).toHaveTextContent("—");
    // Non-competition Exercises get no card.
    expect(screen.queryByRole("region", { name: "barbell front squat" })).not.toBeInTheDocument();
  });

  it("adds up the estimated Total from current e1RMs, and says no federation is set", async () => {
    await seedLog();
    renderApp("/progress");
    const total = await screen.findByRole("region", { name: "Total" });
    expect(await within(total).findByText("159,2 kg")).toBeInTheDocument();
    expect(within(total).getByText("Meilleur total réel").nextSibling).toHaveTextContent("—");
    expect(total).toHaveTextContent("Aucune fédération choisie");
  });

  it("charts weekly hard sets per Tag and the bodyweight line over the chosen range", async () => {
    await seedLog();
    const user = userEvent.setup();
    renderApp("/progress");
    await user.click(await screen.findByRole("button", { name: "Volume" }));
    const hard = await screen.findByRole("region", { name: "Séries difficiles par semaine" });
    // 6 months: two squat sets (the warm-up is out), one pull-up set on three Tags.
    expect(await within(hard).findByRole("img", { name: "Bas du corps : 2 séries sur la période" })).toBeInTheDocument();
    expect(within(hard).getByRole("img", { name: "Dos : 1 série sur la période" })).toBeInTheDocument();
    expect(within(hard).getByRole("img", { name: "Tractions : 1 série sur la période" })).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "6 mois" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "1 an" }));
    expect(await within(hard).findByRole("img", { name: "Bas du corps : 3 séries sur la période" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "1 mois" }));
    expect(await within(hard).findByRole("img", { name: "Bas du corps : 2 séries sur la période" })).toBeInTheDocument();

    // The range stays when the part changes.
    await user.click(screen.getByRole("button", { name: "Poids" }));
    expect(screen.queryByRole("region", { name: "Séries difficiles par semaine" })).not.toBeInTheDocument();
    expect(within(card("Poids du corps")).getByRole("img", { name: /1 pesée, dernière 80 kg/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "1 an" }));
    expect(within(card("Poids du corps")).getByRole("img", { name: /2 pesées/ })).toBeInTheDocument();
  });

  it("explains every empty view before anything is logged", async () => {
    const user = userEvent.setup();
    renderApp("/progress");
    expect(within(await screen.findByRole("region", { name: "Squat" })).getByText("Pas d'e1RM sur cette période.")).toBeInTheDocument();
    expect(within(card("Total")).getByText("Total estimé (e1RM)").nextSibling).toHaveTextContent("—");
    await user.click(screen.getByRole("button", { name: "Volume" }));
    expect(screen.getByText("Aucune série difficile sur cette période.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Poids" }));
    expect(screen.getByText("Aucune pesée sur cette période.")).toBeInTheDocument();
  });

  it("names the lifts the estimated Total is missing", async () => {
    const w = workout("w", daysAgo(3).toISOString());
    const b = block("b", "w", SQUAT.id);
    await localDb.workouts.put(w);
    await localDb.workoutBlocks.put(b);
    await localDb.workoutSets.put(set(b, { load_kg: 110, reps: 1 }));
    renderApp("/progress");
    expect(await screen.findByText("Sans e1RM : Weighted pull-up.")).toBeInTheDocument();
    expect(within(card("Total")).getByText("110 kg")).toBeInTheDocument();
  });

  it("counts sets of an Exercise with no Tag under their own row", async () => {
    const w = workout("w", daysAgo(3).toISOString());
    const b = block("b", "w", "not-in-catalog");
    await localDb.workouts.put(w);
    await localDb.workoutBlocks.put(b);
    await localDb.workoutSets.put(set(b, { load_kg: 20, reps: 8 }));
    renderApp("/progress?part=volume");
    expect(await screen.findByRole("img", { name: "Sans tag : 1 série sur la période" })).toBeInTheDocument();
  });

  it("says when the catalog has no Competition Lift", async () => {
    await localDb.catalogExercises.clear();
    backend.catalog = { version: "v2", attribution: null, exercises: [] };
    renderApp("/progress");
    expect(await screen.findByText("Aucun mouvement de compétition dans le catalogue.")).toBeInTheDocument();
  });

  it("works with the network down, from the phone's own data", async () => {
    await seedLog();
    await localDb.meta.put({ key: ME_META_KEY, value: { account_id: "a1", email: "me@example.com", athlete_id: "t1" } });
    server.use(http.all("*/api/*", () => HttpResponse.error()));
    renderApp("/progress");
    const squat = await screen.findByRole("region", { name: "Squat" });
    expect(within(squat).getByText("e1RM").nextSibling).toHaveTextContent("122,5 kg");
  });

  it("speaks English too", async () => {
    await seedLog();
    backend.settings.language = "en";
    await i18n.changeLanguage("en");
    renderApp("/progress");
    const squat = await screen.findByRole("region", { name: "Squat" });
    expect(within(squat).getByText("Training PR").nextSibling).toHaveTextContent("×1.31 BW");
    expect(screen.getByRole("button", { name: "6 months" })).toBeInTheDocument();
  });
});
