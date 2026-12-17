// Competition Attempts and the federation's lift slots, through the repo seams (#39).
import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG, SQUAT, WEIGHTED_PULL } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import type { CompetitionResult } from "./logic";

const seams = vi.hoisted(() => ({
  competitions: [] as CompetitionResult[],
  lifts: null as string[][] | null,
}));

vi.mock("./competitions", () => ({
  competitionAttempts: async () => seams.competitions,
  federationLifts: async () => seams.lifts,
}));

const attempt = (id: string, exerciseId: string, kg: number, result: "good" | "no" = "good") => ({
  id,
  exercise_id: exerciseId,
  set_type: "attempt" as const,
  load_kg: kg,
  reps: 1,
  bodyweight_kg: 80,
  attempt_result: result,
});

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
  // Invented meet: squat 140 then 150, weighted pull-up 40 (a 45 No Lift).
  seams.competitions = [
    {
      id: "meet",
      started_at: "2026-10-04T12:00:00Z",
      federation: "example",
      attempts: [attempt("a1", SQUAT.id, 140), attempt("a2", SQUAT.id, 150), attempt("a3", WEIGHTED_PULL.id, 40), attempt("a4", WEIGHTED_PULL.id, 45, "no")],
    },
  ];
  seams.lifts = [[SQUAT.id], [WEIGHTED_PULL.id]];
});

describe("Progress with Competitions (#39 seams)", () => {
  it("shows Competition PRs, the real Total and the federation's estimated Total", async () => {
    renderApp("/progress");
    const squat = await screen.findByRole("region", { name: "Squat" });
    expect(within(squat).getByText("PR compétition").nextSibling).toHaveTextContent("150 kg");
    // Good Lifts feed e1RM: a 150 kg single.
    expect(within(squat).getByText("e1RM").nextSibling).toHaveTextContent("150 kg");
    const pull = screen.getByRole("region", { name: "Weighted pull-up" });
    expect(within(pull).getByText("PR compétition").nextSibling).toHaveTextContent("+40 kg");

    const total = screen.getByRole("region", { name: "Total" });
    expect(within(total).getByText("Meilleur total réel").nextSibling).toHaveTextContent("190 kg");
    expect(within(total).getByText("Total estimé (e1RM)").nextSibling).toHaveTextContent("190 kg");
    expect(total).toHaveTextContent("Total réel du 4 oct. 2026.");
    expect(total).not.toHaveTextContent("Aucune fédération");
  });

  it("names a federation lift missing from the catalog", async () => {
    seams.lifts = [[SQUAT.id], ["not-in-catalog"]];
    renderApp("/progress");
    expect(await screen.findByText("Sans e1RM : Exercice inconnu.")).toBeInTheDocument();
  });

  it("fills the Competition column of the rep-max table", async () => {
    renderApp(`/exercises/${SQUAT.id}`);
    const table = await screen.findByRole("table", { name: "Records de 1 à 10 répétitions" });
    const [, single] = within(table).getAllByRole("row");
    expect(within(single!).getAllByRole("cell").map((c) => c.textContent)).toEqual(["—", "150 kg"]);
  });
});
