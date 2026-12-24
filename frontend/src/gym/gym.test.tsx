import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG, CURL, SQUAT, WEIGHTED_PULL } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addBlock, addGroup, finishWorkout, liveSets, startWorkout, updateSet } from "../workouts/repo";
import { REST_KEY, REST_LENGTHS_KEY } from "./rest";

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});

async function gym(...ids: string[]) {
  const workout = await startWorkout(localDb, new Date());
  const blocks = [];
  for (const id of ids) blocks.push(await addBlock(localDb, workout.id, id, new Date()));
  return { workout, blocks, open: () => renderApp(`/workout/${workout.id}/gym`) };
}
/** Past the moment in which a second tap is ignored. */
const settle = () => new Promise((r) => setTimeout(r, 450));
async function tap(user: ReturnType<typeof userEvent.setup>, name: string | RegExp) {
  const button = await screen.findByRole("button", { name });
  await settle();
  await user.click(button);
}

describe("warm-ups and the Program's rest", () => {
  it("adds the warm-ups offered before the working sets, and takes one out", async () => {
    const user = userEvent.setup();
    const { blocks, open } = await gym(SQUAT.id);
    for (const s of await liveSets(localDb, blocks[0]!.id)) await updateSet(localDb, s.id, { load_kg: 60, reps: 5 }, new Date());
    open();
    await user.click(await screen.findByRole("button", { name: "+ Échauffement" }));
    const sheet = within(await screen.findByRole("dialog", { name: /Échauffement.: Squat/ }));
    expect(sheet.getByText("Pour monter à 60 kg. Change ce que tu veux.")).toBeInTheDocument();
    await user.click(sheet.getAllByRole("button", { name: "Une rep de plus" })[0]!);
    await user.click(sheet.getByRole("button", { name: "Retirer l'échauffement 3" }));
    await user.click(sheet.getByRole("button", { name: "Ajouter 2 séries" }));

    expect(await screen.findByText("Échauffement 1 sur 2")).toBeInTheDocument();
    const sets = await liveSets(localDb, blocks[0]!.id);
    expect(sets.map((s) => [s.position, s.set_type, s.load_kg, s.reps])).toEqual([
      [0, "warmup", 30, 6],
      [1, "warmup", 40, 3],
      [2, "working", 60, 5],
      [3, "working", 60, 5],
      [4, "working", 60, 5],
    ]);
    await tap(user, "Série faite");
    expect(await screen.findByRole("timer")).toHaveTextContent(/^1:/);
    await tap(user, "Je repars");
    expect(await screen.findByText("Échauffement 2 sur 2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retirer" }));
    expect(await screen.findByText("Série 1 sur 3")).toBeInTheDocument();
    await tap(user, "Série faite");
    await tap(user, "Je repars");
    expect(await screen.findByText("Série 2 sur 3")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ Échauffement" })).not.toBeInTheDocument();
  }, 15_000);

  it("rests as long as the Program says, and keeps a change to this Exercise of this Workout", async () => {
    const user = userEvent.setup();
    const { blocks, open } = await gym(CURL.id);
    const rx = { id: "rx", exercise_id: CURL.id, note: "Lent · Repos: 2 min 30", reps_min: 8, reps_max: null, amrap: false, load_kg: null, percent_min: null, percent_max: null, rpe_min: null, rpe_max: null, sets: 3, per_side: false, emom_minutes: null, superset_group: null, position: 0, session_id: "s", created_at: "", updated_at: "", deleted_at: null };
    await localDb.prescriptions.put(rx);
    await localDb.workoutBlocks.update(blocks[0]!.id, { prescription_id: "rx" });
    await localDb.meta.put({ key: REST_LENGTHS_KEY, value: { [CURL.id]: 60 } });
    open();
    await tap(user, "Série faite");
    expect(await screen.findByRole("timer")).toHaveTextContent(/^2:(30|2\d)/);
    expect(screen.getByText("Prévu par ton programme : 2:30")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "+15 s" }));
    await waitFor(async () => expect((await localDb.meta.get(REST_LENGTHS_KEY))?.value).toEqual({ [CURL.id]: 60, [blocks[0]!.id]: 165 }));
    await tap(user, "Je repars");
    await tap(user, "Série faite");
    expect(await screen.findByRole("timer")).toHaveTextContent(/^2:4/);
  }, 15_000);
});

