// C# (3.3): poner o cambiar un comentario XML no caduca nada (R16); cambiar el código, sí.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { FileExtraction } from "../src";
import { extract, find } from "./adapter-helpers";
import { readFolder } from "./fixture-files";

const cs = (source: string) => extract(source, "a.cs");

const hashes = (result: FileExtraction) =>
  Object.fromEntries(result.symbols.map((symbol) => [symbol.id, symbol.hashText]));

const EXTRA = `namespace N;
public class A(int x, int y) { public int a, b = 1; void F() { } // nota
  [X] [Y] public int P { get; set; } }
public record R(int One, int Two);
enum E { One, Two, Three }
public class B {
#if X
  public void C() { }
#else
  public void D() { }
#endif
  class In { int z; }
}
`;

const sources = [...Object.values(readFolder("projects/cs-basic")), EXTRA].filter((source) =>
  source.includes("class"),
);

/** Dónde empieza cada símbolo que tiene su línea para él solo, con su sangría. */
function places(source: string, result: FileExtraction) {
  const found: { at: number; indent: string }[] = [];
  for (const { span } of result.symbols) {
    const start = source.lastIndexOf("\n", span.startOffset - 1) + 1;
    const indent = source.slice(start, span.startOffset);
    if (indent.trim() === "") found.push({ at: start, indent });
  }
  return found;
}

const DOCS = [
  ["/// <summary>x</summary>"],
  ["/// <summary>", "/// Dos líneas.", "/// </summary>", '/// <param name="a">a</param>'],
  ["/** Bloque. */"],
  ["/**", " * Bloque en varias.", " */"],
  ["///"],
];

describe("R16: `hashText`", () => {
  it("poner un comentario delante de cualquier símbolo no cambia ninguno", async () => {
    const source = fc.constantFrom(...sources);
    await fc.assert(
      fc.asyncProperty(
        source,
        fc.nat(),
        fc.constantFrom(...DOCS),
        fc.constantFrom("\n", "\r\n"),
        async (file, which, doc, eol) => {
          const text = file.replaceAll("\r\n", "\n").replaceAll("\n", eol);
          const before = await cs(text);
          const found = places(text, before);
          const place = found[which % found.length];
          if (!place) return;
          const comment = doc.map((line) => `${place.indent}${line}${eol}`).join("");
          const after = await cs(text.slice(0, place.at) + comment + text.slice(place.at));
          expect(hashes(after)).toEqual(hashes(before));
        },
      ),
      { numRuns: 200 },
    );
  }, 60_000);

  it("cambiar el texto de un comentario no cambia ninguno", async () => {
    const one = await cs("/// uno\nclass C {\n  /** a */\n  int x;\n}\n");
    const two = await cs("/// otra cosa\n/// más\nclass C {\n  /** b\n   * c */\n  int x;\n}\n");
    expect(hashes(two)).toEqual(hashes(one));
  });

  it("cambiar el código, el atributo o un `//` sí cambia el suyo", async () => {
    const base = "class C { int F() { return 1; } int G; }";
    for (const changed of [
      "class C { int F() { return 2; } int G; }",
      "class C { [A] int F() { return 1; } int G; }",
      "class C { int F() { return 1; /* x */ } int G; }",
    ]) {
      const [before, after] = [await cs(base), await cs(changed)];
      expect(find(after, "C.F").hashText).not.toBe(find(before, "C.F").hashText);
      expect(find(after, "C.G").hashText).toBe(find(before, "C.G").hashText);
      expect(find(after, "C").hashText).not.toBe(find(before, "C").hashText);
    }
  });

  it("cada nombre de una declaración lleva el suyo", async () => {
    const result = await cs("class C { int a, b; }");
    expect(find(result, "C.a").hashText).not.toBe(find(result, "C.b").hashText);
  });
});
