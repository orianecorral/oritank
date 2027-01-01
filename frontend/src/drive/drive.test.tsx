import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG, exercise } from "../catalog/fixtures";
import { localDb } from "../db/local";
import type { ImportDraft } from "../programs/importDraft";
import { draftRow, importDraft } from "../programs/importFixtures";
import { activateProgram, importProgram, loadProgram, startSession } from "../programs/repo";
import { snapshot } from "../programs/revision";
import { renderApp } from "../test/render";
import { backend, server } from "../test/server";
import { DRIVE_KEY, DRIVE_PENDING_KEY, type DriveLink, check, isDue, readLink, signInUrl } from "./link";

// Every value below is invented; Google and its files are played by the handlers.
const NOW = new Date("2026-03-20T12:00:00Z");
const DIP = exercise("dip", "Dip", { load_kind: "weighted_bodyweight" });
const ALL = [...CATALOG, DIP];
const EXACT = [{ name: "Dips", exact: { exercise_id: "dip", name: "Dip", score: 1 }, candidates: [] }];
const file = (sets: number, extra: ImportDraft["weeks"][number]["sessions"] = []): ImportDraft =>
  importDraft({
    weeks: [{ number: 1, phase: null, sessions: [{ label: "Lourd", weekday: null, rest: null, rows: [draftRow("Dips", { sets, load_kg: 10 })] }, ...extra] }],
    attempts: [],
    issues: [],
    matches: EXACT,
  });

let google: { modified: string; draft: ImportDraft; refusal: string | null };
let asked: Record<string, unknown>[];
let programId: string;
beforeEach(async () => {
  asked = [];
  google = { modified: "v1", draft: file(3), refusal: null };
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: structuredClone(ALL) };
  await localDb.catalogExercises.bulkPut(structuredClone(ALL));
  programId = (await importProgram(localDb, file(3), { Dips: "dip" }, NOW)).id;
  await activateProgram(localDb, programId, NOW);
  server.use(
    http.get("*/api/drive/config", () => HttpResponse.json({ client_id: "client-1" })),
    http.post("*/api/drive/connect", async ({ request }) => {
      asked.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ refresh_token: "token-2" });
    }),
    http.post("*/api/drive/read", async ({ request }) => {
      const body = (await request.json()) as { known: string | null };
      asked.push(body);
      if (google.refusal) return HttpResponse.json({ detail: { code: google.refusal } }, { status: 422 });
      return HttpResponse.json({ name: "Mon bloc", modified: google.modified, draft: body.known === google.modified ? null : google.draft });
    }),
    http.post("*/api/drive/disconnect", async ({ request }) => {
      asked.push((await request.json()) as Record<string, unknown>);
      return new HttpResponse(null, { status: 204 });
    }),
  );
});

/** The Program follows the file, as of its version v1. */
async function followed(changes: Partial<DriveLink> = {}) {
  const base = snapshot((await loadProgram(localDb, programId))!);
  const value: DriveLink = {
    token: "token-1",
    file: { id: "file-1", name: "Mon bloc" },
    program_id: programId,
    base,
    known: "v1",
    pending: null,
    checked_at: null,
    tried_at: null,
    problem: null,
    ...changes,
  };
  await localDb.meta.put({ key: DRIVE_KEY, value });
}
const sets = async () => (await loadProgram(localDb, programId))!.weeks[0]!.sessions.map((s) => s.prescriptions[0]!.sets);
const publish = (draft: ImportDraft, modified = "v2") => Object.assign(google, { draft, modified });

describe("checking the file", () => {
  it("keeps a new version aside without touching the Program", async () => {
    await followed();
    publish(file(5));
    await check(localDb, NOW);
    expect(await readLink(localDb)).toMatchObject({ known: "v1", pending: { modified: "v2" }, problem: null, checked_at: NOW.toISOString() });
    expect(await sets()).toEqual([3]);
    await check(localDb, NOW);
    expect(asked.map((a) => a.known)).toEqual(["v1", "v2"]);
    expect((await readLink(localDb))?.pending?.modified).toBe("v2");
  });

  it("is done at once with a version that changes no Session", async () => {
    await followed();
    publish(file(3));
    await check(localDb, NOW);
    expect(await readLink(localDb)).toMatchObject({ known: "v2", pending: null });
  });

  it("never reads an unreadable file as an empty Program", async () => {
    await followed();
    publish({ ...file(3), weeks: [] });
    await check(localDb, NOW);
    expect(await readLink(localDb)).toMatchObject({ known: "v1", pending: null, problem: "no_weeks" });
  });

  it("looks by itself every ten minutes, for the active Program, until Google wants a new sign-in", async () => {
    expect(await isDue(localDb, NOW)).toBe(false);
    await followed({ tried_at: "2026-03-20T11:55:00Z" });
    expect(await isDue(localDb, NOW)).toBe(false);
    await followed({ tried_at: "2026-03-20T11:45:00Z" });
    expect(await isDue(localDb, NOW)).toBe(true);
    await followed({ problem: "drive_expired" });
    expect(await isDue(localDb, NOW)).toBe(false);
    await followed();
    await localDb.programs.update(programId, { active: false });
    expect(await isDue(localDb, NOW)).toBe(false);
  });
});

