import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG, exercise, SQUAT, WEIGHTED_PULL } from "../catalog/fixtures";
import { localDb } from "../db/local";
import i18n from "../i18n";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { block, set, workout } from "./fixtures";

const HOLD = exercise("fl", "front lever hold", { load_kind: "timed" });

function daysAgo(n: number): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d.toISOString();
}

/** Two weighted pull-up Workouts (invented numbers); the second has an Uncounted heavy set. */
async function seedPulls() {
  const w1 = workout("w1", daysAgo(30));
  const w2 = workout("w2", daysAgo(10));
  const b1 = block("b1", "w1", WEIGHTED_PULL.id);
  const b2 = block("b2", "w2", WEIGHTED_PULL.id);
  await localDb.workouts.bulkPut([w1, w2]);
  await localDb.workoutBlocks.bulkPut([b1, b2]);
  await localDb.workoutSets.bulkPut([
    set(b1, { set_type: "warmup", load_kg: 0, reps: 5, bodyweight_kg: 80 }),
    set(b1, { load_kg: 20, reps: 5, bodyweight_kg: 80 }),
    set(b2, { load_kg: 30, reps: 3, bodyweight_kg: 80 }),
    set(b2, { load_kg: 45, reps: 3, bodyweight_kg: 80, uncounted: true }),
  ]);
}

beforeEach(async () => {
  backend.signedIn = true;
  const catalog = [...CATALOG, HOLD];
  backend.catalog = { version: "v1", attribution: null, exercises: catalog };
  await localDb.catalogExercises.bulkPut(catalog);
});

const progress = () => screen.getByRole("region", { name: "Progrès" });

describe("Exercise Sheet Progress section", () => {
  it("draws the e1RM curve with PRs marked, switchable between added load and total mass", async () => {
    await seedPulls();
    const user = userEvent.setup();
    renderApp(`/exercises/${WEIGHTED_PULL.id}`);
    const curve = await screen.findByRole("img", { name: "Courbe d'e1RM (Charge ajoutée) : 2 séances, 2 records" });
    // Added load: the best e1RM is 110 kg × 3 → 121 kg total, 41 kg added.
    expect(curve).toHaveTextContent("+41 kg");
    await user.click(within(progress()).getByRole("button", { name: "Masse totale" }));
    const total = await screen.findByRole("img", { name: /Masse totale/ });
    expect(total).toHaveTextContent("121 kg");
    expect(within(progress()).getByRole("button", { name: "Masse totale" })).toHaveAttribute("aria-pressed", "true");
  });

  it("fills the 1–10 rep-max table, Uncounted Sets left out", async () => {
    await seedPulls();
    renderApp(`/exercises/${WEIGHTED_PULL.id}`);
    const table = await screen.findByRole("table", { name: "Records de 1 à 10 répétitions" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(11);
    expect(within(rows[3]!).getAllByRole("cell").map((c) => c.textContent)).toEqual(["+30 kg", "—"]);
    expect(within(rows[5]!).getAllByRole("cell").map((c) => c.textContent)).toEqual(["+20 kg", "—"]);
    expect(within(rows[1]!).getAllByRole("cell").map((c) => c.textContent)).toEqual(["—", "—"]);
  });

  it("lists past sets newest first, warm-ups named and Uncounted Sets greyed out", async () => {
    await seedPulls();
    renderApp(`/exercises/${WEIGHTED_PULL.id}`);
    await screen.findByText("Séries passées");
    const uncounted = await screen.findByText(/\+45 × 3/);
    expect(uncounted).toHaveAttribute("data-uncounted");
    expect(uncounted).toHaveTextContent("non comptée");
    expect(screen.getByText(/\+30 × 3/)).not.toHaveAttribute("data-uncounted");
    expect(screen.getByText(/× 5 · échauffement/)).toBeInTheDocument();
    const links = within(progress()).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/workout/w2", "/workout/w1"]);
  });

  it("follows the range picker", async () => {
    await seedPulls();
    const user = userEvent.setup();
    renderApp(`/exercises/${WEIGHTED_PULL.id}`);
    await screen.findByRole("img", { name: /2 séances/ });
    await user.click(within(progress()).getByRole("button", { name: "3 mois" }));
    expect(await screen.findByRole("img", { name: /2 séances/ })).toBeInTheDocument();
    await user.click(within(progress()).getByRole("button", { name: "Tout" }));
    expect(screen.getByRole("button", { name: "Tout" })).toHaveAttribute("aria-pressed", "true");
  });

  it("has no scale switch for a barbell lift, and says when nothing is logged", async () => {
    renderApp(`/exercises/${SQUAT.id}`);
    expect(await screen.findByText("Pas encore d'e1RM sur cette période.")).toBeInTheDocument();
    expect(screen.getByText("Aucune série sur cette période.")).toBeInTheDocument();
    expect(within(progress()).queryByRole("button", { name: "Masse totale" })).not.toBeInTheDocument();
  });

  it("shows only past sets for a timed Exercise", async () => {
    const w = workout("w", daysAgo(2));
    const b = block("b", "w", HOLD.id);
    await localDb.workouts.put(w);
    await localDb.workoutBlocks.put(b);
    await localDb.workoutSets.put(set(b, { reps: null, duration_s: 12 }));
    renderApp(`/exercises/${HOLD.id}`);
    expect(await screen.findByText("12 s")).toBeInTheDocument();
    expect(screen.queryByText("Courbe d'e1RM")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("speaks English too", async () => {
    await seedPulls();
    backend.settings.language = "en";
    await i18n.changeLanguage("en");
    renderApp(`/exercises/${WEIGHTED_PULL.id}`);
    expect(await screen.findByRole("img", { name: "e1RM curve (Added load): 2 Workouts, 2 PRs" })).toBeInTheDocument();
  });
});
