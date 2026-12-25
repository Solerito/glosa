// Python (3.1): poner o cambiar un docstring no caduca nada (R16); cambiar el código, sí.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { FileExtraction } from "../src";
import { extract, find } from "./adapter-helpers";
import { readFolder } from "./fixture-files";

const hashes = (result: FileExtraction) =>
  Object.fromEntries(result.symbols.map((symbol) => [symbol.id, symbol.hashText]));

const EXTRA = `class Short: x: int = 1
def one(): return 1
def two():  # nota
    pass
def three(
    a,
) -> None:
    # dentro
    return None
if True:
    class In:
        y = 2
        def m(self): self.z = 1
        def __init__(self):
            self.w = 1; self.v = 2
`;

const sources = [
  ...Object.entries(readFolder("projects/py-basic")).map(([path, source]) => ({ path, source })),
  { path: "extra.py", source: EXTRA },
].filter(({ path }) => path.endsWith(".py"));

/** Detrás del `:` que cierra la cabecera: el primero fuera de paréntesis y corchetes. */
function headerEnd(source: string, from: number): number {
  let depth = 0;
  for (let at = from; at < source.length; at += 1) {
    const char = source[at] as string;
    if ("([".includes(char)) depth += 1;
    else if (")]".includes(char)) depth -= 1;
    else if (char === ":" && depth === 0) return at + 1;
  }
  throw new Error("sin `:`");
}

interface Place {
  /** Dónde se escribe y qué se quita para escribirlo. */
  from: number;
  to: number;
  text: (doc: string) => string;
}

const indentOf = (source: string, at: number) => {
  const start = source.lastIndexOf("\n", at - 1) + 1;
  return /^[ \t]*/.exec(source.slice(start, at))?.[0] ?? "";
};

