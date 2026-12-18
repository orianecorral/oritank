import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { localDb } from "../db/local";
import { backend } from "../test/server";
import { CATALOG } from "./fixtures";
import { MatchReview, type Resolutions } from "./MatchReview";
import { type MatchResult, matchNames } from "./personal";
import { syncCatalog } from "./sync";

const EXACT: MatchResult = {
  name: "Squats",
  exact: { exercise_id: "sq", name: "Squat", score: 1 },
  candidates: [],
};
const CLOSE: MatchResult = {
  name: "Tractions lestés pause",
  exact: null,
  candidates: [
    { exercise_id: "wp", name: "Weighted pull-up", score: 0.8 },
    { exercise_id: "cu", name: "dumbbell curl", score: 0.4 },
  ],
};
const NOTHING: MatchResult = { name: "Planche lean", exact: null, candidates: [] };

beforeEach(async () => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: structuredClone(CATALOG) };
  await syncCatalog(localDb);
});

function show(results: MatchResult[]) {
  const onDone = vi.fn<(resolved: Resolutions) => void>();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MatchReview results={results} onDone={onDone} />
    </QueryClientProvider>,
  );
  return { onDone, user: userEvent.setup() };
}

const item = (name: string) => screen.getByRole("group", { name });

describe("MatchReview", () => {
  it("applies exact matches and continues at once when nothing needs review", async () => {
    const { onDone, user } = show([EXACT]);
    expect(screen.getByText("« Squats » → Squat")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "À vérifier" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Continuer" }));
    expect(onDone).toHaveBeenCalledWith({ Squats: "sq" });
  });

  it("never preselects a close match", async () => {
    show([EXACT, CLOSE]);
    for (const radio of within(item(CLOSE.name)).getAllByRole("radio")) expect(radio).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Confirmer" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Continuer" })).toBeDisabled();
  });

  it("confirming a match records the spelling as an Alias", async () => {
    const { onDone, user } = show([EXACT, CLOSE]);
    await user.click(within(item(CLOSE.name)).getByLabelText("Weighted pull-up"));
    await user.click(screen.getByRole("button", { name: "Confirmer" }));
    expect(await screen.findByText("« Tractions lestés pause » confirmé")).toBeInTheDocument();
    expect(backend.exerciseRequests).toEqual([
      { method: "POST", path: "/exercises/aliases", body: { exercise_id: "wp", alias: "Tractions lestés pause" } },
    ]);
    await user.click(screen.getByRole("button", { name: "Continuer" }));
    expect(onDone).toHaveBeenCalledWith({ Squats: "sq", "Tractions lestés pause": "wp" });
  });

  it("keeps every name left as written, in one tap", async () => {
    const { onDone, user } = show([EXACT, CLOSE, NOTHING]);
    await user.click(screen.getByRole("button", { name: "Garder les 2 noms tels quels" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Continuer" })).toBeEnabled());
    expect(backend.exerciseRequests.map((r) => [r.path, r.body])).toEqual([
      ["/exercises", { name: CLOSE.name }],
      ["/exercises", { name: NOTHING.name }],
    ]);
    await user.click(screen.getByRole("button", { name: "Continuer" }));
    const [resolved] = onDone.mock.calls[0]!;
    expect(Object.keys(resolved).sort()).toEqual([NOTHING.name, "Squats", CLOSE.name].sort());
    expect(resolved["Squats"]).toBe("sq");
  });

  it("says when keeping the names fails", async () => {
    backend.failExercisesWith = 500;
    const { user } = show([NOTHING]);
    await user.click(screen.getByRole("button", { name: "Garder le nom restant tel quel" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Échec. Réessaie.");
    expect(item(NOTHING.name)).toBeInTheDocument();
  });

  it("previews a suggestion without choosing it", async () => {
    const steps = { en: ["Curl it."], fr: ["Fléchis les coudes."] };
    await localDb.catalogExercises.update("cu", { steps, equipment: "dumbbell", muscles: { target: "biceps" } });
    const { user } = show([CLOSE]);
    const open = screen.getByRole("button", { name: "Aperçu de dumbbell curl" });
    expect(open).toHaveAttribute("aria-expanded", "false");
    await user.click(open);
    const preview = screen.getByRole("region", { name: "Aperçu de dumbbell curl" });
    expect(await within(preview).findByText("Fléchis les coudes.")).toBeInTheDocument();
    expect(within(preview).getByText("haltères · biceps")).toBeInTheDocument();
    expect(within(preview).getByRole("link")).toHaveAttribute(
      "href",
      "https://www.youtube.com/results?search_query=dumbbell+curl",
    );
    for (const radio of screen.getAllByRole("radio")) expect(radio).not.toBeChecked();
    // One preview at a time.
    await user.click(screen.getByRole("button", { name: "Aperçu de Weighted pull-up" }));
    expect(screen.getAllByRole("region", { name: /Aperçu/ })).toHaveLength(1);
    expect(screen.getByText("Pas de description pour cet exercice.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Aperçu de Weighted pull-up" }));
    expect(screen.queryByRole("region", { name: /Aperçu/ })).not.toBeInTheDocument();
  });

  it("looks a written name up on YouTube", () => {
    show([NOTHING]);
    const link = screen.getByRole("link", { name: "Voir des vidéos de Planche lean sur YouTube" });
    expect(link).toHaveAttribute("href", "https://www.youtube.com/results?search_query=Planche+lean");
    expect(link).toHaveAttribute("rel", "noreferrer noopener");
  });

  it("finds an Exercise the suggestions missed", async () => {
    const { onDone, user } = show([CLOSE]);
    await user.click(screen.getByLabelText("Chercher dans le catalogue"));
    expect(screen.getByRole("button", { name: "Confirmer" })).toBeDisabled();
    const search = { name: "Chercher un exercice" };
    await user.type(screen.getByRole("searchbox", search), "weighted");
    await user.click(await screen.findByRole("button", { name: /^Weighted pull-up/ }));
    await user.click(screen.getByRole("button", { name: "Changer" }));
    await user.type(screen.getByRole("searchbox", search), "squat");
    await user.click(await screen.findByRole("button", { name: /^Squat/ }));
    expect(screen.getByRole("region", { name: "Aperçu de Squat" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Nom")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Continuer" })).toBeEnabled());
    expect(backend.exerciseRequests).toEqual([
      { method: "POST", path: "/exercises/aliases", body: { exercise_id: "sq", alias: CLOSE.name } },
    ]);
    await user.click(screen.getByRole("button", { name: "Continuer" }));
    expect(onDone).toHaveBeenCalledWith({ [CLOSE.name]: "sq" });
  });

  it("creates a New Exercise, keeping the written spelling as an Alias", async () => {
    const { onDone, user } = show([NOTHING]);
    expect(screen.getByText("Aucun exercice proche.")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Nouvel exercice"));
    const name = screen.getByLabelText("Nom");
    expect(name).toHaveValue("Planche lean");
    await user.clear(name);
    expect(screen.getByRole("button", { name: "Confirmer" })).toBeDisabled();
    await user.type(name, "Planche penchée");
    await user.click(screen.getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(backend.exerciseRequests).toHaveLength(2));
    expect(backend.exerciseRequests[0]?.body).toEqual({ name: "Planche penchée", parent_id: null });
    expect(backend.exerciseRequests[1]?.body).toEqual({ exercise_id: "new-5", alias: "Planche lean" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Continuer" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Continuer" }));
    expect(onDone).toHaveBeenCalledWith({ "Planche lean": "new-5" });
  });

  it("creates a Variation of a picked parent", async () => {
    const { onDone, user } = show([NOTHING]);
    await user.click(screen.getByLabelText("Variante de…"));
    expect(screen.getByRole("button", { name: "Confirmer" })).toBeDisabled();
    await user.type(screen.getByRole("searchbox", { name: "Exercice parent" }), "weighted");
    await user.click(await screen.findByRole("button", { name: /Weighted pull-up/ }));
    expect(screen.getByText(/Variante de Weighted pull-up/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Changer" }));
    await user.type(screen.getByRole("searchbox", { name: "Exercice parent" }), "squat");
    await user.click(await screen.findByRole("button", { name: /^Squat/ }));
    await user.click(screen.getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(backend.exerciseRequests).toHaveLength(1));
    expect(backend.exerciseRequests[0]?.body).toEqual({ name: "Planche lean", parent_id: "sq" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Continuer" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Continuer" }));
    expect(onDone).toHaveBeenCalledWith({ "Planche lean": "new-5" });
  });

  it("says when a confirmation fails and lets the Athlete retry", async () => {
    backend.failExercisesWith = 500;
    const { user } = show([CLOSE]);
    await user.click(screen.getByLabelText("dumbbell curl"));
    await user.click(screen.getByRole("button", { name: "Confirmer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Échec. Réessaie.");
    expect(screen.getByRole("button", { name: "Continuer" })).toBeDisabled();
  });
});

describe("matchNames", () => {
  it("posts the written names and returns the results", async () => {
    expect(await matchNames(["Dips"])).toEqual([{ name: "Dips", exact: null, candidates: [] }]);
    expect(backend.exerciseRequests).toEqual([{ method: "POST", path: "/exercises/match", body: { names: ["Dips"] } }]);
  });
});
