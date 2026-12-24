import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render as rtlRender, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { exercise } from "../catalog/fixtures";
import type { CatalogExercise } from "../catalog/types";
import type { BlockActions } from "./BlockNode";
import { EmomNode } from "./EmomNode";
import type { TimelineItem } from "./groups";
import { SupersetNode } from "./SupersetNode";
import type { WorkoutBlock, WorkoutSet } from "./types";

const AT = "2026-03-02T18:00:00.000Z";

/** A timeline node in its list, with what an open logbook needs (catalog query, links). */
const render = (node: ReactNode) =>
  rtlRender(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ol>{node}</ol>
      </MemoryRouter>
    </QueryClientProvider>,
  );
const SQUAT = exercise("sq", "Squat");
const DIP = exercise("bd", "Bar dip", { load_kind: "bodyweight" });
const EXERCISES: ReadonlyMap<string, CatalogExercise> = new Map([
  [SQUAT.id, SQUAT],
  [DIP.id, DIP],
]);

function block(id: string, exerciseId: string, extra: Partial<WorkoutBlock> = {}): WorkoutBlock {
  return {
    id,
    created_at: AT,
    updated_at: AT,
    deleted_at: null,
    workout_id: "w",
    position: 0,
    kind: "superset",
    exercise_id: exerciseId,
    per_side: false,
    prescription_id: null,
    group_id: "g",
    emom_minutes: null,
    note: null,
    tags: [],
    ...extra,
  };
}

function set(blockId: string, exerciseId: string, position: number, extra: Partial<WorkoutSet> = {}): WorkoutSet {
  return {
    id: `${blockId}-${position}-${extra.side ?? "n"}`,
    created_at: AT,
    updated_at: AT,
    deleted_at: null,
    block_id: blockId,
    exercise_id: exerciseId,
    position,
    side: null,
    set_type: "working",
    load_kg: 20,
    reps: 5,
    duration_s: null,
    rpe: null,
    uncounted: false,
    done_at: null,
    bodyweight_kg: null,
    drop_step: 0,
    missed: false,
    attempt_result: null,
    note: null,
    ...extra,
  };
}

const actions = (): BlockActions => ({
  toggleOpen: vi.fn(),
  update: vi.fn(),
  setType: vi.fn(),
  addDropStep: vi.fn(),
  openVideos: vi.fn(),
  tick: vi.fn(),
  addSet: vi.fn(), addWarmups: vi.fn(),
  deleteSet: vi.fn(),
  setPerSide: vi.fn(),
  deleteBlock: vi.fn(),
});

function superset(done: boolean): TimelineItem {
  const a = block("a", SQUAT.id);
  const b = block("b", "gone", { position: 1 }); // an Exercise no longer in the catalog
  return {
    kind: "superset",
    id: "g",
    minutes: null,
    blocks: [
      { block: a, sets: [set("a", SQUAT.id, 0, { done_at: done ? AT : null })] },
      { block: b, sets: [set("b", "gone", 0, { done_at: done ? AT : null })] },
    ],
  };
}

describe("SupersetNode", () => {
  const props = (item: TimelineItem, open: boolean) => ({
    item,
    open,
    exercises: EXERCISES,
    lastTime: new Map<string, WorkoutSet[]>(),
    bodyweightKg: null,
    actionsFor: actions,
    targetFor: (b: WorkoutBlock) => (b.id === "a" ? { line: "3 × 5 @ 105 kg", load: "105", reps: "5" } : null),
    toggleOpen: vi.fn(),
    addRound: vi.fn(),
    deleteGroup: vi.fn(),
  });

  it("names an Exercise missing from the catalog, and shows each Exercise's target", () => {
    render(<SupersetNode {...props(superset(false), true)} />);
    expect(screen.getByRole("heading", { name: "B · Exercice inconnu" })).toBeInTheDocument();
    expect(screen.getByText("Cible : 3 × 5 @ 105 kg")).toBeInTheDocument();
    expect(screen.getAllByText(/^Cible/)).toHaveLength(1);
  });

  it("offers to log a closed Superset with rounds left", () => {
    render(<SupersetNode {...props(superset(false), false)} />);
    expect(screen.getByRole("button", { name: /^Superset/ })).toHaveTextContent("Noter");
  });

  it("offers to edit once every round is done, with chips for each Exercise", async () => {
    const p = props(superset(true), false);
    render(<SupersetNode {...p} />);
    expect(screen.getByText("Modifier")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Séries de A · Squat" })).toHaveTextContent("A1");
    expect(screen.getByRole("list", { name: "Séries de B · Exercice inconnu" })).toHaveTextContent("B1");
    await userEvent.click(screen.getByRole("button", { name: /^Superset/ }));
    expect(p.toggleOpen).toHaveBeenCalledOnce();
  });
});

function emom(states: ("done" | "missed" | "blank")[], extra: { minutes?: number | null; perSide?: boolean } = {}): TimelineItem {
  const exercises = [DIP.id, "gone"];
  const blocks = exercises.map((id, i) => block(`e${i}`, id, { kind: "emom", position: i, emom_minutes: extra.minutes ?? states.length }));
  const sets = blocks.map(() => [] as WorkoutSet[]);
  states.forEach((state, m) => {
    const i = m % 2;
    const position = Math.floor(m / 2);
    const status = { done_at: state === "done" ? AT : null, missed: state === "missed", load_kg: null };
    const b = blocks[i]!;
    if (extra.perSide) {
      sets[i]!.push(set(b.id, b.exercise_id, position, { ...status, side: "left" }), set(b.id, b.exercise_id, position, { ...status, side: "right" }));
    } else sets[i]!.push(set(b.id, b.exercise_id, position, status));
  });
  return {
    kind: "emom",
    id: "g-emom",
    minutes: extra.minutes === undefined ? states.length : extra.minutes,
    blocks: blocks.map((b, i) => ({ block: b, sets: sets[i]! })),
  };
}

describe("EmomNode", () => {
  const props = (item: TimelineItem, open: boolean) => ({
    item,
    open,
    exercises: EXERCISES,
    toggleOpen: vi.fn(),
    setMinute: vi.fn(),
    updateMinute: vi.fn(),
    deleteGroup: vi.fn(),
  });

  it("is done once no minute is blank, and offers to edit it", () => {
    render(<EmomNode {...props(emom(["done", "missed"]), false)} />);
    expect(screen.getByText("Modifier")).toBeInTheDocument();
    const chips = within(screen.getByRole("list", { name: "Minutes de l'EMOM" })).getAllByRole("listitem");
    expect(chips[0]).toHaveClass("bg-ok");
    expect(chips[1]).toHaveClass("line-through");
  });

  it("asks only for reps on a bodyweight Exercise, names a missing one, and marks a pair together", async () => {
    const p = props(emom(["blank", "blank"], { perSide: true }), true);
    render(<EmomNode {...p} />);
    expect(screen.getByText("A · Bar dip / B · Exercice inconnu")).toBeInTheDocument();
    expect(screen.queryByLabelText("Charge minute 1")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Charge minute 2")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^Minute 1, A · Bar dip : vide/ }));
    expect(p.setMinute).toHaveBeenCalledWith(expect.objectContaining({ minute: 1 }), "done");
    expect((p.setMinute.mock.calls[0]![0] as { sets: WorkoutSet[] }).sets).toHaveLength(2);
  });

  it("shows no minutes when it has no length", () => {
    render(<EmomNode {...props(emom([], { minutes: null }), false)} />);
    expect(screen.getByText("EMOM · 0 min")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Minutes de l'EMOM" })).queryAllByRole("listitem")).toHaveLength(0);
  });
});
