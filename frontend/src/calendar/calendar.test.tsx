import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG, CURL, SQUAT } from "../catalog/fixtures";
import { localDb } from "../db/local";
import * as programs from "../programs/repo";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { localDate } from "../workouts/logic";
import { finishWorkout } from "../workouts/repo";
import { addDays, mondayOf, weekdayOf } from "./logic";
import * as repo from "./repo";
import { longDay, shortDay } from "./text";

const KINDS = new Map(CATALOG.map((e) => [e.id, e]));
const TODAY = localDate(new Date());
/** Next Monday: every day of that Week is still to come, whatever day the tests run. */
const MONDAY = addDays(mondayOf(TODAY), 7);
const day = (n: number) => addDays(MONDAY, n);

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: CATALOG };
  await localDb.catalogExercises.bulkPut(CATALOG);
});
afterEach(() => vi.useRealTimers());

/** An active Program of 2 Weeks of 2 Sessions: Squat A, Curls A, Squat B, Curls B. */
async function program() {
  const now = new Date();
  const p = await programs.createProgram(localDb, "Bloc", now);
  await programs.activateProgram(localDb, p.id, now);
  await programs.addWeek(localDb, p.id, now);
  const ids: string[] = [];
  for (const [i, { week, sessions }] of (await programs.loadProgram(localDb, p.id))!.weeks.entries()) {
    const second = await programs.addSession(localDb, week.id, now);
    for (const [session, exercise, name] of [[sessions[0]!.session, SQUAT, "Squat"], [second, CURL, "Curls"]] as const) {
      await programs.updateSession(localDb, session.id, { name: `${name} ${"AB"[i]}` }, now);
      const rx = await programs.addPrescription(localDb, session.id, exercise, now);
      await programs.updatePrescription(localDb, rx.id, { percent_min: 90 }, now);
      ids.push(session.id);
    }
  }
  return { program: p, ids };
}
const plan = (ids: string[], days: (string | null)[]) =>
  programs.setPlannedDays(localDb, new Map(ids.map((id, i) => [id, days[i] ?? null])), new Date());
const plannedOn = async (id: string) => (await localDb.programSessions.get(id))!.planned_on;
const nextWeek = async (user: ReturnType<typeof userEvent.setup>) => user.click(await screen.findByRole("button", { name: "Semaine suivante" }));

describe("calendar repo", () => {
  it("moves only the day, queues what changed, and gives back what undoes it", async () => {
    const { ids } = await program();
    const before = await localDb.programSessions.get(ids[0]!);
    await localDb.outbox.clear();
    const undo = await plan(ids, [day(0), null, null, null]);
    expect([...undo]).toEqual([[ids[0], null]]);
    expect(await localDb.programSessions.get(ids[0]!)).toEqual({ ...before, planned_on: day(0), updated_at: expect.any(String) });
    expect(await localDb.outbox.count()).toBe(1);
    await programs.setPlannedDays(localDb, undo, new Date());
    expect(await plannedOn(ids[0]!)).toBeNull();
  });

  it("copies a Week without its days", async () => {
    const { program: p, ids } = await program();
    await plan(ids, [day(0)]);
    const loaded = (await programs.loadProgram(localDb, p.id))!;
    const copy = await programs.duplicateWeek(localDb, loaded.weeks[0]!.week.id, new Date());
    const sessions = await localDb.programSessions.where("week_id").equals(copy.id).toArray();
    expect(sessions.map((s) => s.planned_on)).toEqual([null, null]);
  });

  it("marks days off once, and adds and removes activities", async () => {
    await repo.markOff(localDb, day(0), day(2), "", new Date());
    await repo.markOff(localDb, day(1), day(3), "Vacances", new Date());
    const off = await repo.listEntries(localDb);
    expect(off.map((e) => e.title).sort()).toEqual(["Vacances", null, null, null]);
    expect(await repo.addActivity(localDb, day(0), "  ", new Date())).toBeNull();
    const run = await repo.addActivity(localDb, day(0), " Footing ", new Date());
    expect(run!.title).toBe("Footing");
    await repo.removeEntries(localDb, [run!.id, ...off.map((e) => e.id)], new Date());
    expect(await repo.listEntries(localDb)).toEqual([]);
  });
});

