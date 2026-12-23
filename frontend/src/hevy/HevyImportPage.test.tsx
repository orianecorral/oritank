import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { fakeSync } from "../test/fakeSync";
import { renderApp } from "../test/render";
import { backend, server } from "../test/server";
import { hevyPreview, hevyResult } from "./fixtures";

// Every value below is invented.
const EXPORT = { workouts: [{ id: "w1", title: "Invented", start_time: "2026-01-05T17:30:00Z", exercises: [] }] };

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: structuredClone(CATALOG) };
  await localDb.catalogExercises.bulkPut(structuredClone(CATALOG));
});

const jsonFile = (text = JSON.stringify(EXPORT)) => new File([text], "hevy.json", { type: "application/json" });

async function pick(file = jsonFile()) {
  const user = userEvent.setup();
  renderApp("/workout/import-hevy");
  await user.upload(await screen.findByLabelText("Fichier .json"), file);
  return user;
}

/** Confirm "Weighted Test Pull" as the jump squat, then leave the name review. */
async function review(user: ReturnType<typeof userEvent.setup>) {
  const item = await screen.findByRole("group", { name: "Weighted Test Pull" });
  await user.click(within(item).getByRole("radio", { name: "jump squat" }));
  await user.click(screen.getByRole("button", { name: "Confirmer" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Continuer" })).toBeEnabled());
  await user.click(screen.getByRole("button", { name: "Continuer" }));
}

describe("Hevy history import", () => {
  it("is reached from the History tab", async () => {
    renderApp("/history");
    expect(await screen.findByRole("link", { name: "Importer l'historique Hevy" })).toHaveAttribute("href", "/workout/import-hevy");
  });

  it("previews the file: what is new, what is skipped, then the names to review", async () => {
    backend.hevyPreview = hevyPreview({ already_imported: 3 });
    await pick();
    expect(await screen.findByText(/^2 nouvelles séances, du/)).toBeInTheDocument();
    expect(screen.getByText("3 séances déjà importées (ignorées)")).toBeInTheDocument();
    expect(backend.hevyRequests).toEqual([{ path: "preview", body: { export: EXPORT } }]);

    const report = screen.getByRole("region", { name: "Non importé" });
    expect(within(report).getByRole("list", { name: "Routines (jamais importées)" })).toHaveTextContent("1 fois");
    expect(within(report).getByRole("list", { name: "Séries de cardio ou de distance" })).toHaveTextContent(
      /Mixed test day · Test Run · 2 fois/,
    );
    // The exact match is applied; the other name waits for the Athlete.
    expect(screen.getByRole("list", { name: "Reconnus" })).toHaveTextContent("Test Squat");
    expect(screen.getByRole("group", { name: "Weighted Test Pull" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Importer/ })).not.toBeInTheDocument();
  });

  it("imports after the review, fixing a load kind and giving one bodyweight", async () => {
    backend.hevyPreview = hevyPreview();
    backend.hevyResult = hevyResult();
    server.use(
      http.post("*/api/hevy/import", async ({ request }) => {
        backend.hevyRequests.push({ path: "import", body: await request.json() });
        fakeSync.write("workouts", {
          id: "imported",
          created_at: "2026-12-15T10:00:00Z",
          updated_at: "2026-12-15T10:00:00Z",
          deleted_at: null,
          started_at: "2026-01-05T17:30:00Z",
          finished_at: "2026-01-05T18:45:00Z",
          note: "Invented",
          session_id: null,
        });
        return HttpResponse.json(hevyResult());
      }),
    );
    const user = await pick();
    await review(user);

    const kinds = await screen.findByRole("region", { name: "Type de charge" });
    expect(within(kinds).getByRole("combobox", { name: /Test Squat/ })).toHaveValue("external");
    const pull = within(kinds).getByRole("combobox", { name: /Weighted Test Pull/ });
    expect(pull).toHaveValue("bodyweight");
    expect(within(kinds).getByText("Hevy indique : Poids du corps lesté")).toBeInTheDocument();
    await user.selectOptions(pull, "weighted_bodyweight");
    await user.type(screen.getByLabelText("Poids du corps (kg)"), "77,5");
    await user.click(screen.getByRole("button", { name: "Importer 2 séances" }));

    expect(await screen.findByRole("status")).toHaveTextContent("2 séances importées (7 séries).");
    expect(backend.exerciseRequests).toContainEqual({ method: "PATCH", path: "/exercises/sj", body: { load_kind: "weighted_bodyweight" } });
    expect(backend.exerciseRequests.filter((r) => r.method === "PATCH")).toHaveLength(1);
    expect(backend.hevyRequests.at(-1)).toEqual({
      path: "import",
      body: { export: EXPORT, resolutions: { "Test Squat": "sq", "Weighted Test Pull": "sj" }, bodyweight_kg: 77.5 },
    });
    // The server wrote the Workouts; the phone pulled them.
    await waitFor(async () => expect(await localDb.workouts.get("imported")).toMatchObject({ note: "Invented" }));
    expect(screen.getByRole("link", { name: "Voir les séances" })).toHaveAttribute("href", "/history");
  });

  it("refuses a bodyweight it cannot read and imports nothing", async () => {
    backend.hevyPreview = hevyPreview();
    const user = await pick();
    await review(user);
    await user.type(await screen.findByLabelText("Poids du corps (kg)"), "abc");
    await user.click(screen.getByRole("button", { name: "Importer 2 séances" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Entre un poids entre 0 et 500 kg.");
    expect(backend.hevyRequests.map((r) => r.path)).toEqual(["preview"]);
  });

  it("reuses the import's Weigh-in on a later run", async () => {
    backend.hevyPreview = hevyPreview({ weigh_in: { bodyweight_kg: 77.5, measured_on: "2026-01-05" } });
    backend.hevyResult = hevyResult({ imported: 1, already_imported: 4, sets: 3, report: [] });
    const user = await pick();
    await review(user);
    expect(await screen.findByText(/Pesée de l'import : 77,5 kg/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Poids du corps (kg)")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Importer 2 séances" }));
    expect(await screen.findByRole("status")).toHaveTextContent("1 séance importée (3 séries).");
    expect(screen.getByText("4 séances déjà importées (ignorées)")).toBeInTheDocument();
    expect(screen.getByText("Tout sera importé.")).toBeInTheDocument();
    expect(backend.hevyRequests.at(-1)?.body).toMatchObject({ bodyweight_kg: null });
    expect(backend.exerciseRequests.filter((r) => r.method === "PATCH")).toEqual([]);
  });

  it("says when there is nothing new, and can start over", async () => {
    backend.hevyPreview = hevyPreview({ new: 0, already_imported: 2, first_date: null, last_date: null, matches: [], exercises: [] });
    const user = await pick();
    expect(await screen.findByText("Rien de nouveau à importer.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Exercices à vérifier" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Choisir un autre fichier" }));
    expect(await screen.findByLabelText("Fichier .json")).toBeInTheDocument();
  });

  it("shows that it is reading, and ignores an empty pick", async () => {
    let release = () => {};
    server.use(
      http.post("*/api/hevy/preview", async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json(hevyPreview());
      }),
    );
    renderApp("/workout/import-hevy");
    const input = await screen.findByLabelText("Fichier .json");
    fireEvent.change(input, { target: { files: [] } });
    expect(screen.queryByText("Lecture du fichier…")).not.toBeInTheDocument();
    fireEvent.change(input, { target: { files: [jsonFile()] } });
    expect(await screen.findByText("Lecture du fichier…")).toBeInTheDocument();
    release();
    expect(await screen.findByText(/^2 nouvelles séances, du/)).toBeInTheDocument();
  });

  it("refuses a file that is not JSON without sending it", async () => {
    await pick(jsonFile("not json"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce fichier n'est pas du JSON lisible.");
    expect(backend.hevyRequests).toEqual([]);
  });

  it("shows the server's refusal of the file", async () => {
    backend.hevyRefusal = { status: 422, code: "invalid_export" };
    await pick();
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce fichier n'a pas la forme d'un export Hevy.");
  });

  it("shows a failed import and keeps the review", async () => {
    backend.hevyPreview = hevyPreview();
    server.use(http.post("*/api/hevy/import", () => HttpResponse.json({ detail: { code: "busy" } }, { status: 409 })));
    const user = await pick();
    await review(user);
    await user.type(await screen.findByLabelText("Poids du corps (kg)"), "80");
    await user.click(screen.getByRole("button", { name: "Importer 2 séances" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cet import est déjà en cours.");
    expect(screen.getByRole("button", { name: "Importer 2 séances" })).toBeEnabled();
  });
});
