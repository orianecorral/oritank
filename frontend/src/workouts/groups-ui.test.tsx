import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG, CURL, SQUAT, WEIGHTED_PULL } from "../catalog/fixtures";
import { localDb } from "../db/local";
import i18n from "../i18n";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { MAX_DROP_STEP, addBlock, addDropStep, addGroup, addWeighIn, liveSets, setSetType, startWorkout } from "./repo";

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});

const table = (name: string) => screen.findByRole("table", { name: `Carnet de ${name}` });
const rows = (t: HTMLElement) => within(t).getAllByRole("row").slice(1);

async function setsOf(workoutId: string) {
  const blocks = (await localDb.workoutBlocks.where("workout_id").equals(workoutId).toArray()).filter((b) => !b.deleted_at);
  blocks.sort((a, b) => a.position - b.position);
  return Promise.all(blocks.map(async (b) => ({ block: b, sets: await liveSets(localDb, b.id) })));
}

describe("Supersets", () => {
  it("builds a Superset mid-Workout, adds a round, logs it and removes it", async () => {
    const user = userEvent.setup();
    const workout = await startWorkout(localDb, new Date());
    renderApp(`/workout/${workout.id}`);

    await user.click(await screen.findByRole("button", { name: "+ Superset ou EMOM" }));
    const builder = screen.getByRole("region", { name: "Nouveau superset ou EMOM" });
    const create = within(builder).getByRole("button", { name: "Ajouter" });
    expect(create).toBeDisabled();
    expect(within(builder).getByText("Un superset demande au moins deux exercices.")).toBeInTheDocument();

    const search = within(builder).getByRole("searchbox");
    await user.type(search, "squat");
    await user.click(within(await within(builder).findByRole("list", { name: "Résultats" })).getByRole("button", { name: /^Squat/ }));
    await user.type(search, "curl");
    await user.click(within(await within(builder).findByRole("list", { name: "Résultats" })).getAllByRole("button")[0]!);
    await user.type(search, "pull");
    await user.click(within(await within(builder).findByRole("list", { name: "Résultats" })).getAllByRole("button")[0]!);
    expect(within(builder).getByText("C · Weighted pull-up")).toBeInTheDocument();
    await user.click(within(builder).getByRole("button", { name: "Retirer Weighted pull-up" }));
    expect(within(builder).queryByText(/Weighted pull-up/)).not.toBeInTheDocument();
    await user.click(create);

    const a = await table("A · Squat");
    const b = await table("B · dumbbell curl");
    expect(screen.getByTestId("superset-rail")).toBeInTheDocument();
    expect(rows(a)).toHaveLength(3);
    expect(rows(b)).toHaveLength(3);
    // A group has no per-block "+ Série" or block delete: rounds and the group go whole.
    expect(screen.queryByRole("button", { name: "+ Série" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "+ Tour" }));
    await waitFor(() => expect(rows(a)).toHaveLength(4));
    expect(rows(b)).toHaveLength(4);

    const [sa, sb] = await setsOf(workout.id);
    expect(sa!.block).toMatchObject({ kind: "superset", group_id: sb!.block.group_id, exercise_id: SQUAT.id });
    expect(sb!.block.exercise_id).toBe(CURL.id);

    // Ticking every round of both Exercises finishes the Superset: it closes to chips.
    for (const t of [a, b]) {
      for (const n of [1, 2, 3, 4]) {
        await user.click(within(t).getByLabelText(`Série ${n} faite`));
        if (t === b && n === 4) break; // the last tick closes the Superset
        await waitFor(() => expect(within(t).getByLabelText(`Série ${n} faite`)).toHaveAttribute("aria-pressed", "true"));
      }
    }
    expect(await screen.findByRole("list", { name: "Séries de A · Squat" })).toHaveTextContent("A1");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Superset/ }));
    await user.click(await screen.findByRole("button", { name: "Retirer" }));
    await user.click(screen.getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(screen.queryByTestId("superset-rail")).not.toBeInTheDocument());
    expect(await setsOf(workout.id)).toHaveLength(0);
  }, 20_000); // eight ticks through the UI: slow under coverage

  it("closes a Superset whose last sets are ticked faster than the screen refreshes", async () => {
    const workout = await startWorkout(localDb, new Date());
    await addGroup(localDb, workout.id, "superset", [SQUAT.id, CURL.id], new Date());
    renderApp(`/workout/${workout.id}`);
    // Opened by hand, so it no longer just follows the first item not done.
    await table("A · Squat");
    fireEvent.click(screen.getByRole("button", { name: /^Superset/ }));
    await screen.findByRole("list", { name: "Séries de A · Squat" });
    fireEvent.click(screen.getByRole("button", { name: /^Superset/ }));
    const ticks = [await table("A · Squat"), await table("B · dumbbell curl")].flatMap((t) =>
      [1, 2, 3].map((n) => within(t).getByLabelText(`Série ${n} faite`)),
    );
    for (const tick of ticks) fireEvent.click(tick);
    await waitFor(() => expect(screen.queryByRole("table")).not.toBeInTheDocument());
    expect(screen.getByRole("list", { name: "Séries de A · Squat" })).toHaveTextContent("A1");
  });

  it("cancels the builder without adding anything", async () => {
    const user = userEvent.setup();
    const workout = await startWorkout(localDb, new Date());
    renderApp(`/workout/${workout.id}`);
    await user.click(await screen.findByRole("button", { name: "+ Superset ou EMOM" }));
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.getByRole("button", { name: "+ Superset ou EMOM" })).toBeInTheDocument();
    expect(await setsOf(workout.id)).toHaveLength(0);
  });
});