describe("putting a Program on the calendar", () => {
  it("starts from the chosen Session, shows where it ends, and can be undone", async () => {
    const user = userEvent.setup();
    const { ids } = await program();
    renderApp("/program");
    await user.click(await screen.findByRole("link", { name: "Mettre sur le calendrier" }));
    await user.selectOptions(await screen.findByLabelText(/Ta prochaine séance/), "Semaine 1 · Jour 2 · Curls A");
    fireEvent.change(screen.getByLabelText("À partir du"), { target: { value: MONDAY } });
    for (const pressed of screen.getAllByRole("button", { pressed: true })) await user.click(pressed);
    expect(screen.getByRole("button", { name: "Placer les séances" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "mar" }));
    await user.click(screen.getByRole("button", { name: "ven" }));
    expect(screen.getByText(/3 séances à placer/)).toHaveTextContent(longDay(day(11), "fr"));
    await user.click(screen.getByRole("button", { name: "Placer les séances" }));
    expect(await screen.findByRole("button", { name: "Semaine", pressed: true })).toBeInTheDocument();
    expect(await Promise.all(ids.map(plannedOn))).toEqual([null, day(1), day(8), day(11)]);
    expect(await screen.findByText("1 séance sans date")).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Replacer les dates" }));
    await user.click(await screen.findByRole("button", { name: "Retirer toutes les dates" }));
    expect(await screen.findByRole("link", { name: "Mettre sur le calendrier" })).toBeInTheDocument();
    expect(await Promise.all(ids.map(plannedOn))).toEqual([null, null, null, null]);
  });
});

describe("a Week that came after the calendar was made", () => {
  it("shows its Sessions, offers the usual days, places them and undoes it", async () => {
    const user = userEvent.setup();
    const { ids } = await program();
    await plan(ids, [day(0), day(3), null, null]);
    renderApp("/program");
    const card = within(await screen.findByRole("region", { name: "2 nouvelles séances sans jour" }));
    expect(card.getByRole("heading", { name: "Semaine 2" })).toBeInTheDocument();
    expect(card.getByRole("link", { name: /Squat B/ })).toHaveTextContent(shortDay(day(7), "fr"));
    expect(card.getByRole("link", { name: /Curls B/ })).toHaveTextContent(shortDay(day(10), "fr"));
    expect(await Promise.all(ids.map(plannedOn))).toEqual([day(0), day(3), null, null]);

    await user.click(card.getByRole("button", { name: "Placer sur ces jours" }));
    expect(await screen.findByText("2 séances placées.")).toBeInTheDocument();
    expect(await Promise.all(ids.map(plannedOn))).toEqual([day(0), day(3), day(7), day(10)]);
    expect(await screen.findByRole("button", { name: `Squat B, prévue, ${longDay(day(7), "fr")}` })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /sans jour/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(async () => expect(await Promise.all(ids.map(plannedOn))).toEqual([day(0), day(3), null, null]));
  });

  it("says the Program goes on once every dated Session is behind", async () => {
    const { ids } = await program();
    await plan(ids, [addDays(TODAY, -9), addDays(TODAY, -8), null, null]);
    renderApp("/workout");
    expect(await screen.findByRole("link", { name: "2 nouvelles séances sans jour" })).toHaveAttribute("href", "/program");
  });

  it("leaves out a Session skipped on the way", async () => {
    const { ids } = await program();
    await plan(ids, [null, day(0), day(3), day(4)]);
    renderApp("/program");
    expect(await screen.findByText("1 séance sans date")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /sans jour/ })).not.toBeInTheDocument();
  });
});

