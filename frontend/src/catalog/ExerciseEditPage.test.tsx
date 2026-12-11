import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { CATALOG, exercise } from "./fixtures";
import type { CatalogExercise } from "./types";

let rows: CatalogExercise[];

function useCatalogRows(extra: CatalogExercise[] = []) {
  rows = [...structuredClone(CATALOG), ...extra];
  backend.catalog = { version: "v1", attribution: null, exercises: rows };
}

beforeEach(() => {
  backend.signedIn = true;
  useCatalogRows();
});

const results = () => within(screen.getByRole("list", { name: /résultats/i })).getAllByRole("listitem");
const lastRequest = () => backend.exerciseRequests.at(-1);

async function openEdit(name: string) {
  const user = userEvent.setup();
  renderApp("/exercises");
  await waitFor(() => expect(results().length).toBeGreaterThan(0));
  await user.click(screen.getByRole("link", { name: `Modifier ${name}` }));
  expect(await screen.findByRole("heading", { name: "Modifier l'exercice" })).toBeInTheDocument();
  return user;
}

describe("New Exercise", () => {
  it("needs only a name", async () => {
    const user = userEvent.setup();
    renderApp("/exercises");
    await waitFor(() => expect(results()).toHaveLength(5));
    await user.click(screen.getByRole("link", { name: "Nouvel exercice" }));
    expect(await screen.findByRole("heading", { name: "Nouvel exercice" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Nom"), "  Tractions australiennes ");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(results()).toHaveLength(6));
    expect(lastRequest()).toEqual({
      method: "POST",
      path: "/exercises",
      body: { name: "Tractions australiennes" },
    });
  });

  it("sends the optional fields the Athlete set", async () => {
    const user = userEvent.setup();
    renderApp("/exercises/new");
    await user.type(await screen.findByLabelText("Nom"), "Pistol squat");
    await user.type(screen.getByLabelText("Étiquettes"), "Lower, Legs, Lower");
    await user.selectOptions(screen.getByLabelText("Type de charge"), "weighted_bodyweight");
    await user.clear(screen.getByLabelText("Pas de charge (kg)"));
    await user.type(screen.getByLabelText("Pas de charge (kg)"), "1.25");
    await user.click(screen.getByLabelText(/Unilatéral/));
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(backend.exerciseRequests).toHaveLength(1));
    expect(lastRequest()!.body).toEqual({
      name: "Pistol squat",
      tags: ["Legs", "Lower"],
      load_kind: "weighted_bodyweight",
      load_step: 1.25,
      unilateral: true,
    });
  });

  it("creates a Variation that follows its parent for untouched fields", async () => {
    const user = userEvent.setup();
    renderApp("/exercises/new");
    await user.type(await screen.findByRole("searchbox", { name: "Variante de…" }), "weighted");
    await user.click(await screen.findByRole("button", { name: /Weighted pull-up/ }));
    expect(screen.getByText("Variante de Weighted pull-up")).toBeInTheDocument();
    expect(screen.getByLabelText("Type de charge")).toHaveValue("weighted_bodyweight");
    expect(screen.getByLabelText("Étiquettes")).toHaveValue("Back, Pull ups, Upper");
    await user.type(screen.getByLabelText("Nom"), "Tractions lestées pause");
    await user.clear(screen.getByLabelText("Pas de charge (kg)"));
    await user.type(screen.getByLabelText("Pas de charge (kg)"), "1");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(backend.exerciseRequests).toHaveLength(1));
    expect(lastRequest()!.body).toEqual({ name: "Tractions lestées pause", load_step: 1, parent_id: "wp" });
  });

  it("can drop the parent again", async () => {
    const user = userEvent.setup();
    renderApp("/exercises/new");
    await user.type(await screen.findByRole("searchbox", { name: "Variante de…" }), "squat");
    await user.click(await screen.findByRole("button", { name: /^Squat/ }));
    await user.click(screen.getByRole("button", { name: "Ce n'est pas une variante" }));
    expect(screen.queryByText("Variante de Squat")).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Variante de…" })).toBeInTheDocument();
  });

  it("says when the server refuses a value", async () => {
    backend.failExercisesWith = 422;
    const user = userEvent.setup();
    renderApp("/exercises/new");
    await user.type(await screen.findByLabelText("Nom"), "x");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Valeur refusée");
  });
});

describe("Editing an Exercise", () => {
  it("renames a shared Exercise with an override", async () => {
    const user = await openEdit("Squat");
    const name = screen.getByLabelText("Nom");
    expect(name).toHaveValue("Squat");
    await user.clear(name);
    await user.type(name, "Squat barre");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Exercices" })).toBeInTheDocument());
    expect(lastRequest()).toEqual({ method: "PATCH", path: "/exercises/sq", body: { name: "Squat barre" } });
    await waitFor(() => expect(results()[0]).toHaveTextContent("Squat barre"));
  });

  it("sends nothing when nothing changed", async () => {
    const user = await openEdit("dumbbell curl");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByRole("heading", { name: "Exercices" })).toBeInTheDocument();
    expect(backend.exerciseRequests).toEqual([]);
  });

  it("resets an overridden field to the catalog value", async () => {
    useCatalogRows();
    Object.assign(rows[0]!, { load_step: 5, overridden: ["load_step"] });
    const user = await openEdit("Squat");
    expect(screen.getByLabelText("Pas de charge (kg)")).toHaveValue(5);
    await user.click(screen.getByRole("button", { name: "Revenir à la valeur du catalogue" }));
    await waitFor(() => expect(lastRequest()!.body).toEqual({ load_step: null }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Revenir à la valeur du catalogue" })).not.toBeInTheDocument(),
    );
  });

  it("shows which fields an own Variation still inherits", async () => {
    useCatalogRows([
      exercise("var", "Squat tempo", {
        custom: true,
        parent_id: "sq",
        load_step: 5,
        inherits: ["load_kind", "tags", "media"],
      }),
    ]);
    const user = await openEdit("Squat tempo");
    expect(screen.getByText("Variante de Squat")).toBeInTheDocument();
    expect(screen.getAllByText(/Suit l'exercice parent/)).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Suivre à nouveau l'exercice parent" }));
    await waitFor(() => expect(lastRequest()).toEqual({ method: "PATCH", path: "/exercises/var", body: { load_step: null } }));
  });

  it("reports a failed reset", async () => {
    useCatalogRows();
    Object.assign(rows[0]!, { name: "Mon squat", overridden: ["name"] });
    backend.failExercisesWith = 500;
    const user = await openEdit("Mon squat");
    await user.click(screen.getByRole("button", { name: "Revenir à la valeur du catalogue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Échec de l'enregistrement.");
  });

  it("says when the Exercise is not in the catalog", async () => {
    renderApp("/exercises/nope/edit");
    expect(await screen.findByText("Exercice introuvable.")).toBeInTheDocument();
  });
});

describe("Merge into…", () => {
  it("asks for confirmation, then merges and hides the Exercise", async () => {
    const user = await openEdit("barbell front squat");
    const picker = screen.getByRole("searchbox", { name: "Fusionner dans…" });
    await user.type(picker, "squat");
    const options = within(screen.getByRole("list", { name: "Fusionner dans…" }));
    expect(options.queryByRole("button", { name: /barbell front squat/ })).not.toBeInTheDocument();
    await user.click(options.getByRole("button", { name: /^Squat/ }));
    expect(screen.getByText("Fusionner « barbell front squat » dans « Squat » ?")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.getByRole("searchbox", { name: "Fusionner dans…" })).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "Fusionner dans…" }), "squat");
    await user.click(within(screen.getByRole("list", { name: "Fusionner dans…" })).getByRole("button", { name: /^Squat/ }));
    await user.click(screen.getByRole("button", { name: "Fusionner" }));

    await waitFor(() => expect(screen.getByRole("heading", { name: "Exercices" })).toBeInTheDocument());
    expect(lastRequest()).toEqual({ method: "POST", path: "/exercises/fs/merge", body: { into_id: "sq" } });
    await waitFor(() => expect(results()).toHaveLength(4));
  });

  it("reports a refused merge", async () => {
    backend.failExercisesWith = 500;
    const user = await openEdit("barbell front squat");
    await user.type(screen.getByRole("searchbox", { name: "Fusionner dans…" }), "curl");
    await user.click(await screen.findByRole("button", { name: /dumbbell curl/ }));
    await user.click(screen.getByRole("button", { name: "Fusionner" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Échec de l'enregistrement.");
  });
});
