// @vitest-environment node
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import en from "./en.json";
import fr from "./fr.json";

function keys(obj: object, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === "object" ? keys(v as object, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe("translations", () => {
  it("French and English have exactly the same keys", () => {
    expect(keys(en).sort()).toEqual(keys(fr).sort());
  });

  it("the lint rule rejects hard-coded JSX text", async () => {
    const eslint = new ESLint();
    const [result] = await eslint.lintText(
      'export const Greeting = () => <p>Bonjour</p>;\nexport function Other() {\n  return <p>Salut</p>;\n}\n',
      { filePath: "src/planted-literal.tsx" },
    );
    const rules = result!.messages.map((m) => m.ruleId);
    expect(rules.filter((r) => r === "i18next/no-literal-string")).toHaveLength(2);
  }, 30_000); // loading ESLint is slow when the whole suite runs in parallel
});
