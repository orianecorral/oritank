import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays, mondayOf } from "../calendar/logic";
import { longDay } from "../calendar/text";
import { CATALOG, SQUAT, WEIGHTED_PULL } from "../catalog/fixtures";
import { localDb } from "../db/local";
import * as programs from "../programs/repo";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { isBackfilled, isRunning, startedText } from "./elapsed";
import { localDate } from "./logic";
import { addBlock, addWeighIn, finishWorkout, liveSets, moveWorkout, startWorkout, tickSet, weighInFor } from "./repo";

const TODAY = localDate(new Date());
const ago = (n: number) => addDays(TODAY, -n);
const dayOf = async (id: string) => localDate(new Date((await localDb.workouts.get(id))!.started_at));

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});

async function program(planned: (string | null)[]) {
  const now = new Date();
  const p = await programs.createProgram(localDb, "Bloc", now);
  await programs.activateProgram(localDb, p.id, now);
  const week = (await programs.loadProgram(localDb, p.id))!.weeks[0]!;
  const ids = [week.sessions[0]!.session.id, (await programs.addSession(localDb, week.week.id, now)).id];
  for (const [i, id] of ids.entries()) {
    await programs.updateSession(localDb, id, { name: `Séance ${"AB"[i]}` }, now);
    await programs.addPrescription(localDb, id, SQUAT, now);
  }
  await programs.setPlannedDays(localDb, new Map(ids.map((id, i) => [id, planned[i] ?? null])), now);
  return { program: p, ids };
}

describe("a Workout written down afterwards", () => {
  it("has its day but no time, never runs a clock, and claims no length", async () => {
    const now = new Date();
    const w = await startWorkout(localDb, now, ago(1));
    expect(await dayOf(w.id)).toBe(ago(1));
    expect(isBackfilled(w)).toBe(true);
    expect(isRunning(w, now.getTime())).toBe(false);
    expect(startedText(w, "fr")).not.toMatch(/12:00/);
    const done = await finishWorkout(localDb, w.id, now);
    expect(done.finished_at).toBe(done.started_at);
  });

  it("is a normal one for today", async () => {
    const now = new Date();
    const w = await startWorkout(localDb, now, TODAY);
    expect(w.started_at).toBe(now.toISOString());
    expect(isRunning(w, now.getTime())).toBe(true);
  });

  it("snapshots the bodyweight of its day", async () => {
    await addWeighIn(localDb, 70, ago(20), new Date());
    await addWeighIn(localDb, 74, ago(1), new Date());
    expect((await weighInFor(localDb, ago(5)))?.bodyweight_kg).toBe(70);
    expect((await weighInFor(localDb, ago(40)))?.bodyweight_kg).toBe(70);
    const w = await startWorkout(localDb, new Date(), ago(5));
    const block = await addBlock(localDb, w.id, WEIGHTED_PULL.id, new Date());
    const [set] = await liveSets(localDb, block.id);
    expect((await tickSet(localDb, set!.id, "weighted_bodyweight", new Date())).bodyweight_kg).toBe(70);
  });

  it("moves with its time of day and its length, never past now", async () => {
    const start = new Date(`${ago(3)}T18:05:00`);
    const w = await startWorkout(localDb, start);
    await finishWorkout(localDb, w.id, new Date(start.getTime() + 3_600_000));
    const moved = await moveWorkout(localDb, w.id, ago(6), new Date());
    expect(moved).toMatchObject({
      started_at: new Date(`${ago(6)}T18:05:00`).toISOString(),
      finished_at: new Date(`${ago(6)}T19:05:00`).toISOString(),
    });
    const now = new Date(`${TODAY}T00:00:01`);
    expect((await moveWorkout(localDb, w.id, TODAY, now)).started_at).toBe(now.toISOString());
  });
});

describe("logging a past day", () => {
  it("starts an empty Workout on another day, then changes its date", async () => {
    const user = userEvent.setup();
    renderApp("/workout");
    await user.click(await screen.findByRole("button", { name: "Autre séance" }));
    await user.click(screen.getByRole("button", { name: "Noter une séance passée" }));
    const input = screen.getByLabelText("Un autre jour");
    expect(input).toHaveValue(ago(1));
    fireEvent.change(input, { target: { value: addDays(TODAY, 1) } });
    expect(screen.getByRole("button", { name: "Choisis un jour passé" })).toBeDisabled();
    fireEvent.change(input, { target: { value: ago(9) } });
    await user.click(screen.getByRole("button", { name: `Noter : ${longDay(ago(9), "fr")}` }));
    // The page being left lists the same words: wait for a button only the Workout has.
    await screen.findByRole("button", { name: "Changer la date" });
    expect(screen.getByText(/Séance passée, à compléter/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Mode salle" })).not.toBeInTheDocument();
    const [workout] = await localDb.workouts.toArray();
    expect(await dayOf(workout!.id)).toBe(ago(9));

    await user.click(await screen.findByRole("button", { name: "Changer la date" }));
    await user.click(screen.getByRole("button", { name: "Avant-hier" }));
    await user.click(screen.getByRole("button", { name: /^Mettre au/ }));
    await waitFor(async () => expect(await dayOf(workout!.id)).toBe(ago(2)));
  });

  it("logs a Session from its page, on the day it was planned", async () => {
    const user = userEvent.setup();
    const { program: p, ids } = await program([ago(4), null]);
    renderApp(`/workout/planned/${p.id}/${ids[0]}`);
    await user.click(await screen.findByRole("button", { name: "Déjà faite" }));
    await user.click(screen.getByRole("button", { name: `Noter : ${longDay(ago(4), "fr")}` }));
    // The page being left lists the same words: wait for a button only the Workout has.
    await screen.findByRole("button", { name: "Changer la date" });
    expect(screen.getByText(/Séance passée, à compléter/)).toBeInTheDocument();
    const [workout] = await localDb.workouts.toArray();
    expect(workout!.session_id).toBe(ids[0]);
    expect(await dayOf(workout!.id)).toBe(ago(4));
  });

  it("logs a missed Session, or any other, from the calendar", async () => {
    const user = userEvent.setup();
    const past = addDays(mondayOf(TODAY), -7);
    const { ids } = await program([past, null]);
    const { unmount } = renderApp("/program");
    await user.click(await screen.findByRole("button", { name: "Semaine précédente" }));
    await user.click(await screen.findByRole("button", { name: /^Séance A, manquée/ }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Je l'ai faite ce jour-là" }));
    // The page being left lists the same words: wait for a button only the Workout has.
    await screen.findByRole("button", { name: "Changer la date" });
    expect(screen.getByText(/Séance passée, à compléter/)).toBeInTheDocument();
    const [a] = await localDb.workouts.toArray();
    expect(await dayOf(a!.id)).toBe(past);
    await finishWorkout(localDb, a!.id, new Date());
    unmount();

    renderApp("/program");
    await user.click(await screen.findByRole("button", { name: "Semaine précédente" }));
    await user.click(await screen.findByRole("button", { name: new RegExp(`^${longDay(addDays(past, 2), "fr")}`, "i") }));
    const select = screen.getByLabelText("Séance du programme faite ce jour-là");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choisir…", "S1·J2 · Séance B"]);
    await user.selectOptions(select, ids[1]!);
    // The page being left lists the same words: wait for a button only the Workout has.
    await screen.findByRole("button", { name: "Changer la date" });
    expect(screen.getByText(/Séance passée, à compléter/)).toBeInTheDocument();
    const b = (await localDb.workouts.toArray()).find((w) => w.session_id === ids[1])!;
    expect(await dayOf(b.id)).toBe(addDays(past, 2));
  });
});