describe("Gym Mode", () => {
  it("opens from the running Workout, logs the set shown, then rests", async () => {
    const user = userEvent.setup();
    const { workout, blocks } = await gym(WEIGHTED_PULL.id);
    const [first] = await liveSets(localDb, blocks[0]!.id);
    await updateSet(localDb, first!.id, { load_kg: 25, reps: 5 }, new Date());
    renderApp(`/workout/${workout.id}`);
    await user.click(await screen.findByRole("link", { name: "Mode salle" }));

    expect(await screen.findByText("Série 1 sur 3")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Programme" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Charge")).toHaveValue("+25");
    await user.click(screen.getByRole("button", { name: "Plus lourd" }));
    await user.click(screen.getByRole("button", { name: "Plus lourd" }));
    expect(screen.getByLabelText("Charge")).toHaveValue("+30");
    expect(await screen.findByText("25 + 5")).toBeInTheDocument();
    await tap(user, "Série faite");

    expect(await screen.findByRole("timer")).toHaveTextContent(/^[23]:/);
    await user.click(screen.getByRole("button", { name: "Une rep de moins" }));
    await user.click(screen.getByRole("button", { name: "RPE 8,5" }));
    expect(await screen.findByText("Encore 1 ou 2 reps en réserve")).toBeInTheDocument();
    await waitFor(async () => expect((await liveSets(localDb, blocks[0]!.id))[0]).toMatchObject({ load_kg: 30, reps: 4, rpe: 8.5, done_at: expect.any(String) }));

    await tap(user, "Je repars");
    expect(await screen.findByText("Série 2 sur 3")).toBeInTheDocument();
    expect(screen.getByLabelText("Charge")).toHaveValue("+30");
    expect(screen.getByText("Comme ta série d'avant")).toBeInTheDocument();
  });

  it("ignores a double tap", async () => {
    const user = userEvent.setup();
    const { blocks, open } = await gym(SQUAT.id);
    open();
    const done = await screen.findByRole("button", { name: "Série faite" });
    await settle();
    await user.dblClick(done);
    expect(await screen.findByRole("timer")).toBeInTheDocument();
    expect((await liveSets(localDb, blocks[0]!.id)).filter((s) => s.done_at !== null)).toHaveLength(1);
  });

  it("types a load, keeps an invalid one out, and saves what is shown", async () => {
    const user = userEvent.setup();
    const { blocks, open } = await gym(SQUAT.id);
    open();
    const load = await screen.findByLabelText("Charge");
    expect(load).toHaveValue("—");
    await user.click(load);
    await user.type(load, "62,5");
    await user.tab();
    expect(load).toHaveValue("62,5");
    await user.click(screen.getByRole("button", { name: "Une rep de plus" }));
    await waitFor(async () => expect((await liveSets(localDb, blocks[0]!.id))[0]).toMatchObject({ load_kg: 62.5, reps: 1 }));
    await user.clear(load);
    await user.type(load, "x");
    expect(load).toHaveAttribute("aria-invalid", "true");
  });

  it("does not rest inside a Superset round, and asks about both sets after it", async () => {
    const user = userEvent.setup();
    const { workout, open } = await gym();
    await addGroup(localDb, workout.id, "superset", [SQUAT.id, CURL.id], new Date());
    open();
    await tap(user, "Série faite");
    expect(await screen.findByRole("heading", { name: "dumbbell curl" })).toBeInTheDocument();
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    await tap(user, "Série faite");
    await screen.findByRole("timer");
    expect(screen.getAllByRole("group", { name: /^Comment s'est passée/ })).toHaveLength(2);
  });

  it("remembers the rest chosen, survives a reload, and takes the set back", async () => {
    const user = userEvent.setup();
    const { blocks, open } = await gym(CURL.id);
    const { unmount } = open();
    await tap(user, "Série faite");
    await user.click(await screen.findByRole("button", { name: "+15 s" }));
    await waitFor(async () => expect((await localDb.meta.get(REST_LENGTHS_KEY))?.value).toEqual({ [CURL.id]: 135 }));
    unmount();
    open();
    expect(await screen.findByRole("timer")).toHaveTextContent("2:1");
    await tap(user, "Annuler");
    expect(await screen.findByText("Série 1 sur 3")).toBeInTheDocument();
    expect((await liveSets(localDb, blocks[0]!.id)).every((s) => s.done_at === null)).toBe(true);
    await waitFor(async () => expect((await localDb.meta.get(REST_KEY))?.value).toBeNull());
  });

  it("buzzes once when the rest is over", async () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
    const user = userEvent.setup();
    const { workout, blocks, open } = await gym(CURL.id);
    await localDb.meta.put({ key: REST_LENGTHS_KEY, value: { [CURL.id]: 1 } });
    open();
    await tap(user, "Série faite");
    expect(await screen.findByText("C'est reparti")).toBeInTheDocument();
    await waitFor(() => expect(vibrate).toHaveBeenCalledTimes(1));
    await settle();
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(workout.id && blocks).toHaveLength(1);
    Reflect.deleteProperty(navigator, "vibrate");
  });

  it("jumps to another Exercise when a rack is taken, then comes back", async () => {
    const user = userEvent.setup();
    const { blocks, open } = await gym(SQUAT.id, CURL.id);
    for (const s of (await liveSets(localDb, blocks[1]!.id)).slice(1)) await updateSet(localDb, s.id, { reps: 1 }, new Date());
    open();
    await user.click(await screen.findByRole("button", { name: "Exercices" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /dumbbell curl/ }));
    expect(await screen.findByRole("heading", { name: "dumbbell curl" })).toBeInTheDocument();
    for (let i = 0; i < 3; i++) {
      await tap(user, "Série faite");
      await tap(user, "Je repars");
    }
    expect(await screen.findByRole("heading", { name: "Squat" })).toBeInTheDocument();
  });

  it("ends the Workout after the last set, and leaves a finished one alone", async () => {
    const user = userEvent.setup();
    const { workout, open } = await gym(CURL.id);
    const { unmount } = open();
    for (let i = 0; i < 3; i++) {
      await tap(user, "Série faite");
      if (i === 2) expect(await screen.findByText("C'était la dernière série")).toBeInTheDocument();
      await tap(user, i < 2 ? "Je repars" : "Voir la fin");
    }
    await user.click(await screen.findByRole("button", { name: "Terminer la séance" }));
    expect(await screen.findByText(/^Terminée/)).toBeInTheDocument();
    expect((await localDb.workouts.get(workout.id))?.finished_at).not.toBeNull();
    unmount();
    open();
    expect(await screen.findByText(/^Terminée/)).toBeInTheDocument();
  }, 20_000);

  it("runs an EMOM on its own clock, and goes on with the arrows", async () => {
    const user = userEvent.setup();
    const { workout, open } = await gym();
    await addGroup(localDb, workout.id, "emom", [CURL.id], new Date(), { minutes: 2 });
    await addBlock(localDb, workout.id, SQUAT.id, new Date());
    open();
    expect(await screen.findByRole("button", { name: "Démarrer" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Série faite" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Série suivante" }));
    expect(await screen.findByRole("heading", { name: "Squat" })).toBeInTheDocument();
  });

  it("says so when there is nothing to do", async () => {
    const { workout, open } = await gym();
    const { unmount } = open();
    expect(await screen.findByText("Rien à faire")).toBeInTheDocument();
    unmount();
    await finishWorkout(localDb, workout.id, new Date());
  });

  it("chooses the plates of the gym", async () => {
    const user = userEvent.setup();
    const { blocks, open } = await gym(WEIGHTED_PULL.id);
    const [first] = await liveSets(localDb, blocks[0]!.id);
    await updateSet(localDb, first!.id, { load_kg: 25 }, new Date());
    open();
    await user.click(await screen.findByRole("button", { name: /À la ceinture/ }));
    await user.click(screen.getByRole("button", { name: "25 kg" }));
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    expect(screen.getByRole("button", { name: /À la ceinture/ })).toHaveTextContent("20 + 5");
  });
});
