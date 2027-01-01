import "../test/nodeBlobs";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetAccount } from "../auth/useMe";
import { CATALOG, SQUAT } from "../catalog/fixtures";
import type { CatalogExercise } from "../catalog/types";
import { localDb } from "../db/local";
import { syncNow } from "../sync/sync";
import { fakeSync } from "../test/fakeSync";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { addBlock, deleteSet, finishWorkout, liveSets, startWorkout, tickSet } from "../workouts/repo";
import { FilmError, type FilmResult, readFilm } from "./film";
import { movementOf } from "./movement";
import { deleteReview, filmOf, imagesOf, reviewOf, saveReview, tidyImages } from "./repo";
import { FOLD, LAST, type Rep } from "./types";

// The video and the model need a real browser: see e2e/reps.spec.ts.
vi.mock("./film", async (original) => ({ ...(await original<typeof import("./film")>()), readFilm: vi.fn() }));

// The real id: the rulesets name the four lifts by it.
const LIFT: CatalogExercise = { ...SQUAT, id: "96510eda-7ec4-50ff-b9b0-7bfb81eba989" };
const T0 = Date.UTC(2026, 2, 2, 18);
const rep = (extra: Partial<Rep> = {}): Rep => ({ at_s: 1, lasts_s: 2, up_s: 1, down_s: 0.8, range: 1, hip_deg: null, line_deg: null, ...extra });
const result = (reps: Rep[]): FilmResult => ({
  reps,
  images: reps.flatMap((_, n) =>
    Array.from({ length: LAST + 1 }, (_, step) => ({ rep: n, step, image: new Blob(["x"]), feet: null, width: 90, height: 160, joints: [] })),
  ),
});

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: [...CATALOG, LIFT] };
  await localDb.catalogExercises.bulkPut([...CATALOG, LIFT]);
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:local"), revokeObjectURL: vi.fn() }));
});
afterEach(() => {
  vi.mocked(readFilm).mockReset();
  vi.unstubAllGlobals();
});

async function logged(day = 0) {
  const at = new Date(T0 + day * 86_400_000);
  const workout = await startWorkout(localDb, at);
  const block = await addBlock(localDb, workout.id, LIFT.id, at);
  for (const set of await liveSets(localDb, block.id)) await tickSet(localDb, set.id, "external", at);
  await finishWorkout(localDb, workout.id, new Date(at.getTime() + 3_600_000));
  return { workout, sets: await liveSets(localDb, block.id) };
}