/** Sin docstring, dónde se le puede poner a cada símbolo; con él, dónde está para cambiarlo. */
function placesOf(source: string, result: FileExtraction, eol: string): Place[] {
  const places: Place[] = [];
  for (const symbol of result.symbols) {
    const { doc, span } = symbol;
    if (doc) {
      places.push({ from: doc.span.startOffset, to: doc.span.endOffset, text: (d) => d });
      continue;
    }
    const isBlock = /^(async def|def|class) /.test(symbol.signature);
    if (!isBlock) {
      // Un atributo se documenta debajo, si su sentencia acaba la línea.
      const end = source.indexOf("\n", span.endOffset);
      const rest = source.slice(span.endOffset, end < 0 ? source.length : end);
      if (!/^[ \t]*(#[^\n]*)?\r?$/.test(rest) || end < 0) continue;
      const indent = indentOf(source, span.startOffset);
      places.push({ from: end + 1, to: end + 1, text: (d) => `${indent}${d}${eol}` });
      continue;
    }
    const colon = headerEnd(
      source,
      source.indexOf(symbol.signature.startsWith("class ") ? "class " : "def ", span.startOffset),
    );
    const rest = source.slice(colon, source.indexOf("\n", colon));
    const indent = `${indentOf(source, span.startOffset)}    `;
    const sameLine = rest.trim() !== "" && !rest.trim().startsWith("#");
    if (sameLine) {
      const to = colon + rest.length - rest.trimStart().length;
      places.push({ from: colon, to, text: (d) => `${eol}${indent}${d}${eol}${indent}` });
    } else {
      // Delante de la primera línea del cuerpo, con su sangría.
      let at = source.indexOf("\n", colon) + 1;
      while (/^[ \t]*(#[^\n]*)?\r?\n/.test(source.slice(at))) at = source.indexOf("\n", at) + 1;
      const own = /^[ \t]*/.exec(source.slice(at))?.[0] ?? indent;
      places.push({ from: at, to: at, text: (d) => `${own}${d}${eol}` });
    }
  }
  return places;
}

const DOCS = ['"""x"""', '"""Uno.\n\n    Args:\n        a: algo\n    """', "r'y'"];

describe("R16", () => {
  it("poner o cambiar docstrings en cualquier símbolo no cambia `hashText`", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...sources),
        fc.array(fc.nat(), { minLength: 1, maxLength: 6 }),
        fc.constantFrom(...DOCS),
        fc.constantFrom("\n", "\r\n"),
        async ({ path, source }, picks, doc, eol) => {
          const text = source.replaceAll("\n", eol);
          const before = await extract(text, path);
          const places = placesOf(text, before, eol);
          fc.pre(places.length > 0);
          const chosen = [...new Set(picks.map((pick) => places[pick % places.length] as Place))];
          let changed = text;
          for (const place of chosen.sort((a, b) => b.from - a.from)) {
            changed =
              changed.slice(0, place.from) +
              place.text(doc.replaceAll("\n", eol)) +
              changed.slice(place.to);
          }
          const after = await extract(changed, path);
          expect(after.diagnostics).toEqual(before.diagnostics);
          expect(hashes(after)).toEqual(hashes(before));
        },
      ),
      { numRuns: 500 },
    );
  }, 60_000);

  const hashOf = async (source: string, name: string) =>
    find(await extract(source, "a.py"), name).hashText;

  it.each([
    ["x: int = 1\n", 'x: int = 1\n"""Doc."""\n', "x"],
    [
      "class A:\n    a = 1\n    b = 2\n",
      'class A:\n    a = 1\n    """A."""\n    b = 2\n    """B."""\n',
      "A",
    ],
    [
      "class A:\n    def __init__(self):\n        self.x = 1\n",
      'class A:\n    def __init__(self):\n        self.x = 1\n        """X."""\n',
      "A",
    ],
    [
      "def f():\n    def g():\n        pass\n",
      'def f():\n    def g():\n        """G."""\n        pass\n',
      "f",
    ],
    ['def f():\n    """A."""\n', 'def f():\n    """B\n    y más."""\n', "f"],
    ["class A: pass\n", 'class A:\n    """A."""; pass\n', "A"],
  ])("%j y %j resumen lo mismo", async (before, after, name) => {
    expect(await hashOf(after, name)).toBe(await hashOf(before, name));
  });

  it.each([
    ["def f():\n    return 1\n", "def f():\n    return 2\n", "f"],
    ["def f(a):\n    pass\n", "def f(a=1):\n    pass\n", "f"],
    ["@a\ndef f(): pass\n", "@b\ndef f(): pass\n", "f"],
    ["def f():\n    # uno\n    pass\n", "def f():\n    # dos\n    pass\n", "f"],
    [
      "def f():\n    if a:\n        x()\n        y()\n",
      "def f():\n    if a:\n        x()\n    y()\n",
      "f",
    ],
    ["class A:\n    x = 1\n", "class A:\n    x = 2\n", "A"],
    ["class A:\n    def m(self): return 1\n", "class A:\n    def m(self): return 2\n", "A"],
    ["x = 1\nx = 2\n", "x = 1\nx = 3\n", "x"],
    ["A, B = 1, 2\n", "A, B = 1, 3\n", "B"],
    ['def f():\n    x = "a"\n', 'def f():\n    x = "b"\n', "f"],
    ["def f():\n    a()\n    'suelta'\n", "def f():\n    a()\n    'otra'\n", "f"],
  ])("%j y %j, no", async (before, after, name) => {
    expect(await hashOf(after, name)).not.toBe(await hashOf(before, name));
  });

  it("cambiar el `setter` de una propiedad cambia la suya y la de la clase", async () => {
    const source = (value: string) =>
      `class A:\n    @property\n    def x(self): return 1\n    def m(self): pass\n` +
      `    @x.setter\n    def x(self, v): self._x = ${value}\n`;
    expect(await hashOf(source("v"), "A.x")).not.toBe(await hashOf(source("0"), "A.x"));
    expect(await hashOf(source("v"), "A")).not.toBe(await hashOf(source("0"), "A"));
    expect(await hashOf(source("v"), "A.m")).toBe(await hashOf(source("0"), "A.m"));
  });
});
