import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG, exercise } from "../catalog/fixtures";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend, server } from "../test/server";
import { XLSX_TYPE } from "./importDraft";
import { importDraft } from "./importFixtures";
import * as repo from "./repo";

// Every value below is invented.
const DIP = exercise("dip", "Dip", { tags: ["Upper"], load_kind: "weighted_bodyweight" });
const ALL = [...CATALOG, DIP];

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: structuredClone(ALL) };
  await localDb.catalogExercises.bulkPut(structuredClone(ALL));
});

const workbook = () => new File(["PK\u0003\u0004 invented"], "bloc test.xlsx", { type: XLSX_TYPE });

async function upload() {
  const user = userEvent.setup();
  renderApp("/program/import");
  await user.upload(await screen.findByLabelText("Fichier .xlsx"), workbook());
  return user;
}

const accept = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole("button", { name: "C'est le bon fichier, continuer" }));

describe("Program Import", () => {
  it("is reached from the Program list", async () => {
    renderApp("/program/list");
    expect(await screen.findByRole("link", { name: "Importer un fichier .xlsx" })).toHaveAttribute("href", "/program/import");
  });

  it("uploads the file, shows every issue with its sheet and row, then reviews the names", async () => {
    backend.importDraft = importDraft();
    const user = await upload();
    expect(await screen.findByText(/Bloc test : 2 semaine\(s\), 3 séance\(s\), 5 exercice\(s\) prescrit\(s\), 1 plan/)).toBeInTheDocument();
    expect(backend.importRequests).toEqual([{ filename: "bloc test.xlsx", type: XLSX_TYPE, size: 13 }]);

    const issues = screen.getByRole("region", { name: "Points à vérifier dans le fichier" });
    const unread = within(issues).getByRole("list", { name: "Prescriptions non lues (gardées en note)" });
    expect(unread).toHaveTextContent("Semaine 2, ligne 2 · Séries x Rep · 4 ou 5");
    expect(within(issues).getByRole("list", { name: "Feuilles ignorées" })).toHaveTextContent("Notes");

    // Nothing is created before the review is done.
    expect(screen.queryByRole("button", { name: "Créer le programme" })).not.toBeInTheDocument();
    await accept(user);
    const item = screen.getByRole("group", { name: "Tractions pause" });
    expect(item).toHaveTextContent("Dans le fichier : Semaine 1 · Jour 1 : 4 × 3 · RPE 7–8 · pause 2s");
    expect(await localDb.programs.count()).toBe(0);
  });

  it("shows the whole file before going on, then the Session around an unknown name", async () => {
    backend.importDraft = importDraft();
    const user = await upload();
    const preview = async () => (await screen.findByText("Contenu du fichier")).closest("details")!;
    const file = await preview();
    expect(file).toHaveAttribute("open");
    expect(screen.queryByRole("group", { name: "Tractions pause" })).not.toBeInTheDocument();
    expect(within(file).getByRole("heading", { name: "Semaine 1 · Volume" })).toBeInTheDocument();
    expect(within(file).getByRole("heading", { name: "mercredi" })).toBeInTheDocument();
    expect(within(file).getByText("Repos")).toBeInTheDocument();
    const lines = within(file).getAllByRole("listitem").map((li) => li.textContent);
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe("Squats3 × 5 · 70–75 %");
    expect(lines[1]).toBe("Tractions pause · à vérifier4 × 3 · RPE 7–8 · pause 2s");
    expect(lines[3]).toContain("3 × 5 @ 10 kg");

    await accept(user);
    expect(await preview()).not.toHaveAttribute("open"); // folded, still there
    const item = screen.getByRole("group", { name: "Tractions pause" });
    await user.click(within(item).getByText("Voir toute la séance"));
    const session = within(item).getAllByRole("listitem");
    expect(session).toHaveLength(2);
    expect(session[0]).toHaveTextContent("Squats");
    expect(session[1]).toHaveAttribute("aria-current", "true");
  });

  it("creates the reviewed Program inactive, adds missing tags, and opens it in the editor", async () => {
    backend.importDraft = importDraft();
    const user = await upload();
    await accept(user);
    const item = await screen.findByRole("group", { name: "Tractions pause" });
    await user.click(within(item).getByRole("radio", { name: "Weighted pull-up" }));
    await user.click(screen.getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Continuer" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Continuer" }));
    expect(await screen.findByText("Tous les exercices sont reconnus.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Créer le programme" }));

    await screen.findByRole("heading", { name: "Modifier le programme" });
    const [program] = await repo.listPrograms(localDb);
    expect(program).toMatchObject({ name: "Bloc test", active: false });
    const loaded = (await repo.loadProgram(localDb, program!.id))!;
    expect(loaded.weeks.flatMap((w) => w.sessions.flatMap((s) => s.prescriptions.map((rx) => rx.exercise_id)))).toEqual([
      "sq",
      "wp",
      "sq",
      "dip",
      "wp",
    ]);
    // Only the tag the Exercise lacked is added; its own are kept.
    expect(backend.exerciseRequests).toContainEqual({
      method: "PATCH",
      path: "/exercises/wp",
      body: { tags: ["Back", "Pull ups", "Upper", "Pullups"] },
    });
    expect(backend.exerciseRequests.filter((r) => r.method === "PATCH")).toHaveLength(1);
    expect(await localDb.outbox.where("store").equals("prescriptions").count()).toBe(5);
  });

  it("creates nothing when the tags cannot be saved, and lets the Athlete retry", async () => {
    backend.importDraft = importDraft({
      matches: importDraft().matches.map((m) => (m.exact ? m : { ...m, exact: { exercise_id: "wp", name: "Weighted pull-up", score: 1 } })),
    });
    const user = await upload();
    await accept(user);
    await user.click(await screen.findByRole("button", { name: "Continuer" }));
    backend.failExercisesWith = 500;
    await user.click(await screen.findByRole("button", { name: "Créer le programme" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Le programme n'a pas pu être créé.");
    expect(await localDb.programs.count()).toBe(0);

    backend.failExercisesWith = null;
    await user.click(screen.getByRole("button", { name: "Créer le programme" }));
    await screen.findByRole("heading", { name: "Modifier le programme" });
    expect(await localDb.programs.count()).toBe(1);
  });

  it("creates the Program without a catalog write when no tag is missing", async () => {
    backend.importDraft = importDraft({
      weeks: importDraft().weeks.map((w) => ({ ...w, sessions: w.sessions.map((s) => ({ ...s, rows: s.rows.map((r) => ({ ...r, tag: null })) })) })),
      matches: importDraft().matches.map((m) => (m.exact ? m : { ...m, exact: { exercise_id: "wp", name: "Weighted pull-up", score: 1 } })),
    });
    const user = await upload();
    await accept(user);
    // The app shell fetches the catalog once on sign-in; the import itself must not fetch it again.
    await waitFor(() => expect(backend.catalogRequests).toHaveLength(1));
    await user.click(await screen.findByRole("button", { name: "Continuer" }));
    await user.click(await screen.findByRole("button", { name: "Créer le programme" }));
    await screen.findByRole("heading", { name: "Modifier le programme" });
    expect(backend.exerciseRequests).toEqual([]);
    expect(backend.catalogRequests).toHaveLength(1);
  });

  it("says the file is being read, and ignores a pick that holds no file", async () => {
    let answer!: () => void;
    server.use(
      http.post("*/api/programs/import", async () => {
        await new Promise<void>((resolve) => (answer = resolve));
        return HttpResponse.json(importDraft());
      }),
    );
    const user = userEvent.setup();
    renderApp("/program/import");
    const input = await screen.findByLabelText("Fichier .xlsx");
    fireEvent.change(input, { target: { files: [] } });
    expect(screen.queryByText("Lecture du fichier…")).not.toBeInTheDocument();
    await user.upload(input, workbook());
    expect(await screen.findByText("Lecture du fichier…")).toBeInTheDocument();
    expect(input).toBeDisabled();
    answer();
    expect(await screen.findByText(/Bloc test : 2 semaine/)).toBeInTheDocument();
  });

  it("says when everything was read", async () => {
    backend.importDraft = importDraft({ issues: [] });
    await upload();
    expect(await screen.findByText("Tout a été lu.")).toBeInTheDocument();
  });

  it("offers no Program when the file holds no Week, and lets the Athlete pick another file", async () => {
    backend.importDraft = importDraft({
      weeks: [],
      attempts: [],
      matches: [],
      issues: [{ code: "no_weeks", sheet: null, row: null, column: null, text: null }],
    });
    const user = await upload();
    expect(await screen.findByText("Ce fichier ne contient aucune semaine à importer.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Créer le programme" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Exercices à vérifier" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Choisir un autre fichier" }));
    expect(screen.getByLabelText("Fichier .xlsx")).toBeInTheDocument();
  });

  it.each([
    ["not_xlsx", "Ce fichier n'est pas un classeur .xlsx lisible."],
    ["too_large", "Ce fichier est trop gros (2 Mo au plus)."],
    ["xml_entities", "Ce fichier contient des déclarations XML refusées."],
    ["unknown_code", "Le fichier n'a pas pu être lu. Vérifie ta connexion et réessaie."],
  ])("explains a refusal (%s)", async (code, message) => {
    backend.importRefusal = code;
    await upload();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByLabelText("Fichier .xlsx")).toBeInTheDocument();
  });

  it("explains a network failure", async () => {
    await upload(); // no draft set: the fake backend drops the connection
    expect(await screen.findByRole("alert")).toHaveTextContent("Vérifie ta connexion");
  });

  it("shows a row's location without a column or text", async () => {
    backend.importDraft = importDraft({
      issues: [{ code: "orphan_superset", sheet: "S1", row: 9, column: null, text: null }],
    });
    await upload();
    const list = await screen.findByRole("list", { name: "Superset seul (importé sans groupe)" });
    await waitFor(() => expect(list).toHaveTextContent(/^S1, ligne 9$/));
  });
});