describe("Drop Sets", () => {
  it("turns a set into a Drop Set, adds and removes steps, and ticks every step together", async () => {
    const user = userEvent.setup();
    const workout = await startWorkout(localDb, new Date());
    await addBlock(localDb, workout.id, SQUAT.id, new Date());
    renderApp(`/workout/${workout.id}`);
    const logbook = await table("Squat");

    for (const type of ["travail", "échauffement", "AMRAP"]) {
      const label = type === "échauffement" ? "É1" : "1";
      await user.click(await screen.findByRole("button", { name: new RegExp(`Série ${label}, ${type}`) }));
    }
    await waitFor(() => expect(screen.getByRole("button", { name: /Série 1, dégressive/ })).toHaveTextContent("Dég"));
    // The set and its second step, then the "+ Palier" row, then sets 2 and 3.
    await waitFor(() => expect(rows(logbook)).toHaveLength(5));
    expect(screen.getByLabelText("Charge série 1 palier 2")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Ajouter un palier à la série 1" }));
    await waitFor(() => expect(screen.getByLabelText("Charge série 1 palier 3")).toBeInTheDocument());
    await user.click(screen.getByLabelText("Supprimer la série 1 palier 3"));
    await waitFor(() => expect(screen.queryByLabelText("Charge série 1 palier 3")).not.toBeInTheDocument());

    await user.type(screen.getByLabelText("Charge série 1"), "105");
    await user.type(screen.getByLabelText("Reps série 1"), "5");
    await user.clear(screen.getByLabelText("Charge série 1 palier 2"));
    await user.type(screen.getByLabelText("Charge série 1 palier 2"), "80");
    await user.type(screen.getByLabelText("Reps série 1 palier 2"), "6");
    await user.click(screen.getByLabelText("Série 1 faite"));
    await waitFor(async () => {
      const [squat] = await setsOf(workout.id);
      const drop = squat!.sets.filter((s) => s.position === 0);
      expect(drop.map((s) => s.drop_step)).toEqual([0, 1]);
      expect(drop.every((s) => s.done_at !== null)).toBe(true);
    });

    // Uncounted is set on the set, not on each step.
    expect(screen.queryByLabelText("Série 1 palier 2 non comptée")).not.toBeInTheDocument();
    await user.click(screen.getByLabelText("Série 1 non comptée"));
    await waitFor(async () => expect((await setsOf(workout.id))[0]!.sets[0]!.uncounted).toBe(true));

    // Back to working: the later step goes.
    await user.click(screen.getByRole("button", { name: /Série 1, dégressive/ }));
    await waitFor(() => expect(screen.queryByLabelText("Charge série 1 palier 2")).not.toBeInTheDocument());
    expect(rows(logbook)).toHaveLength(3);
  });

  it("offers no step past the last one the server keeps", async () => {
    const workout = await startWorkout(localDb, new Date());
    const block = await addBlock(localDb, workout.id, SQUAT.id, new Date());
    const [first] = await liveSets(localDb, block.id);
    await setSetType(localDb, first!.id, "drop", new Date());
    for (let i = 1; i < MAX_DROP_STEP; i++) await addDropStep(localDb, first!.id, new Date());
    renderApp(`/workout/${workout.id}`);
    expect(await screen.findByLabelText(`Charge série 1 palier ${MAX_DROP_STEP + 1}`)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ajouter un palier à la série 1" })).not.toBeInTheDocument();
  });

  it("shows a closed Drop Set's step count on its chip", async () => {
    const user = userEvent.setup();
    const workout = await startWorkout(localDb, new Date());
    await addBlock(localDb, workout.id, SQUAT.id, new Date());
    renderApp(`/workout/${workout.id}`);
    await table("Squat");
    for (const type of ["travail", "échauffement", "AMRAP"]) {
      const label = type === "échauffement" ? "É1" : "1";
      await user.click(await screen.findByRole("button", { name: new RegExp(`Série ${label}, ${type}`) }));
    }
    await screen.findByLabelText("Charge série 1 palier 2");
    await user.click(screen.getByRole("button", { name: /Squat/ }));
    expect(await screen.findByRole("list", { name: "Séries de Squat" })).toHaveTextContent("2 paliers");
  });
});

describe("EMOM", () => {
  const T0 = Date.UTC(2026, 2, 2, 18);
  let beeps = 0;
  let locks: { released: boolean }[] = [];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(T0);
    beeps = 0;
    locks = [];
    class FakeContext {
      state = "running";
      currentTime = 0;
      destination = {};
      resume = () => Promise.resolve();
      createGain() {
        return { gain: { value: 1 }, connect: (d: unknown) => d };
      }
      createOscillator() {
        return {
          frequency: { value: 0 },
          connect: (g: { connect: (d: unknown) => unknown }) => g,
          start: () => void (beeps += 1),
          stop: () => undefined,
        };
      }
    }
    vi.stubGlobal("AudioContext", FakeContext);
    const request = () => {
      const lock = { released: false, release: () => ((lock.released = true), Promise.resolve()) };
      locks.push(lock);
      return Promise.resolve(lock);
    };
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: undefined });
  });

  const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  async function openEmom(minutes = 4, exerciseIds = [WEIGHTED_PULL.id, SQUAT.id]) {
    const workout = await startWorkout(localDb, new Date());
    await addWeighIn(localDb, 70, "2026-03-02", new Date());
    const group = await addGroup(localDb, workout.id, "emom", exerciseIds, new Date(), { minutes });
    renderApp(`/workout/${workout.id}`);
    await screen.findByRole("timer");
    return { workout, group };
  }

  it("runs the clock with a beep each minute and the screen kept on, and never logs on its own", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { workout } = await openEmom();
    expect(screen.getByText("EMOM · 4 min")).toBeInTheDocument();
    expect(screen.getByRole("timer")).toHaveTextContent("1:00");
    expect(screen.queryByRole("button", { name: /Minute 1 faite/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Démarrer" }));
    expect(beeps).toBe(1);
    // One for the running Workout, one for the clock.
    await waitFor(() => expect(locks).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Minute 1 faite ✓" })).toBeInTheDocument();

    await advance(15_000);
    expect(screen.getByRole("timer")).toHaveTextContent("0:45");
    await advance(50_000);
    expect(screen.getByText("Minute 2 / 4")).toBeInTheDocument();
    expect(beeps).toBe(2);

    // Pause holds the time exactly and lets go of the clock's own lock.
    await user.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(locks.map((l) => l.released)).toEqual([false, true]));
    const paused = screen.getByRole("timer").textContent;
    await advance(120_000);
    expect(screen.getByRole("timer")).toHaveTextContent(paused!);
    await user.click(screen.getByRole("button", { name: "Reprendre" }));
    await advance(5_000);
    expect(screen.getByRole("timer")).toHaveTextContent("0:50");

    // To the end: the minutes passed, and none was marked.
    await advance(4 * 60_000);
    expect(screen.getByText("EMOM terminé")).toBeInTheDocument();
    const all = (await setsOf(workout.id)).flatMap((b) => b.sets);
    expect(all).toHaveLength(4);
    expect(all.every((s) => s.done_at === null && !s.missed)).toBe(true);
  });

  it("marks the current minute done, and cycles any minute done → missed → blank", async () => {
    // `delay` moves the clock at each key: the sync tells edits of one set apart by their time,
    // so two edits at the same frozen instant could lose the second one.
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime, delay: 5 });
    const { workout } = await openEmom(3, [WEIGHTED_PULL.id, CURL.id]);
    await user.click(screen.getByRole("button", { name: "Démarrer" }));
    await advance(1_000);
    await user.click(screen.getByRole("button", { name: "Minute 1 faite ✓" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Minute 1 ✓" })).toBeDisabled());

    const [pull, curl] = await setsOf(workout.id);
    expect(pull!.sets[0]).toMatchObject({ bodyweight_kg: 70 });
    expect(pull!.sets[0]!.done_at).not.toBeNull();

    const minute2 = () => screen.getByRole("button", { name: /^Minute 2, B · dumbbell curl/ });
    expect(minute2()).toHaveAccessibleName(/vide/);
    await advance(1_000); // time moves between writes, as on a phone
    await user.click(minute2());
    await waitFor(() => expect(minute2()).toHaveAccessibleName(/faite/));
    await advance(1_000); // time moves between writes, as on a phone
    await user.click(minute2());
    await waitFor(() => expect(minute2()).toHaveAccessibleName(/manquée/));
    expect((await liveSets(localDb, curl!.block.id))[0]).toMatchObject({ missed: true, done_at: null });
    await advance(1_000); // time moves between writes, as on a phone
    await user.click(minute2());
    await waitFor(() => expect(minute2()).toHaveAccessibleName(/vide/));

    await advance(1_000);
    await user.type(screen.getByLabelText("Reps minute 2"), "8");
    await user.type(screen.getByLabelText("Charge minute 2"), "12");
    await user.tab();
    await waitFor(async () => expect((await liveSets(localDb, curl!.block.id))[0]).toMatchObject({ reps: 8, load_kg: 12 }));

    // Closed, it shows the minutes as chips.
    await user.click(screen.getByRole("button", { name: /EMOM · 3 min/ }));
    expect(await screen.findByRole("list", { name: "Minutes de l'EMOM" })).toHaveTextContent("123");
  });

  it("removes an EMOM after a second tap", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { workout } = await openEmom(2, [SQUAT.id]);
    expect(screen.queryByText(/^A · /)).not.toBeInTheDocument(); // one Exercise: no letters
    await user.click(screen.getByRole("button", { name: "Retirer" }));
    await user.click(screen.getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(screen.queryByRole("timer")).not.toBeInTheDocument());
    expect(await setsOf(workout.id)).toHaveLength(0);
  });

  it("builds an EMOM from the builder and checks its length", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const workout = await startWorkout(localDb, new Date());
    renderApp(`/workout/${workout.id}`);
    await user.click(await screen.findByRole("button", { name: "+ Superset ou EMOM" }));
    const builder = screen.getByRole("region", { name: "Nouveau superset ou EMOM" });
    await user.click(within(builder).getByRole("radio", { name: "EMOM" }));
    await user.type(within(builder).getByRole("searchbox"), "squat");
    await user.click(within(await within(builder).findByRole("list", { name: "Résultats" })).getByRole("button", { name: /^Squat/ }));
    const length = within(builder).getByLabelText("Durée (minutes)");
    await user.clear(length);
    await user.type(length, "121");
    expect(length).toHaveAttribute("aria-invalid", "true");
    expect(within(builder).getByRole("button", { name: "Ajouter" })).toBeDisabled();
    await user.clear(length);
    await user.type(length, "6");
    await user.click(within(builder).getByRole("button", { name: "Ajouter" }));
    expect(await screen.findByText("EMOM · 6 min")).toBeInTheDocument();
    const [only] = await setsOf(workout.id);
    expect(only!.block).toMatchObject({ kind: "emom", emom_minutes: 6 });
    expect(only!.sets).toHaveLength(6);
  });

  it("speaks English too", async () => {
    backend.settings.language = "en";
    await i18n.changeLanguage("en");
    try {
      await openEmom(2, [SQUAT.id]);
      expect(screen.getByRole("button", { name: "Start" })).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("fr");
    }
  });
});
