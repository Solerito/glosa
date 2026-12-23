// R1: dos lenguajes sobre el mismo código, y qué gramática lee cada ruta.
import { describe, expect, it } from "vitest";
import { languageAdapters, openInput } from "../src";
import { adapterFor } from "./adapter-helpers";
import { folderInput } from "./input-helpers";

describe("registro de adaptadores", () => {
  it("tiene TypeScript y JavaScript", () => {
    expect(languageAdapters.map(({ id, label, extensions }) => [id, label, extensions])).toEqual([
      ["typescript", "TypeScript", ["ts", "tsx", "mts", "cts"]],
      ["javascript", "JavaScript", ["js", "jsx", "mjs", "cjs"]],
    ]);
  });

  it.each([
    ["a.ts", "typescript", "typescript"],
    ["a.mts", "typescript", "typescript"],
    ["a.cts", "typescript", "typescript"],
    ["a.d.ts", "typescript", "typescript"],
    ["src/a.tsx", "typescript", "tsx"],
    ["A.TSX", "typescript", "tsx"],
    ["a.js", "javascript", "javascript"],
    ["a.mjs", "javascript", "javascript"],
    ["a.cjs", "javascript", "javascript"],
    ["a.jsx", "javascript", "javascript"],
  ])("%s es %s y se lee con la gramática %s", (path, language, grammar) => {
    expect(adapterFor(path).id).toBe(language);
    expect(adapterFor(path).grammarFor(path)).toBe(grammar);
  });

  it("sirve como lista de lenguajes en `openInput`", async () => {
    const opened = await openInput(
      folderInput({ "a.ts": "", "b.cjs": "", "c.tsx": "", "d.py": "" }),
      languageAdapters,
    );
    if (!opened.ok) throw new Error(opened.code);
    expect(opened.project.inventory.files.map((file) => [file.path, file.language])).toEqual([
      ["a.ts", "typescript"],
      ["b.cjs", "javascript"],
      ["c.tsx", "typescript"],
      ["d.py", null],
    ]);
  });
});
