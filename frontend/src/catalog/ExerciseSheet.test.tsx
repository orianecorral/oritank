import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderApp } from "../test/render";
import { backend } from "../test/server";
import { exercise } from "./fixtures";
import { CHIN_UP, COMPETITION_LIFTS } from "../competitions/fixtures";
import type { SchemaMedia } from "./types";

const VIDEO: SchemaMedia = {
  kind: "video",
  provider: "wger",
  url: "https://wger.de/media/exercise-video/615/v.mp4",
  thumb_url: null,
  licence: "CC-BY-SA-4.0",
  licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
  author: "Vic Video",
  source_url: "https://wger.de/en/exercise/615/view-base",
};
const GIF: SchemaMedia = {
  kind: "image",
  provider: "commons",
  url: "https://upload.wikimedia.org/wikipedia/commons/e/ed/Squat.gif",
  thumb_url: "https://upload.wikimedia.org/wikipedia/commons/e/ed/Squat.gif",
  licence: "PD",
  licence_url: "https://commons.wikimedia.org/wiki/Help:Public_domain",
  author: "Pat Painter",
  source_url: "https://commons.wikimedia.org/wiki/File:Squat.gif",
};

const SQUAT = exercise("sq", "Squat", {
  is_competition_lift: true,
  muscles: { target: "quads", group: "upper legs", secondary: ["glutes", "adductors"] },
  steps: { en: ["Unrack the bar.", "Sit down."], fr: ["Sors la barre.", "Descends."] },
  mistakes: { en: ["Cutting depth."], fr: ["Descendre trop haut."] },
  media: [GIF, VIDEO],
});
const PAUSE = exercise("ps", "Pause squat", {
  parent_id: "sq",
  steps: { en: ["Pause at the bottom."], fr: ["Marque une pause en bas."] },
});
const CURL = exercise("cu", "dumbbell curl", {
  muscles: { target: "biceps", secondary: [] },
  steps: { en: ["Curl."] },
});
const HACKED = exercise("hk", "hacked", {
  media: [{ ...GIF, url: "https://evil.example/x.gif" }, { ...VIDEO, source_url: "javascript:alert(1)" }],
});

const setOnline = (value: boolean) => {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => value });
  window.dispatchEvent(new Event(value ? "online" : "offline"));
};

beforeEach(() => {
  backend.signedIn = true;
  backend.catalog = { version: "v1", attribution: null, exercises: [SQUAT, PAUSE, CURL, HACKED] };
});
afterEach(() => setOnline(true));

const section = (name: RegExp | string) => screen.getByRole("region", { name });

