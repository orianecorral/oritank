import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CATALOG, CURL, SQUAT } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { REST_KEY, REST_LENGTHS_KEY, type Rest } from "../gym/rest";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addBlock, finishWorkout, liveSets, startWorkout, updateSet } from "../workouts/repo";
import { applyEvents } from "./apply";
import type { BannerPlan } from "./plan";
import { type BannerEvent, listenToShell, SHELL_VERSION } from "./shell";

/** Stands for the Android app: hands over a port and remembers what the page says. */
function connect(origin = "android-app://localhost") {
  const { port1, port2 } = new MessageChannel();
  const said: { type: string; plan?: BannerPlan | null; acked?: number }[] = [];
  port1.onmessage = (e) => said.push(JSON.parse(String(e.data)));
  const event = new MessageEvent("message", { data: "", origin });
  Object.defineProperty(event, "ports", { value: [port2] });
  window.shellHandover = event;
  window.dispatchEvent(new Event("shell-handover"));
  const say = (type: string, events: BannerEvent[]) => port1.postMessage(JSON.stringify({ app: "oritank", type, version: SHELL_VERSION, events }));
  return { said, say, plans: () => said.filter((m) => m.type === "plan") };
}

let stop: () => void;
beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
  delete window.shellHandover;
  stop = listenToShell();
});
afterEach(() => stop());

async function squats() {
  const workout = await startWorkout(localDb, new Date());
  const squat = await addBlock(localDb, workout.id, SQUAT.id, new Date());
  await addBlock(localDb, workout.id, CURL.id, new Date());
  const sets = await liveSets(localDb, squat.id);
  await updateSet(localDb, sets[0]!.id, { load_kg: 60, reps: 5 }, new Date());
  return { workout, sets };
}

describe("the Android banner", () => {
  it("is told the whole Workout, later sets as they will be", async () => {
    const { workout, sets } = await squats();
    renderApp("/program");
    const app = connect();
    app.say("hello", []);
    await waitFor(() => expect(app.plans().at(-1)?.plan?.steps).toHaveLength(6));
    const plan = app.plans().at(-1)!.plan!;
    expect(plan).toMatchObject({ workoutId: workout.id, current: sets[0]!.id, rest: null });
    expect(plan.steps[1]).toMatchObject({ id: sets[1]!.id, name: "Squat", line: "60 × 5 · Série 2 sur 3", done: false, tickable: true, fill: { load_kg: 60, reps: 5 } });
    expect(plan.steps[1]!.rest).toMatchObject({ workoutId: workout.id, seconds: 180, lastId: sets[1]!.id });

    await act(() => finishWorkout(localDb, workout.id, new Date()));
    await userEvent.setup().click(screen.getByRole("button", { name: /synchronis|attente/ }));
    await waitFor(() => expect(app.plans().at(-1)?.plan).toBeNull());
  });

  it("writes down what was tapped while the page slept, then says so", async () => {
    const { workout, sets } = await squats();
    renderApp(`/workout/${workout.id}/gym`);
    await screen.findByText("Série 1 sur 3");
    const app = connect();
    const at = Date.now() + 5_000;
    const rest: Rest = { workoutId: workout.id, setIds: [sets[1]!.id], lastId: sets[1]!.id, startedAt: at + 1, seconds: 200, key: SQUAT.id };
    app.say("hello", [
      { n: at, kind: "done", at, id: sets[0]!.id, fill: { load_kg: 60, reps: 5, duration_s: null }, rest: null },
      { n: at + 1, kind: "done", at: at + 1, id: sets[1]!.id, fill: { load_kg: 60, reps: 5, duration_s: null }, rest: { ...rest, seconds: 180 } },
      { n: at + 2, kind: "resize", at: at + 2, rest },
    ]);
    await waitFor(() => expect(app.plans().at(-1)?.acked).toBe(at + 2));
    expect(app.plans().at(-1)!.plan).toMatchObject({ current: sets[2]!.id, rest: { seconds: 200 } });
    const after = await liveSets(localDb, sets[0]!.block_id);
    expect(after.map((s) => [s.load_kg, s.reps, s.done_at])).toEqual([
      [60, 5, new Date(at).toISOString()],
      [60, 5, new Date(at + 1).toISOString()],
      [null, null, null],
    ]);
    // The screen open behind follows.
    expect(await screen.findByRole("timer")).toBeInTheDocument();
    expect((await localDb.meta.get(REST_LENGTHS_KEY))?.value).toEqual({ [SQUAT.id]: 200 });
  });

  it("counts a tap once, and never unticks", async () => {
    const { sets } = await squats();
    const tap: BannerEvent = { n: Date.now(), kind: "done", at: Date.now(), id: sets[0]!.id, rest: null };
    const kind = () => "external" as const;
    expect(await applyEvents(localDb, [tap], kind)).toBe(tap.n);
    const done = (await localDb.workoutSets.get(sets[0]!.id))!.done_at;
    expect(done).not.toBeNull();
    await applyEvents(localDb, [tap, { ...tap, n: tap.n + 1 }, { ...tap, n: tap.n + 2, id: "gone" }], kind);
    expect((await localDb.workoutSets.get(sets[0]!.id))!.done_at).toBe(done);
    expect((await localDb.meta.get(REST_KEY))?.value).toBeNull();
  });

  it("listens to the app only", async () => {
    await squats();
    renderApp("/program");
    const page = connect("https://example.com");
    page.say("hello", []);
    await screen.findByRole("navigation");
    await new Promise((r) => setTimeout(r, 200));
    expect(page.said).toEqual([]);
  });

  it("shows in Settings that the app is there", async () => {
    renderApp("/settings");
    await screen.findByRole("button", { name: "Se déconnecter" });
    expect(screen.queryByText("Appli Android")).toBeNull();
    connect().say("hello", []);
    expect(await screen.findByText(/^Installée/)).toBeInTheDocument();
  });
});
