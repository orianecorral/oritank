import { describe, expect, it } from "vitest";
import { CATALOG, CURL, exercise, SQUAT, WEIGHTED_PULL } from "./fixtures";
import { normalise } from "./normalise";
import { buildIndex, searchCatalog } from "./search";

describe("normalise", () => {
  it.each([
    ["Tractions Lestées!", "tractions lestees"],
    ["  Pull-Up  (bar) ", "pull up bar"],
    ["Développé   couché", "developpe couche"],
    ["45°", "45"],
  ])("%s → %s", (input, expected) => {
    expect(normalise(input)).toBe(expected);
  });
});

const index = buildIndex(CATALOG);
const names = (query: string, tag: string | null = null) =>
  searchCatalog(index, query, tag).map((hit) => hit.exercise.name);

describe("searchCatalog", () => {
  it("ranks the exact name first; within a tier the shorter name wins", () => {
    // "jump squat" and "barbell front squat" both have a word starting with "squat".
    expect(names("squat")).toEqual(["Squat", "jump squat", "barbell front squat"]);
  });

  it("ranks starts-with above a word match above a plain substring", () => {
    const tiers = buildIndex([exercise("c", "xcurl"), exercise("b", "a curl"), exercise("a", "curlz")]);
    const ranked = searchCatalog(tiers, "curl", null).map((hit) => hit.exercise.name);
    expect(ranked).toEqual(["curlz", "a curl", "xcurl"]);
  });

  it("finds a French Alias without accents and says which Alias matched", () => {
    const [hit, ...rest] = searchCatalog(index, "tractions lestees", null);
    expect(rest).toEqual([]);
    expect(hit?.exercise).toBe(WEIGHTED_PULL);
    expect(hit?.alias).toBe("tractions lestées");
  });

  it("finds by a prefix of an Alias", () => {
    expect(names("traction")).toEqual(["Weighted pull-up"]);
    expect(names("HALTERE")).toEqual(["dumbbell curl"]);
  });

  it("does not report an Alias when the name itself matches", () => {
    expect(searchCatalog(index, "squat", null)[0]?.alias).toBeNull();
  });

  it("matches every word in any order", () => {
    expect(names("squat front")).toEqual(["barbell front squat"]);
  });

  it("filters by Tag", () => {
    expect(names("", "Pull ups")).toEqual(["Weighted pull-up"]);
    expect(names("squat", "Upper")).toEqual([]);
  });

  it("lists Competition Lifts first, then by name, when the query is empty", () => {
    expect(names("")).toEqual(["Squat", "Weighted pull-up", "barbell front squat", "dumbbell curl", "jump squat"]);
  });

  it("finds nothing for an unknown word", () => {
    expect(searchCatalog(index, "zzz", null)).toEqual([]);
    expect(CURL.tags).toContain("Upper");
    expect(SQUAT.is_competition_lift).toBe(true);
  });
});
