import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "../catalog/fixtures";
import { localDb } from "../db/local";
import * as repo from "../programs/repo";
import { fakeSync } from "../test/fakeSync";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { api, ApiError, Unauthenticated } from "../api/client";
import { downloadExport } from "./download";

// Every value below is invented.
let saved: { name: string; href: string }[];
let blobs: Blob[];

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: structuredClone(CATALOG) };
  await localDb.catalogExercises.bulkPut(structuredClone(CATALOG));
  saved = [];
  blobs = [];
  vi.stubGlobal("URL", Object.assign(URL, {
    createObjectURL: vi.fn((blob: Blob) => {
      blobs.push(blob);
      return `blob:invented/${blobs.length}`;
    }),
    revokeObjectURL: vi.fn(),
  }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, href: this.href });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const offline = () => vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

describe("Program export", () => {
  it("syncs the Program first, then saves the file under the server's name", async () => {
    const user = userEvent.setup();
    const program = await repo.createProgram(localDb, "Bloc été", new Date());
    renderApp(`/program/${program.id}/edit`);
    await user.click(await screen.findByRole("button", { name: "Exporter en .xlsx" }));
    await waitFor(() => expect(saved).toEqual([{ name: "Bloc été.xlsx", href: "blob:invented/1" }]));
    // The Program reached the server before the download asked for it.
    expect(fakeSync.requests).toContain(`PUT /programs/${program.id}`);
    expect(backend.exportRequests).toEqual([`/programs/${program.id}/export`]);
    expect(await blobs[0]!.text()).toBe("PK invented");
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:invented/1"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says an export needs a connection, and asks nothing of the server, when offline", async () => {
    const user = userEvent.setup();
    const program = await repo.createProgram(localDb, "Bloc", new Date());
    renderApp(`/program/${program.id}/edit`);
    const button = await screen.findByRole("button", { name: "Exporter en .xlsx" });
    offline();
    await user.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("Hors ligne : l'export a besoin d'une connexion.");
    expect(backend.exportRequests).toEqual([]);
    expect(saved).toEqual([]);
  });

  it("does not download when the sync fails", async () => {
    const user = userEvent.setup();
    const program = await repo.createProgram(localDb, "Bloc", new Date());
    renderApp(`/program/${program.id}/edit`);
    const button = await screen.findByRole("button", { name: "Exporter en .xlsx" });
    fakeSync.failWith = 503;
    await user.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("L'export a échoué. Réessaie dans un instant.");
    expect(backend.exportRequests).toEqual([]);
  });
});

describe("Program list: blank template and the Claude instruction", () => {
  it("downloads the blank template", async () => {
    const user = userEvent.setup();
    renderApp("/program/list");
    await user.click(await screen.findByRole("button", { name: "Télécharger le modèle vierge" }));
    await waitFor(() => expect(saved.map((s) => s.name)).toEqual(["oritank-modele.xlsx"]));
    expect(backend.exportRequests).toEqual(["/programs/template"]);
  });

  it("copies the instruction to paste to Claude", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as unknown as Clipboard);
    renderApp("/program/list");
    const region = await screen.findByRole("region", { name: "Faire réécrire un programme par Claude" });
    expect(region).toHaveTextContent("Réécris mon programme dans le modèle oritank joint.");
    await user.click(screen.getByRole("button", { name: "Copier le texte" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Texte copié");
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^Réécris mon programme .* Rends-moi le fichier \.xlsx\.$/));
  });

  it("says when the copy is refused", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as unknown as Clipboard);
    renderApp("/program/list");
    await user.click(await screen.findByRole("button", { name: "Copier le texte" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Copie impossible");
  });
});

describe("Settings: training data", () => {
  it("downloads the Journal and Records workbook", async () => {
    const user = userEvent.setup();
    renderApp("/settings");
    await user.click(await screen.findByRole("button", { name: "Exporter mon journal (.xlsx)" }));
    await waitFor(() => expect(saved.map((s) => s.name)).toEqual(["oritank-journal-2031-01-01.xlsx"]));
    expect(backend.exportRequests).toEqual(["/exports/training"]);
  });

  it("says why when the server refuses", async () => {
    const user = userEvent.setup();
    backend.exportFailWith = 500;
    renderApp("/settings");
    await user.click(await screen.findByRole("button", { name: "Exporter mon journal (.xlsx)" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("L'export a échoué");
    expect(saved).toEqual([]);
  });
});

describe("downloadExport", () => {
  it("reports an expired session", async () => {
    backend.exportFailWith = 401;
    await expect(downloadExport("/exports/training", "x.xlsx")).resolves.toBe("signed-out");
  });

  it("reports offline when the connection drops during the download", async () => {
    backend.exportFailWith = 500;
    const spy = vi.spyOn(navigator, "onLine", "get");
    spy.mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValue(false);
    await expect(downloadExport("/exports/training", "x.xlsx")).resolves.toBe("offline");
  });

  it("saves under the fallback name when the server suggests none", async () => {
    backend.exportNoName = true;
    await expect(downloadExport("/exports/training", "journal.xlsx")).resolves.toBe("done");
    expect(saved.map((s) => s.name)).toEqual(["journal.xlsx"]);
  });
});

describe("the export routes", () => {
  it("refuse a signed-out request and a Program the server does not hold", async () => {
    await expect(api.download("/programs/not-synced/export")).rejects.toBeInstanceOf(ApiError);
    await expect(api.download("/programs/not-synced/export")).rejects.toMatchObject({ status: 404 });
    backend.signedIn = false;
    await expect(api.download("/exports/training")).rejects.toBeInstanceOf(Unauthenticated);
  });
});
