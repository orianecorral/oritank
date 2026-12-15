import { describe, expect, it } from "vitest";
import i18n from "../i18n";
import { dayOf, round1, showDate, showLoad, showRelative } from "./format";

const t = i18n.getFixedT("fr");

describe("Progress formatting", () => {
  it("shows each load kind's load in kg, rounded to 0.1", () => {
    expect(showLoad("external", 116.666, t, "fr")).toBe("116,7 kg");
    expect(showLoad("weighted_bodyweight", 36.666, t, "fr")).toBe("+36,7 kg");
    expect(showLoad("weighted_bodyweight", -5, t, "fr")).toBe("−5 kg");
    expect(showLoad("bodyweight", 0, t, "fr")).toBe("+0 kg");
    expect(showLoad("assisted", 10, t, "fr")).toBe("−10 kg");
    // Negative assistance means added load would be needed.
    expect(showLoad("assisted", -2.5, t, "fr")).toBe("+2,5 kg");
    expect(showLoad("timed", 5, t, "fr")).toBe("5 kg");
  });

  it("shows load ÷ bodyweight, dates and day numbers", () => {
    expect(showRelative(0.3846, t, "fr")).toBe("×0,38 PDC");
    expect(showDate("2026-11-01", "fr")).toBe("1 nov. 2026");
    expect(dayOf("1970-01-02")).toBe(1);
    expect(round1(1.25)).toBe(1.3);
  });
});