describe("an update of the Program", () => {
  it("is announced on the Workout tab, reviewed, then applied", async () => {
    const user = userEvent.setup();
    await followed();
    publish(file(5, [{ label: "Léger", weekday: null, rest: null, rows: [draftRow("Dips", { sets: 2 })] }]));
    renderApp("/workout");
    await user.click(await screen.findByRole("link", { name: /Ton programme a changé dans Drive.*2 séances à regarder/ }));

    const heavy = within(await screen.findByRole("article", { name: "Jour 1 · Lourd" }));
    expect(heavy.getByText("3 × 5 @ +10 kg", { selector: "del" })).toBeInTheDocument();
    expect(heavy.getByText("5 × 5 @ +10 kg")).toBeInTheDocument();
    await user.click(within(screen.getByRole("article", { name: "Jour 2 · Léger" })).getByRole("checkbox"));
    expect(await sets()).toEqual([3]);
    await user.click(screen.getByRole("button", { name: "Mettre à jour 1 séance" }));
    expect(await screen.findByText("1 séance mise à jour.")).toBeInTheDocument();
    expect(await sets()).toEqual([5]);
    expect(await readLink(localDb)).toMatchObject({ known: "v2", pending: null });
    await user.click(screen.getByRole("link", { name: "Voir le programme" }));
    expect(await screen.findByRole("heading", { name: "Bloc test" })).toBeInTheDocument();
    expect(screen.queryByText("Ton programme a changé dans Drive")).not.toBeInTheDocument();
  });

  it("can be turned down as a whole", async () => {
    const user = userEvent.setup();
    publish(file(5));
    await followed({ pending: { modified: "v2", draft: file(5) } });
    renderApp(`/program/${programId}/update`);
    await user.click(await screen.findByRole("button", { name: "Garder mon programme tel quel" }));
    expect(await screen.findByText("Ton programme reste tel quel.")).toBeInTheDocument();
    expect(await sets()).toEqual([3]);
    expect((await readLink(localDb))?.pending).toBeNull();
  });

  it("starts unticked for a Session changed in the app, and leaves out one being done", async () => {
    publish(file(5));
    await followed({ pending: { modified: "v2", draft: file(5) } });
    const { prescriptions, session } = (await loadProgram(localDb, programId))!.weeks[0]!.sessions[0]!;
    await localDb.prescriptions.update(prescriptions[0]!.id, { sets: 9 });
    const { unmount } = renderApp(`/program/${programId}/update`);
    expect(await screen.findByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Rien de coché" })).toBeDisabled();
    unmount();
    await startSession(localDb, session.id, new Map(), NOW);
    renderApp(`/program/${programId}/update`);
    expect(await screen.findByText("Ton programme est à jour avec le fichier.")).toBeInTheDocument();
  });

  it("asks about an unknown Exercise first", async () => {
    const user = userEvent.setup();
    const draft = file(5);
    draft.matches = [{ name: "Dips", exact: null, candidates: [] }];
    publish(draft);
    await followed({ pending: { modified: "v2", draft } });
    renderApp(`/program/${programId}/update`);
    await user.click(await screen.findByRole("button", { name: /Garder/ }));
    await user.click(screen.getByRole("button", { name: "Continuer" }));
    expect(await screen.findByRole("article", { name: "Jour 1 · Lourd" })).toBeInTheDocument();
    expect((await readLink(localDb))?.pending?.draft.matches[0]!.exact).not.toBeNull();
  });
});

describe("linking the file again", () => {
  it("never ticks what the file lacks, and takes the new Week without losing the old one", async () => {
    const user = userEvent.setup();
    google.draft = { ...file(3), weeks: [{ number: 1, phase: "Semaine 2", sessions: [{ label: "Suite", weekday: null, rest: null, rows: [draftRow("Dips")] }] }] };
    await localDb.meta.put({ key: DRIVE_PENDING_KEY, value: { state: "s1", programId } });
    renderApp("/drive?state=s1&code=c1&picked_file_ids=file-9");
    const old = within(await screen.findByRole("article", { name: "Jour 1 · Lourd" }));
    expect(old.getByText("Absente du fichier")).toBeInTheDocument();
    expect(old.getByRole("checkbox")).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Mettre à jour 1 séance" }));
    expect(await screen.findByText("1 séance mise à jour.")).toBeInTheDocument();
    const { weeks } = (await loadProgram(localDb, programId))!;
    expect(weeks.map((w) => [w.week.position, w.sessions.map((s) => s.session.name)])).toEqual([[0, ["Lourd"]], [1, ["Suite"]]]);
  });

  it("keeps a Session whose day is behind when a later version drops it", async () => {
    const { session } = (await loadProgram(localDb, programId))!.weeks[0]!.sessions[0]!;
    await localDb.programSessions.update(session.id, { planned_on: "2020-01-06" });
    const draft = { ...file(3), weeks: [{ number: 2, phase: null, sessions: file(3).weeks[0]!.sessions }] };
    publish(draft);
    await followed({ pending: { modified: "v2", draft } });
    renderApp(`/program/${programId}/update`);
    const card = within((await screen.findByText(/Cette séance est déjà passée/)).closest("article")!);
    expect(card.getByRole("checkbox")).not.toBeChecked();
  });
});

describe("picking the file again for a new Program", () => {
  const LATER = { label: "Suite", weekday: null, rest: null, rows: [draftRow("Dips")] };
  const pick = async (code: string) => {
    await localDb.meta.put({ key: DRIVE_PENDING_KEY, value: { state: "s1", programId: null } });
    renderApp(`/drive?state=s1&code=${code}&picked_file_ids=file-1`);
    await userEvent.click(await screen.findByRole("button", { name: "Ajouter seulement ce qui manque" }));
  };
  const count = async () => (await localDb.programs.toArray()).length;

  it("can add what is missing to the Program in use, and leaves the rest alone", async () => {
    const user = userEvent.setup();
    publish(file(5, [LATER]));
    await pick("again-1");
    expect(within(await screen.findByRole("article", { name: "Jour 1 · Lourd" })).getByRole("checkbox")).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Mettre à jour 1 séance" }));
    expect(await screen.findByText("1 séance mise à jour.")).toBeInTheDocument();
    expect(await sets()).toEqual([3, 3]);
    expect(await count()).toBe(1);
    expect(await readLink(localDb)).toMatchObject({ program_id: programId, known: "v2", pending: null });
  });

  it("does not start over for the Program that already followed it", async () => {
    await followed();
    const { prescriptions } = (await loadProgram(localDb, programId))!.weeks[0]!.sessions[0]!;
    await localDb.prescriptions.update(prescriptions[0]!.id, { sets: 9 });
    publish(file(3, [LATER]));
    await pick("again-2");
    // The Athlete's own edit is not news; only the new Session is.
    expect(await screen.findByRole("article")).toHaveAccessibleName("Jour 2 · Suite");
    expect((await readLink(localDb))?.known).toBe("v1");
  });
});

describe("Sessions already behind", () => {
  it("are not announced, and wait folded in the update", async () => {
    const { session } = (await loadProgram(localDb, programId))!.weeks[0]!.sessions[0]!;
    await localDb.programSessions.update(session.id, { planned_on: "2020-01-06" });
    publish(file(5));
    await followed({ pending: { modified: "v2", draft: file(5) } });
    const { unmount } = renderApp("/workout");
    await screen.findByRole("region", { name: "Ta semaine" });
    await new Promise((done) => setTimeout(done, 300)); // time for the news to show, if it were to
    expect(screen.queryByText("Ton programme a changé dans Drive")).not.toBeInTheDocument();
    unmount();
    renderApp(`/program/${programId}/update`);
    expect(await screen.findByText(/Rien de nouveau à ajouter/)).toBeInTheDocument();
    expect(screen.getByText("1 séance passée ou absente du fichier").closest("details")).not.toHaveAttribute("open");
  });
});

describe("the sign-in at Google", () => {
  it("asks for one file, to read, and nothing more", async () => {
    const url = new URL(await signInUrl(localDb, "client-1", programId));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      scope: "https://www.googleapis.com/auth/drive.file",
      trigger_onepick: "true",
      prompt: "consent",
      access_type: "offline",
      redirect_uri: `${window.location.origin}/drive`,
    });
  });

  const back = async (query: string, forProgram: string | null = programId) => {
    await localDb.meta.put({ key: DRIVE_PENDING_KEY, value: { state: "s1", programId: forProgram } });
    renderApp(`/drive?${query}`);
  };

  it("links the picked file and shows what differs", async () => {
    google.draft = file(4);
    await back("state=s1&code=one-time-1&picked_file_ids=file-9");
    expect(await screen.findByText(/Les séances qui manquent dans oritank sont cochées/)).toBeInTheDocument();
    expect(asked[0]).toEqual({ code: "one-time-1", redirect_uri: `${window.location.origin}/drive` });
    expect(await readLink(localDb)).toMatchObject({ token: "token-2", file: { id: "file-9", name: "Mon bloc" }, program_id: programId });
  });

  it("keeps what was dealt with when signing in again for the same file", async () => {
    await followed({ problem: "drive_expired", file: { id: "file-9", name: "Mon bloc" } });
    await back("state=s1&code=one-time-2&picked_file_ids=file-9");
    expect(await screen.findByText("Ton programme est à jour avec le fichier.")).toBeInTheDocument();
    expect(await readLink(localDb)).toMatchObject({ token: "token-2", known: "v1", problem: null });
  });

  it("makes a new Program that follows the file", async () => {
    const user = userEvent.setup();
    await back("state=s1&code=one-time-3&picked_file_ids=file-9", null);
    await user.click(await screen.findByRole("button", { name: "C'est le bon fichier, continuer" }));
    await user.click(await screen.findByRole("button", { name: "Continuer" }));
    await user.click(await screen.findByRole("button", { name: "Créer le programme" }));
    expect(await screen.findByRole("region", { name: "Google Drive" })).toHaveTextContent("Mon bloc");
    const link = await readLink(localDb);
    expect(link).toMatchObject({ known: "v1", pending: null });
    expect(link!.program_id).not.toBe(programId);
    expect(link!.base).toHaveLength(1);
  });

  it.each([
    ["state=s1&error=access_denied", "Tu n'as pas donné l'accès à Google."],
    ["state=s1&code=c1", /Google n'a transmis aucun fichier/],
    ["state=other&code=c2&picked_file_ids=f", /Google n'a pas répondu comme prévu/],
  ])("explains a sign-in that failed: %s", async (query, message) => {
    await back(query);
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("link", { name: "Retour" })).toHaveAttribute("href", `/program/${programId}/edit`);
    expect(asked).toEqual([]);
    expect(await readLink(localDb)).toBeNull();
  });
});