describe("rep quality", () => {
  it("goes from a finished Workout to a set's reps, and syncs the measures only", async () => {
    const { workout, sets } = await logged();
    vi.mocked(readFilm).mockResolvedValue(result([rep(), rep({ up_s: 1.5, range: 0.8 })]));
    const user = userEvent.setup();
    renderApp(`/workout/${workout.id}`);
    const card = within(await screen.findByRole("region", { name: "Qualité des reps" }));
    await user.click(card.getByRole("link", { name: /série 1, .*[^e]$/ }));
    const film = new File(["v"], "set.mp4", { type: "video/mp4" });
    await user.upload(await screen.findByLabelText("Vidéo de la série"), film);

    const strip = within(await screen.findByRole("list", { name: "Reps côte à côte" }));
    expect(strip.getAllByRole("listitem")).toHaveLength(2);
    expect(strip.getByText("1,5 s")).toBeInTheDocument();
    expect(screen.getByText(/Montée plus lente à la fin/)).toBeInTheDocument();
    expect(screen.getByText(/La rep 2 descend moins/)).toBeInTheDocument();
    expect(filmOf(sets[0]!.id)).toBe(film);

    expect(screen.getByRole("button", { name: "En bas" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByRole("slider"), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: "Debout" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Agrandir la rep 2" }));
    const sheet = within(screen.getByRole("dialog", { name: "Rep 2" }));
    await user.click(sheet.getByRole("button", { name: "Revoir au ralenti" }));
    expect(sheet.getByLabelText("Vidéo de la rep 2 au ralenti")).toBeInTheDocument();

    await syncNow(localDb);
    const [row] = fakeSync.rows("rep_reviews");
    expect(row).toMatchObject({ set_id: sets[0]!.id, movement: "squat", reps: [{ range: 1 }, { range: 0.8 }] });
    expect(JSON.stringify(row)).not.toContain("image");
  });

  it("is found from the History tab, for a Workout never closed too", async () => {
    const at = new Date(T0);
    const workout = await startWorkout(localDb, at);
    const block = await addBlock(localDb, workout.id, LIFT.id, at);
    await tickSet(localDb, (await liveSets(localDb, block.id))[0]!.id, "external", at);
    const user = userEvent.setup();
    renderApp("/history");
    await user.click(await screen.findByRole("link", { name: /Qualité des reps/ }));
    await user.click(await screen.findByRole("link", { name: /série 1, .*[^e]$/ }));
    expect(await screen.findByText("Choisir la vidéo")).toBeInTheDocument();
  });

  it("asks for the movement when the Exercise's name does not tell it", async () => {
    const odd: CatalogExercise = { ...SQUAT, id: "7f3c1f5e-0000-4000-8000-000000000001", name: "Spécial du coach" };
    await localDb.catalogExercises.put(odd);
    backend.catalog!.exercises.push(odd);
    const at = new Date(T0);
    const workout = await startWorkout(localDb, at);
    const block = await addBlock(localDb, workout.id, odd.id, at);
    await tickSet(localDb, (await liveSets(localDb, block.id))[0]!.id, "external", at);
    await finishWorkout(localDb, workout.id, new Date(T0 + 1000));
    vi.mocked(readFilm).mockResolvedValue(result([rep()]));
    const user = userEvent.setup();
    renderApp(`/workout/${workout.id}`);
    await user.click(await screen.findByText("Autres exercices"));
    await user.click(screen.getByRole("link", { name: /Spécial du coach, série 1, .*[^e]$/ }));
    await user.click(await screen.findByRole("button", { name: "Dips" }));
    await user.upload(screen.getByLabelText("Vidéo de la série"), new File(["v"], "a.mp4", { type: "video/mp4" }));
    await screen.findByRole("list", { name: "Reps côte à côte" });
    expect(vi.mocked(readFilm).mock.calls[0]![1]).toBe("dip");
  });

  it("says what went wrong, and stores nothing", async () => {
    const { workout, sets } = await logged();
    vi.mocked(readFilm).mockRejectedValue(new FilmError("no_reps"));
    const user = userEvent.setup();
    renderApp(`/workout/${workout.id}/reps/${sets[0]!.id}`);
    await user.upload(await screen.findByLabelText("Vidéo de la série"), new File(["v"], "a.mp4", { type: "video/mp4" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Je ne reconnais aucune rep.");
    expect(await reviewOf(localDb, sets[0]!.id)).toBeNull();
  });

  it("stops when asked", async () => {
    const { workout, sets } = await logged();
    vi.mocked(readFilm).mockImplementation((_, __, { signal }) => new Promise((___, no) => signal.addEventListener("abort", () => no(signal.reason))));
    const user = userEvent.setup();
    renderApp(`/workout/${workout.id}/reps/${sets[0]!.id}`);
    await user.upload(await screen.findByLabelText("Vidéo de la série"), new File(["v"], "a.mp4", { type: "video/mp4" }));
    await user.click(await screen.findByRole("button", { name: "Annuler" }));
    expect(await screen.findByText("Choisir la vidéo")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the measures without images on another phone, and compares with an earlier set", async () => {
    const old = await logged();
    const { workout, sets } = await logged(7);
    await saveReview(localDb, old.sets[0]!.id, "squat", result([rep({ up_s: 2.2 })]), new Date(T0));
    await saveReview(localDb, sets[0]!.id, "squat", result([rep()]), new Date(T0));
    await localDb.repImages.where("review_id").equals((await reviewOf(localDb, sets[0]!.id))!.id).delete();
    const user = userEvent.setup();
    renderApp(`/workout/${workout.id}/reps/${sets[0]!.id}`);
    expect(await screen.findByText(/Les images sont restées sur le téléphone/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Comparer avec"), screen.getByRole("option", { name: /2 mars 2026/ }));
    expect(await screen.findByText("2,2 s")).toBeInTheDocument();
  });

  it("replaces an analysis, and its images go with it, with its set or with the account", async () => {
    const { sets } = await logged();
    const [a, b, c] = sets.map((s) => s.id) as [string, string, string];
    await saveReview(localDb, a, "squat", result([rep(), rep()]), new Date(T0));
    await saveReview(localDb, a, "squat", result([rep()]), new Date(T0 + 1000));
    expect(await localDb.repReviews.count()).toBe(1);
    expect(await localDb.repImages.count()).toBe(LAST + 1);
    await deleteReview(localDb, a, new Date(T0 + 2000));
    expect(await localDb.repImages.count()).toBe(0);

    await saveReview(localDb, b, "squat", result([rep()]), new Date(T0));
    await deleteSet(localDb, b, new Date(T0 + 1000));
    expect([await reviewOf(localDb, b), await localDb.repImages.count()]).toEqual([null, 0]);
    await saveReview(localDb, b, "squat", result([rep()]), new Date(T0 + 2000)); // finished after the delete
    expect(await reviewOf(localDb, b)).toBeNull();

    await saveReview(localDb, c, "squat", result([rep()]), new Date(T0));
    const { id } = (await reviewOf(localDb, c))!;
    await localDb.repReviews.update(id, { deleted_at: new Date(T0).toISOString() }); // pulled from another phone
    await tidyImages(localDb);
    expect(await imagesOf(localDb, id)).toEqual([]);
    await forgetAccount(localDb);
    expect(await localDb.repReviews.count()).toBe(0);
  });
});

describe("movementOf", () => {
  const named = (name: string, parent_id: string | null = null): CatalogExercise => ({ ...SQUAT, id: name, name, parent_id });
  const lookup = new Map([[LIFT.id, LIFT]]);
  it("knows the four lifts, their variations and their everyday names", () => {
    expect(movementOf(LIFT, lookup)).toBe("squat");
    expect(movementOf(named("Tempo", LIFT.id), lookup)).toBe("squat");
    expect(movementOf(named("Traction pronation"), lookup)).toBe("pull");
    expect(movementOf(named("chin-up"), lookup)).toBe("pull");
    expect(movementOf(named("CU tempo"), lookup)).toBe("pull");
    expect(movementOf(named("MU"), lookup)).toBe("muscle_up");
    expect(movementOf(named("barbell narrow stance squat"), lookup)).toBe("squat");
    expect(movementOf(named("Dips lestés"), lookup)).toBe("dip");
    expect(movementOf(named("kipping muscle up"), lookup)).toBe("muscle_up");
  });
  it("leaves out what only sounds like one", () => {
    for (const name of ["bench dip (knees bent)", "barbell single leg split squat", "Curl", "rocky pull-up pulldown"]) {
      expect(movementOf(named(name), lookup)).toBeNull();
    }
    expect(movementOf(undefined, lookup)).toBeNull();
    expect(FOLD).toBeGreaterThan(LAST);
  });
});
