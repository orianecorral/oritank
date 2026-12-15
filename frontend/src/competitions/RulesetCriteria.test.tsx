import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import "../i18n";
import i18n from "../i18n";
import { RulesetCriteria } from "./RulesetCriteria";
import { parseRulesets } from "./rulesets";
import { COMP_SQUAT } from "./fixtures";

// Invented criteria, for the test only: the real ones are written in #38.
const WITH_CRITERIA = parseRulesets({
  rulesets: [
    {
      id: "final_rep",
      name: "Final Rep",
      lifts: [
        {
          key: "squat",
          exercises: [{ key: "oritank:squat", id: COMP_SQUAT.id }],
          criteria: [
            { fr: "Premier critère inventé", en: "First invented criterion" },
            { fr: "Second critère inventé", en: "" },
          ],
        },
      ],
    },
    {
      id: "fnsl",
      name: "FNSL",
      lifts: [{ key: "squat", exercises: [{ key: "oritank:squat", id: COMP_SQUAT.id }], criteria: [] }],
    },
  ],
});

describe("RulesetCriteria", () => {
  it("lists each federation's criteria, with a placeholder where none are written", async () => {
    await i18n.changeLanguage("fr");
    render(<RulesetCriteria exerciseId={COMP_SQUAT.id} rulesets={WITH_CRITERIA} />);
    const list = screen.getByRole("list", { name: "Final Rep" });
    expect([...list.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Premier critère inventé", "Second critère inventé"]);
    expect(screen.getByRole("heading", { name: "FNSL" })).toBeInTheDocument();
    expect(screen.getByText("Les critères FNSL seront ajoutés ici.")).toBeInTheDocument();
  });

  it("reads English, falling back to French", async () => {
    await i18n.changeLanguage("en");
    render(<RulesetCriteria exerciseId={COMP_SQUAT.id} rulesets={WITH_CRITERIA} />);
    const list = screen.getByRole("list", { name: "Final Rep" });
    expect([...list.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["First invented criterion", "Second critère inventé"]);
    await i18n.changeLanguage("fr");
  });

  it("keeps the general placeholder for a Competition Lift no federation names", () => {
    render(<RulesetCriteria exerciseId="custom-lift" rulesets={WITH_CRITERIA} />);
    expect(screen.getByText("Les critères d'arbitrage apparaîtront ici.")).toBeInTheDocument();
  });
});
