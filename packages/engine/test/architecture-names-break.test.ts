// Intentos de colar una condición por lenguaje sin que la vea la prueba de R12 (3.5).
import { describe, expect, it } from "vitest";
import { languageAdapters } from "../src";
import { conditionsByLanguage } from "./architecture-names";

const check = (source: string) =>
  conditionsByLanguage("generators/a.ts", source, languageAdapters).length;

describe("R12: formas que también son condiciones por lenguaje", () => {
  it.each([
    'if (name === "__init__.py") return;',
    'const isEntry = path.endsWith("Program.cs");',
    'const isBarrel = path.endsWith("/index.ts");',
    'const isDeclaration = path.endsWith(".d.ts");',
    'const found = new RegExp("\\\\.py$").test(path);',
    'const found = path.match("\\\\.tsx?$");',
  ])("detecta %j", (source) => {
    expect(check(source)).toBeGreaterThan(0);
  });

  it.each([
    "const found = items.includes(module.language);",
    'const fence = "```";',
    "const same = a.language === b.language;",
  ])("no toma por condición %j", (source) => {
    expect(check(source)).toBe(0);
  });
});