describe("the rack", () => {
  it("moves a Session without dragging, warns about two heavy days in a row, and undoes", async () => {
    const user = userEvent.setup();
    const { ids } = await program();
    await plan(ids, [day(0), day(3), day(7), day(10)]);
    renderApp("/program");
    await nextWeek(user);
    await user.click(await screen.findByRole("button", { name: `Curls A, prévue, ${longDay(day(3), "fr")}` }));
    const sheet = screen.getByRole("dialog", { name: "Curls A" });
    fireEvent.change(within(sheet).getByLabelText("Choisir une date"), { target: { value: day(1) } });
    expect(await screen.findByText(/Deux séances lourdes de suite, avec « Squat A »/)).toBeInTheDocument();
    expect(await plannedOn(ids[1]!)).toBe(day(1));
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(async () => expect(await plannedOn(ids[1]!)).toBe(day(3)));
  });

  it("swaps two Sessions and shifts all that follows", async () => {
    const user = userEvent.setup();
    const { ids } = await program();
    await plan(ids, [day(0), day(3), day(7), day(10)]);
    renderApp("/program");
    await nextWeek(user);
    await user.click(await screen.findByRole("button", { name: /^Squat A, prévue/ }));
    await user.selectOptions(screen.getByLabelText("Échanger avec"), ids[1]!);
    await waitFor(async () => expect(await Promise.all(ids.map(plannedOn))).toEqual([day(3), day(0), day(7), day(10)]));
    // On its new day: the stored rows change just before the screen does.
    await user.click(await screen.findByRole("button", { name: `Squat A, prévue, ${longDay(day(3), "fr")}` }));
    await user.click(screen.getByRole("button", { name: "+1 semaine" }));
    expect(await screen.findByText("3 séances décalées.")).toBeInTheDocument();
    expect(await Promise.all(ids.map(plannedOn))).toEqual([day(10), day(0), day(14), day(17)]);
  });

  it("says which Program Week a Session is from, even once moved into another one", async () => {
    const user = userEvent.setup();
    const { ids } = await program();
    const { weeks } = (await programs.loadProgram(localDb, (await localDb.programs.toCollection().first())!.id))!;
    await localDb.programWeeks.update(weeks[0]!.week.id, { phase: "Force" });
    await plan(ids, [day(0), day(8), day(7), day(10)]);
    renderApp("/program?view=wall");
    const moved = await screen.findByRole("button", { name: /^Curls A, prévue/ });
    expect(moved).toHaveTextContent("S1·J2Curls A");
    expect(moved).toHaveAccessibleDescription("Semaine 1 · Force");
    await user.click(moved);
    expect(screen.getByRole("dialog", { name: "Curls A" })).toHaveTextContent("Semaine 1 · Force");
  });

  it("shows a missed Session, starts it, and leaves it on the day it was done", async () => {
    const user = userEvent.setup();
    const { ids } = await program();
    await plan(ids, [addDays(TODAY, -7), day(3)]);
    const view = renderApp("/program");
    await user.click(await screen.findByRole("button", { name: "Semaine précédente" }));
    await user.click(await screen.findByRole("button", { name: /^Squat A, manquée/ }));
    await user.click(screen.getByRole("button", { name: "La rattraper maintenant" }));
    await screen.findByRole("heading", { level: 1 });
    await waitFor(async () => expect(await localDb.workouts.count()).toBe(1));
    const [workout] = await localDb.workouts.toArray();
    await finishWorkout(localDb, workout!.id, new Date());
    view.unmount();
    renderApp("/program");
    await user.click(await screen.findByRole("button", { name: `Squat A, faite, ${longDay(TODAY, "fr")}` }));
    expect(screen.getByRole("link", { name: "Ouvrir la séance notée" })).toBeInTheDocument();
    expect(screen.queryByText("Changer de jour")).not.toBeInTheDocument();
  });

  it("marks days off, offers to shift what falls on them, and adds an activity", async () => {
    const user = userEvent.setup();
    const { ids } = await program();
    await plan(ids, [day(0), day(1), day(7), day(8)]);
    renderApp("/program");
    await nextWeek(user);
    await user.click(await screen.findByRole("button", { name: longDay(day(0), "fr") }));
    fireEvent.change(screen.getByLabelText("Jusqu'au"), { target: { value: day(2) } });
    await user.type(screen.getByLabelText("Raison (facultatif)"), "Vacances");
    await user.click(screen.getByRole("button", { name: "Bloquer ces 3 jours" }));
    expect(await screen.findByRole("dialog", { name: "2 séances tombent sur ces jours" })).toBeInTheDocument();
    expect(await plannedOn(ids[0]!)).toBe(day(0)); // nothing moved by itself
    await user.click(screen.getByRole("button", { name: "Décaler toute la suite de 1 semaine" }));
    await waitFor(async () => expect(await Promise.all(ids.map(plannedOn))).toEqual([day(7), day(8), day(14), day(15)]));

    await user.click(screen.getByRole("button", { name: longDay(day(9), "fr") }));
    await user.type(screen.getByLabelText("Autre activité"), "Footing{Enter}");
    await user.click(await screen.findByRole("button", { name: /^Footing, hors programme/ }));
    await user.click(screen.getByRole("button", { name: "Supprimer cette activité" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Footing/ })).not.toBeInTheDocument());
  });

  it("places a Session without a day from the day's sheet, and takes one off", async () => {
    const user = userEvent.setup();
    const { ids } = await program();
    await plan(ids, [day(0), null, day(7), day(8)]);
    renderApp("/program");
    await nextWeek(user);
    await user.click(await screen.findByRole("button", { name: longDay(day(4), "fr") }));
    await user.selectOptions(screen.getByLabelText("Placer ici"), ids[1]!);
    await waitFor(async () => expect(await plannedOn(ids[1]!)).toBe(day(4)));
    await user.click(await screen.findByRole("button", { name: /^Curls A, prévue/ }));
    await user.click(screen.getByRole("button", { name: "Retirer du calendrier" }));
    await waitFor(async () => expect(await plannedOn(ids[1]!)).toBeNull());
  });
});

