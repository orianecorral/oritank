import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { localDb } from "../db/local";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { CATALOG } from "./fixtures";

const ATTRIBUTION = { dataset: "exercises-dataset", repository: "https://example.com/x", licence: "MIT" };

beforeEach(async () => {
  await localDb.catalogExercises.clear();
  await localDb.meta.clear();
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: ATTRIBUTION, exercises: CATALOG };
});

const results = () => within(screen.getByRole("list", { name: /résultats/i })).getAllByRole("listitem");

describe("Exercises tab", () => {
  it("downloads the catalog and lists Competition Lifts first", async () => {
    renderApp("/exercises");
    expect(await screen.findByRole("heading", { name: "Exercices" })).toBeInTheDocument();
    await waitFor(() => expect(results()).toHaveLength(5));
    expect(results()[0]).toHaveTextContent("Squat");
    expect(results()[0]).toHaveTextContent("Bas du corps");
    expect(results()[1]).toHaveTextContent("Poids du corps lesté");
    expect(screen.getByText(/exercises-dataset/)).toHaveAttribute("href", "https://example.com/x");
  });

  it("searches names and French Aliases, ignoring accents", async () => {
    const user = userEvent.setup();
    renderApp("/exercises");
    await waitFor(() => expect(results()).toHaveLength(5));
    await user.type(screen.getByRole("searchbox"), "tractions lestees");
    await waitFor(() => expect(results()).toHaveLength(1));
    expect(results()[0]).toHaveTextContent("Weighted pull-up");
    expect(results()[0]).toHaveTextContent("tractions lestées");

    await user.clear(screen.getByRole("searchbox"));
    await user.type(screen.getByRole("searchbox"), "squat");
    await waitFor(() => expect(results()).toHaveLength(3));
    expect(results()[0]).toHaveTextContent("Squat");
  });

  it("narrows the list with a Tag chip", async () => {
    const user = userEvent.setup();
    renderApp("/exercises");
    await waitFor(() => expect(results()).toHaveLength(5));
    const chip = screen.getByRole("button", { name: "Tractions" });
    await user.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(results()).toHaveLength(1));
    await user.click(chip);
    await waitFor(() => expect(results()).toHaveLength(5));
  });

  it("says when nothing matches", async () => {
    const user = userEvent.setup();
    renderApp("/exercises");
    await waitFor(() => expect(results()).toHaveLength(5));
    await user.type(screen.getByRole("searchbox"), "zzz");
    expect(await screen.findByText("Aucun exercice trouvé.")).toBeInTheDocument();
  });

  it("works from the cache with the network off", async () => {
    const first = renderApp("/exercises");
    await waitFor(() => expect(results()).toHaveLength(5));
    first.unmount();
    backend.catalogOffline = true;
    backend.catalogRequests = [];
    renderApp("/exercises");
    await waitFor(() => expect(results()).toHaveLength(5));
    expect(screen.queryByText(/connexion/i)).not.toBeInTheDocument();
  });

  it("only links the attribution to an https URL", async () => {
    backend.catalog = {
      version: "v1",
      attribution: { ...ATTRIBUTION, repository: "javascript:alert(1)" },
      exercises: CATALOG,
    };
    renderApp("/exercises");
    await waitFor(() => expect(results()).toHaveLength(5));
    expect(screen.getByText(/exercises-dataset/).closest("a")).toBeNull();
  });

  it("opens an Exercise's Sheet from its row", async () => {
    const user = userEvent.setup();
    renderApp("/exercises");
    await waitFor(() => expect(results()).toHaveLength(5));
    // each row has two links: the row opens the Sheet (#32), "Modifier" opens the edit page (#27)
    const link = within(results()[1]!).getByRole("link", { name: /^Weighted pull-up/ });
    expect(link).toHaveAttribute("href", "/exercises/wp");
    const edit = within(results()[1]!).getByRole("link", { name: /Modifier/ });
    expect(edit).toHaveAttribute("href", "/exercises/wp/edit");
    await user.click(link);
    expect(await screen.findByRole("heading", { level: 1, name: "Weighted pull-up" })).toBeInTheDocument();
  });

  it("explains that the catalog needs one online visit", async () => {
    backend.catalogOffline = true;
    renderApp("/exercises");
    expect(await screen.findByText(/connexion/i)).toBeInTheDocument();
  });
});
