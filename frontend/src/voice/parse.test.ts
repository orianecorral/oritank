import { describe, expect, it } from "vitest";
import type { LoadKind } from "../catalog/types";
import { digits } from "./numbers";
import { bestReading, type Heard, parseSet } from "./parse";

describe("spoken numbers", () => {
  it.each([
    ["quatre-vingt-deux et demi kilos", "82.5 kilos"],
    ["quatre-vingts", "80"],
    ["quatre-vingt-dix-sept", "97"],
    ["soixante-douze virgule cinq", "72.5"],
    ["soixante et onze", "71"],
    ["cent vingt-deux", "122"],
    ["deux cent dix", "210"],
    ["vingt et un", "21"],
    ["vingt cinq", "25"],
    ["trente reps", "30 reps"],
    ["82,5 kg", "82.5 kg"],
    ["82 virgule 5", "82.5"],
    ["8 et demi", "8.5"],
    ["cinq cinq", "5 5"],
    ["dix-sept", "17"],
    ["quatre vingt cinq reps", "85 reps"],
  ])("reads French: %s", (said, expected) => expect(digits(said, "fr")).toBe(expected));

  it.each([
    ["eighty two and a half kilos", "82.5 kilos"],
    ["one hundred and five", "105"],
    ["two hundred twenty", "220"],
    ["seventeen point five", "17.5"],
    ["eighty five", "85"],
    ["five five", "5 5"],
  ])("reads English: %s", (said, expected) => expect(digits(said, "en")).toBe(expected));
});

describe("one set, said in French", () => {
  const cases: [string, LoadKind, Heard][] = [
    ["80 kilos 5 reps RPE 8", "external", { load: 80, reps: 5, rpe: 8 }],
    ["80 kg, 5 répétitions", "external", { load: 80, reps: 5 }],
    ["80kg 5reps", "external", { load: 80, reps: 5 }],
    ["82,5 fois 5", "external", { load: 82.5, reps: 5 }],
    ["80 x 5 @ 8,5", "external", { load: 80, reps: 5, rpe: 8.5 }],
    ["quatre-vingts kilos cinq reps", "external", { load: 80, reps: 5 }],
    ["80 5", "external", { load: 80, reps: 5 }],
    ["5 reps à 80 kilos", "external", { load: 80, reps: 5 }],
    ["5 reps à 80", "external", { load: 80, reps: 5 }],
    ["80 kilos pour 5", "external", { load: 80, reps: 5 }],
    ["rpe huit et demi", "external", { rpe: 8.5 }],
    ["RP 9", "external", { rpe: 9 }],
    ["cette rep", "external", { reps: 7 }],
    ["sans kilos", "external", { load: 100 }],
    ["plus 5 kilos", "external", { loadBy: 5 }],
    ["enlève 2,5 kilos", "external", { loadBy: -2.5 }],
    ["plus 25 5 reps", "weighted_bodyweight", { load: 25, reps: 5 }],
    ["plus 25 kilos fois 3", "weighted_bodyweight", { load: 25, reps: 3 }],
    ["moins 20 kilos 8 reps", "assisted", { load: 20, reps: 8 }],
    ["12", "bodyweight", { reps: 12 }],
    ["45 secondes", "timed", { seconds: 45 }],
    ["une minute trente", "timed", { seconds: 90 }],
    ["1 minute", "timed", { seconds: 60 }],
    ["45", "timed", { seconds: 45 }],
    ["10 kilos 30 secondes", "timed", { load: 10, seconds: 30 }],
    ["80 kilos 5 reps c'est fait", "external", { load: 80, reps: 5, done: true }],
    ["série validée", "external", { done: true }],
  ];
  it.each(cases)("%s (%s)", (said, kind, expected) => expect(parseSet(said, "fr", kind)).toEqual(expected));

  it("takes a lone number as reps only at rest", () => {
    expect(parseSet("80", "fr", "external")).toEqual({});
    expect(parseSet("6", "fr", "external", true)).toEqual({ reps: 6 });
    expect(parseSet("6 RPE 9", "fr", "external", true)).toEqual({ reps: 6, rpe: 9 });
    expect(parseSet("je repars", "fr", "external", true)).toEqual({ go: true });
  });

  it.each(["", "bonjour", "RPE 3", "5,5 reps", "2000 kilos", "il fait chaud dans 3 4 7 pays"])("writes no number from: %s", (said) => {
    expect(parseSet(said, "fr", said.includes("pays") ? "bodyweight" : "external")).toEqual({});
  });
});

describe("one set, said in English", () => {
  const cases: [string, LoadKind, Heard][] = [
    ["80 kilos for 5 reps RPE 8", "external", { load: 80, reps: 5, rpe: 8 }],
    ["eighty kilos five reps", "external", { load: 80, reps: 5 }],
    ["80 for 5 done", "external", { load: 80, reps: 5, done: true }],
    ["ate reps", "external", { reps: 8 }],
    ["add 5 kilos", "external", { loadBy: 5 }],
    ["one minute and 30 seconds", "timed", { seconds: 90 }],
  ];
  it.each(cases)("%s (%s)", (said, kind, expected) => expect(parseSet(said, "en", kind)).toEqual(expected));
});

it("keeps the reading that says the most", () => {
  expect(bestReading(["80 kilos cinéma", "80 kilos 5 reps", "80 kilos 6 reps"], "fr", "external")).toEqual({
    text: "80 kilos 5 reps",
    heard: { load: 80, reps: 5 },
  });
  expect(bestReading([], "fr", "external")).toEqual({ text: "", heard: {} });
});