describe("dragging", () => {
  /** jsdom has no layout: say which element is under the finger. */
  function under(el: Element | null) {
    document.elementFromPoint = () => el;
  }
  const rung = (d: string) => document.querySelector(`[data-day="${d}"]`)!;
  const at = (x: number, y: number) => ({ clientX: x, clientY: y, pointerId: 1, pointerType: "touch", button: 0 });

  function pointer(el: Element | Window, type: string, init: Record<string, unknown>) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });

    Object.defineProperty(event, "pointerType", { value: init.pointerType });
    Object.defineProperty(event, "pointerId", { value: 1 });
    act(() => void el.dispatchEvent(event));
  }
  const hold = () => act(() => new Promise<void>((r) => setTimeout(r, 260)));

  it("moves by a long press, and swaps with the Session already there", async () => {
    const user = userEvent.setup();
    const { ids } = await program();
    await plan(ids, [day(0), day(3), day(7), day(10)]);
    renderApp("/program");
    await nextWeek(user);
    pointer(await screen.findByRole("button", { name: /^Squat A, prévue/ }), "pointerdown", at(10, 10));
    await hold();
    under(rung(day(3)));
    pointer(window, "pointermove", at(12, 90));
    expect(rung(day(3))).toHaveAttribute("data-over");
    pointer(window, "pointerup", at(12, 90));
    expect(await screen.findByText("« Squat A » et « Curls A » échangées.")).toBeInTheDocument();
    expect(await Promise.all(ids.map(plannedOn))).toEqual([day(3), day(0), day(7), day(10)]);
    await waitFor(() => expect(document.querySelector(".cal-ghost")).toBeNull());
  });

  it("lets a quick swipe scroll, and refuses a done Session and nowhere, and takes a day gone by", async () => {
    const user = userEvent.setup();
    const { ids } = await program();
    await plan(ids, [day(0), day(3)]);
    const w = await programs.startSession(localDb, ids[3]!, KINDS, new Date());
    await finishWorkout(localDb, w.id, new Date());
    renderApp("/program");
    pointer(await screen.findByRole("button", { name: /^Curls B, faite/ }), "pointerdown", at(10, 10));
    await hold();
    expect(await screen.findByText(/Séance faite : elle reste sur son jour/)).toBeInTheDocument();
    pointer(window, "pointerup", at(10, 10));

    await nextWeek(user);
    const squat = await screen.findByRole("button", { name: /^Squat A, prévue/ });
    pointer(squat, "pointerdown", at(10, 10));
    pointer(window, "pointermove", at(10, 40));
    await hold();
    expect(document.querySelector(".cal-ghost")).toBeNull();
    pointer(window, "pointerup", at(10, 40));

    pointer(squat, "pointerdown", at(10, 10));
    await hold();
    under(null);
    pointer(window, "pointermove", at(10, 40));
    pointer(window, "pointerup", at(10, 40));
    expect(document.querySelector(".cal-ghost")).toBeNull();

    // Resting on this Week's button shows it, still holding the Session.
    pointer(squat, "pointerdown", at(10, 10));
    await hold();
    under(document.querySelector(`[data-monday="${mondayOf(TODAY)}"]`));
    pointer(window, "pointermove", at(10, 300));
    await act(() => new Promise<void>((r) => setTimeout(r, 450)));
    const past = addDays(TODAY, -1);
    if (weekdayOf(TODAY) > 0) {
      under(rung(past));
      pointer(window, "pointermove", at(10, 60));
      pointer(window, "pointerup", at(10, 60));
      expect(await screen.findByText(/Ce jour est passé/)).toBeInTheDocument();
      await waitFor(async () => expect(await plannedOn(ids[0]!)).toBe(past));
    } else {
      pointer(window, "pointercancel", at(10, 60));
      expect(await plannedOn(ids[0]!)).toBe(day(0));
    }
  });
});