describe("Exercise Sheet", () => {
  it("shows muscles, steps and mistakes in French", async () => {
    renderApp("/exercises/sq");
    expect(await screen.findByRole("heading", { level: 1, name: "Squat" })).toBeInTheDocument();
    const muscles = section("Muscles");
    expect(muscles).toHaveTextContent("quadriceps");
    expect(muscles).toHaveTextContent("fessiers");
    expect(muscles).toHaveTextContent("adducteurs");
    expect(within(section("Étapes")).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Sors la barre.",
      "Descends.",
    ]);
    expect(section("Erreurs fréquentes")).toHaveTextContent("Descendre trop haut.");
    expect(screen.getByRole("link", { name: "Retour aux exercices" })).toHaveAttribute("href", "/exercises");
  });

  it("follows the Athlete's language", async () => {
    backend.settings.language = "en";
    renderApp("/exercises/sq");
    await waitFor(() => expect(screen.getByRole("region", { name: "Steps" })).toBeInTheDocument());
    expect(section("Steps")).toHaveTextContent("Unrack the bar.");
    expect(section("Common mistakes")).toHaveTextContent("Cutting depth.");
  });

  it("credits every media item with its licence, author and source", async () => {
    renderApp("/exercises/sq");
    const schema = await screen.findByRole("region", { name: "Démonstration" });
    const image = within(schema).getByRole("img", { name: /Squat/ });
    expect(image).toHaveAttribute("src", GIF.url);
    expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
    const video = schema.querySelector("video")!;
    expect(video).toHaveAttribute("src", VIDEO.url);
    expect(video).toHaveAttribute("preload", "none");

    const pd = within(schema).getByRole("link", { name: "Domaine public" });
    expect(pd).toHaveAttribute("href", GIF.licence_url);
    expect(within(schema).getByRole("link", { name: "CC BY-SA 4.0" })).toHaveAttribute("href", VIDEO.licence_url);
    expect(schema).toHaveTextContent("Pat Painter");
    expect(schema).toHaveTextContent("Vic Video");
    const sources = within(schema).getAllByRole("link", { name: "Source" });
    expect(sources.map((a) => a.getAttribute("href"))).toEqual([GIF.source_url, VIDEO.source_url]);
    for (const link of within(schema).getAllByRole("link")) {
      expect(link).toHaveAttribute("rel", "noreferrer noopener");
      expect(link).toHaveAttribute("target", "_blank");
    }
  });

  it("says the video needs a connection when offline", async () => {
    setOnline(false);
    renderApp("/exercises/sq");
    const schema = await screen.findByRole("region", { name: "Démonstration" });
    expect(schema.querySelector("video")).toBeNull();
    expect(schema).toHaveTextContent("La vidéo nécessite une connexion à internet.");
    expect(schema).toHaveTextContent("Vic Video");
    act(() => setOnline(true));
    await waitFor(() => expect(schema.querySelector("video")).not.toBeNull());
  });

  it("shows the parent's Schema for a Variation", async () => {
    renderApp("/exercises/ps");
    const schema = await screen.findByRole("region", { name: "Démonstration" });
    expect(within(schema).getByRole("img")).toHaveAttribute("src", GIF.url);
    expect(schema).toHaveTextContent("Repris de Squat.");
    expect(screen.queryByRole("region", { name: "Critères du règlement" })).not.toBeInTheDocument();
  });

  it("has no Schema section without media, and none for unsafe media", async () => {
    renderApp("/exercises/cu");
    expect(await screen.findByRole("heading", { level: 1, name: "dumbbell curl" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Démonstration" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Erreurs fréquentes" })).not.toBeInTheDocument();
    // No French steps: the English ones stand in.
    expect(section("Étapes")).toHaveTextContent("Curl.");
  });

  it("drops media off the allow-list", async () => {
    renderApp("/exercises/hk");
    expect(await screen.findByRole("heading", { level: 1, name: "hacked" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Démonstration" })).not.toBeInTheDocument();
    expect(document.querySelector('[href^="javascript"]')).toBeNull();
  });

  it("leaves a Ruleset criteria slot on a Competition Lift", async () => {
    renderApp("/exercises/sq");
    const slot = await screen.findByRole("region", { name: "Critères du règlement" });
    expect(slot).toHaveTextContent("Les critères d'arbitrage apparaîtront ici.");
  });

  it("shows both federations' criteria on a seeded Competition Lift", async () => {
    backend.catalog = { version: "v1", attribution: null, exercises: COMPETITION_LIFTS };
    renderApp(`/exercises/${CHIN_UP.id}`);
    const slot = await screen.findByRole("region", { name: "Critères du règlement" });
    expect(within(slot).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Final Rep", "FNSL"]);
    // The criteria text comes with #38; until then each federation has a placeholder.
    expect(slot).toHaveTextContent("Les critères Final Rep seront ajoutés ici.");
    expect(slot).toHaveTextContent("Les critères FNSL seront ajoutés ici.");
  });

  it("falls back to the other language's text", async () => {
    backend.settings.language = "en";
    backend.catalog = {
      version: "v1",
      attribution: null,
      exercises: [exercise("fo", "french only", { steps: { fr: ["Pousse."] }, mistakes: { fr: ["Rebondir."] } })],
    };
    renderApp("/exercises/fo");
    await waitFor(() => expect(screen.getByRole("region", { name: "Steps" })).toHaveTextContent("Pousse."));
    expect(section("Common mistakes")).toHaveTextContent("Rebondir.");
  });

  it("explains that the catalog needs one online visit", async () => {
    backend.catalogOffline = true;
    renderApp("/exercises/sq");
    expect(await screen.findByText(/première connexion/)).toBeInTheDocument();
  });

  it("says when the Exercise is unknown", async () => {
    renderApp("/exercises/nope");
    expect(await screen.findByText("Cet exercice n'est pas dans le catalogue.")).toBeInTheDocument();
  });

  it("opens from the cache with the network off", async () => {
    const first = renderApp("/exercises/sq");
    await screen.findByRole("heading", { level: 1, name: "Squat" });
    first.unmount();
    backend.catalogOffline = true;
    renderApp("/exercises/sq");
    expect(await screen.findByRole("heading", { level: 1, name: "Squat" })).toBeInTheDocument();
    expect(section("Erreurs fréquentes")).toHaveTextContent("Descendre trop haut.");
  });
});
