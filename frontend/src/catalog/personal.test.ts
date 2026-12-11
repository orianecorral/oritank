import { describe, expect, it } from "vitest";
import { exercise } from "./fixtures";
import { personalised } from "./personal";

describe("personalised", () => {
  it("lists a shared Exercise's overrides", () => {
    expect(personalised(exercise("a", "A", { overridden: ["name", "tags"] }))).toEqual(["name", "tags"]);
  });

  it("has nothing to reset on an own Exercise that is not a Variation", () => {
    expect(personalised(exercise("b", "B", { custom: true }))).toEqual([]);
  });

  it("lists the fields an own Variation no longer inherits", () => {
    const variation = exercise("c", "C", { custom: true, parent_id: "a", inherits: ["tags", "media"] });
    expect(personalised(variation)).toEqual(["load_kind", "load_step"]);
  });
});