describe("the wall", () => {
  it("shows every Week to the Competition, counts down, and leads to a Week", async () => {
    const user = userEvent.setup();
    const { program: p, ids } = await program();
    await programs.updateProgram(localDb, p.id, { competition_name: "Open démo", competition_date: day(19) }, new Date());
    await plan(ids, [day(0), day(3), day(7), day(10)]);
    renderApp("/program?view=wall");
    expect(await screen.findByRole("heading", { name: "Tout le programme" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Open démo, objectif/ })).toBeInTheDocument();
    expect(screen.getByText(/^J-\d+$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Curls B, prévue/ })).toHaveTextContent("Curls B");
    await user.click(screen.getByRole("button", { name: /^Semaine 2,/ }));
    expect(await screen.findByRole("heading", { name: "Semaine 2" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Liste" }));
    expect(await screen.findByRole("region", { name: "Semaine 1" })).toHaveTextContent("À venir");
  });
});

describe("the week on the Workout tab", () => {
  const today = () => screen.findByRole("region", { name: "Ta semaine" });

  it("shows today's Session, and another day on a tap", async () => {
    const user = userEvent.setup();
    const { ids } = await program();
    // Another day of this same Week, whatever day the tests run.
    const other = weekdayOf(TODAY) === 0 ? addDays(TODAY, 1) : addDays(TODAY, -1);
    await plan(ids, [TODAY, day(3)]);
    renderApp("/workout");
    const week = await today();
    const card = await within(week).findByRole("article", { name: /Squat A/ });
    expect(card).toHaveTextContent("Aujourd'hui · Semaine 1");
    await user.click(within(week).getByRole("button", { name: `${longDay(other, "fr")} : Repos` }));
    expect(within(week).queryByRole("article")).not.toBeInTheDocument();
    expect(within(week).getByText("Repos")).toBeInTheDocument();
  });

  it("says it is a rest day and when the next Session is", async () => {
    const { program: p, ids } = await program();
    await plan(ids, [addDays(TODAY, 1), day(8)]);
    renderApp("/workout");
    const week = await today();
    expect(within(week).getByText("Repos")).toBeInTheDocument();
    expect(within(week).getByRole("link", { name: /Prochaine séance : demain.*Squat A/ })).toHaveAttribute(
      "href",
      `/workout/planned/${p.id}/${ids[0]}`,
    );
  });
});
