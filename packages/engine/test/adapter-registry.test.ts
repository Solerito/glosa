// R1: qué lenguajes hay y qué gramática lee cada ruta.
import { describe, expect, it } from "vitest";
import { languageAdapters, openInput } from "../src";
import { adapterFor } from "./adapter-helpers";
import { folderInput } from "./input-helpers";

describe("registro de adaptadores", () => {
  it("tiene TypeScript, JavaScript, Python y C#", () => {
    expect(languageAdapters.map(({ id, label, extensions }) => [id, label, extensions])).toEqual([
      ["typescript", "TypeScript", ["ts", "tsx", "mts", "cts"]],
      ["javascript", "JavaScript", ["js", "jsx", "mjs", "cjs"]],
      ["python", "Python", ["py", "pyi"]],
      ["csharp", "C#", ["cs"]],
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
    ["a.py", "python", "python"],
    ["a.pyi", "python", "python"],
    ["a.cs", "csharp", "csharp"],
  ])("%s es %s y se lee con la gramática %s", (path, language, grammar) => {
    expect(adapterFor(path).id).toBe(language);
    expect(adapterFor(path).grammarFor(path)).toBe(grammar);
  });

  it("sirve como lista de lenguajes en `openInput`", async () => {
    const opened = await openInput(
      folderInput({ "a.ts": "", "b.cjs": "", "c.tsx": "", "d.py": "", "e.cs": "" }),
      languageAdapters,
    );
    if (!opened.ok) throw new Error(opened.code);
    expect(opened.project.inventory.files.map((file) => [file.path, file.language])).toEqual([
      ["a.ts", "typescript"],
      ["b.cjs", "javascript"],
      ["c.tsx", "typescript"],
      ["d.py", "python"],
      ["e.cs", "csharp"],
    ]);
  });
});