describe("in the Program editor", () => {
  it("checks on demand, says what is wrong, and stops following", async () => {
    const user = userEvent.setup();
    await followed({ tried_at: new Date().toISOString() });
    google.refusal = "drive_expired";
    renderApp(`/program/${programId}/edit`);
    const section = within(await screen.findByRole("region", { name: "Google Drive" }));
    await user.click(section.getByRole("button", { name: "Vérifier maintenant" }));
    expect(await section.findByRole("alert")).toHaveTextContent("Google demande de te reconnecter.");
    expect(await section.findByRole("button", { name: "Se reconnecter à Google" })).toBeEnabled();
    await user.click(section.getByRole("button", { name: "Ne plus suivre ce fichier" }));
    await user.click(section.getByRole("button", { name: /Arrêter le suivi/ }));
    expect(await section.findByRole("button", { name: "Relier un fichier Drive" })).toBeInTheDocument();
    expect(asked.at(-1)).toEqual({ refresh_token: "token-1" });
    expect(await sets()).toEqual([3]);
  });

  it("offers nothing until the server has its Google client", async () => {
    let asked = false;
    server.use(
      http.get("*/api/drive/config", () => {
        asked = true;
        return HttpResponse.json({ client_id: null });
      }),
    );
    renderApp(`/program/${programId}/edit`);
    expect(await screen.findByRole("heading", { name: "Modifier le programme" })).toBeInTheDocument();
    await waitFor(() => expect(asked).toBe(true));
    expect(screen.queryByRole("region", { name: "Google Drive" })).not.toBeInTheDocument();
  });
});
