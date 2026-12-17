import { describe, expect, it } from "vitest";
import { criterionText, federationName, liftOf, parseRulesets, RULESETS, rulesetById, rulesetsJudging } from "./rulesets";

const PULL_UP = "94b87104-6de2-50db-a7a2-e5c66e8692ef";
const CHIN_UP = "82588ed5-3c7e-56bd-bd3c-672116ec3db0";
const SQUAT = "96510eda-7ec4-50ff-b9b0-7bfb81eba989";

// Invented, for the test only: the real criteria are written in #38.
const WITH_CRITERIA = parseRulesets({
  rulesets: [
    {
      id: "fnsl",
      name: "FNSL",
      lifts: [
        {
          key: "squat",
          exercises: [{ key: "oritank:squat", id: SQUAT }],
          criteria: [{ fr: "Critère de test", en: "Test criterion" }],
        },
      ],
    },
  ],
});

describe("the bundled Rulesets", () => {
  it("ship Final Rep and FNSL with the four streetlifting lifts in meet order", () => {
    expect(RULESETS.map((r) => r.id)).toEqual(["final_rep", "fnsl"]);
    for (const ruleset of RULESETS) {
      expect(ruleset.lifts.map((l) => l.key)).toEqual(["muscle_up", "pull", "dip", "squat"]);
    }
  });

  it("finds a federation by id", () => {
    expect(rulesetById("fnsl")?.name).toBe("FNSL");
    expect(rulesetById("ipf")).toBeUndefined();
    expect(federationName("final_rep")).toBe("Final Rep");
    expect(federationName("ipf")).toBe("ipf"); // pulled from a newer server: shown as it is
  });

  it("lets Pull be a pull-up or a chin-up", () => {
    const fnsl = rulesetById("fnsl")!;
    expect(liftOf(fnsl, PULL_UP)?.key).toBe("pull");
    expect(liftOf(fnsl, CHIN_UP)?.key).toBe("pull");
    expect(liftOf(fnsl, "bench")).toBeUndefined();
  });

  it("lists every federation judging an Exercise, for its Exercise Sheet", () => {
    expect(rulesetsJudging(CHIN_UP).map(({ ruleset, lift }) => [ruleset.id, lift.key])).toEqual([
      ["final_rep", "pull"],
      ["fnsl", "pull"],
    ]);
    expect(rulesetsJudging("bench")).toEqual([]);
  });

  it("has no criteria text yet: #38 writes it", () => {
    for (const ruleset of RULESETS) for (const lift of ruleset.lifts) expect(lift.criteria).toEqual([]);
  });
});

describe("criterionText", () => {
  it("reads the language, falling back to French", () => {
    const { lift } = rulesetsJudging(SQUAT, WITH_CRITERIA)[0]!;
    const [criterion] = lift.criteria;
    expect(criterionText(criterion!, "en")).toBe("Test criterion");
    expect(criterionText(criterion!, "fr")).toBe("Critère de test");
    expect(criterionText(criterion!, "de")).toBe("Critère de test");
    expect(criterionText({ fr: "Seulement en français", en: "" }, "en")).toBe("Seulement en français");
    expect(criterionText({ fr: "", en: "English only" }, "fr")).toBe("English only");
  });
});

describe("parseRulesets", () => {
  it("drops an unknown federation and a criterion without text, and fills a missing language", () => {
    const parsed = parseRulesets({
      rulesets: [
        { id: "ipf", name: "IPF", lifts: [] },
        {
          id: "final_rep",
          name: "Final Rep",
          lifts: [{ key: "squat", exercises: [{ key: "k", id: SQUAT }], criteria: [{ fr: " ", en: " " }, { en: "Only English" }, { fr: "Seulement français" }] }],
        },
      ],
    });
    expect(parsed.map((r) => r.id)).toEqual(["final_rep"]);
    expect(parsed[0]!.lifts[0]!.criteria).toEqual([
      { fr: "", en: "Only English" },
      { fr: "Seulement français", en: "" },
    ]);
    expect(parsed[0]!.lifts[0]!.exerciseIds).toEqual([SQUAT]);
  });
});
