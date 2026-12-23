// R13: documentar no caduca nada; cambiar el código, sí.
import { readdirSync, readFileSync } from "node:fs";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { FileExtraction } from "../src";
import { extract, find } from "./adapter-helpers";

const hashes = (result: FileExtraction) =>
  Object.fromEntries(result.symbols.map((symbol) => [symbol.id, symbol.hashText]));

const references = ["ts-basic/", "js-basic/"].flatMap((folder) => {
  const url = new URL(`../../../fixtures/projects/${folder}`, import.meta.url);
  return readdirSync(url)
    .filter((name) => name !== "expected.json")
    .map((name) => ({ path: name, source: readFileSync(new URL(name, url), "utf8") }));
});

const COMMENTS = ["/** x */", "/**\n * @param a algo\n * @returns nada\n */", "/** @deprecated */"];

/** Dónde se puede escribir un comentario delante de cada símbolo. */
function placesOf(result: FileExtraction): number[] {
  const places = new Set<number>();
  for (const { span, nameSpan } of result.symbols) {
    // Varios nombres de una sentencia empiezan donde ella: delante del segundo es su nombre.
    places.add(places.has(span.startOffset) ? nameSpan.startOffset : span.startOffset);
  }
  return [...places].sort((a, b) => a - b);
}

/**
 * Delante de un símbolo que empieza línea, el comentario va en líneas propias con la sangría
 * `indent`; a media línea, el comentario y un espacio.
 */
function document(
  source: string,
  places: readonly number[],
  comment: string,
  eol: string,
  indent = "",
) {
  let text = source;
  for (const place of [...places].reverse()) {
    const lineStart = text.lastIndexOf("\n", place - 1) + 1;
    const line = text.slice(lineStart, place);
    const own = line.slice(0, line.length - line.trimStart().length);
    const body = comment.replaceAll("\n", eol);
    const [at, added] =
      own === line
        ? [lineStart, indent + body.replaceAll(eol, eol + indent) + eol]
        : [place, `${body} `];
    text = text.slice(0, at) + added + text.slice(at);
  }
  return text;
}

describe("R13: documentar no cambia ningún `hashText`", () => {
  it("delante de cualquier símbolo de los proyectos de referencia, con LF y CRLF", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...references),
        fc.array(fc.nat(), { minLength: 1, maxLength: 6 }),
        fc.constantFrom(...COMMENTS),
        fc.constantFrom("\n", "\r\n"),
        fc.stringMatching(/^[ \t]{0,8}$/),
        async ({ path, source }, picks, comment, eol, indent) => {
          const text = source.replaceAll("\n", eol);
          const before = await extract(text, path);
          const places = placesOf(before);
          fc.pre(places.length > 0);
          const chosen = [...new Set(picks.map((pick) => places[pick % places.length] ?? 0))];
          chosen.sort((a, b) => a - b);
          const after = await extract(document(text, chosen, comment, eol, indent), path);
          expect(hashes(after)).toEqual(hashes(before));
        },
      ),
      { numRuns: 200 },
    );
  }, 60_000);

  it("delante de todos a la vez, uno por uno", async () => {
    for (const { path, source } of references) {
      for (const eol of ["\n", "\r\n"]) {
        const text = source.replaceAll("\n", eol);
        const before = await extract(text, path);
        for (const place of placesOf(before)) {
          const after = await extract(document(text, [place], "/** y */", eol), path);
          expect({ path, place, hashes: hashes(after) }).toEqual({
            path,
            place,
            hashes: hashes(before),
          });
        }
      }
    }
  }, 60_000);

  it.each([
    "class A { m() {} n() {} }",
    "const { a, b } = x;",
    "export const a = 1, b = 2;",
    "namespace N { export function f() {} }",
    "class A { constructor(private a: string, readonly b: B) {} }",
    "enum E { A, B }",
  ])("%j, también en la misma línea", async (source) => {
    const before = await extract(source);
    for (const place of placesOf(before)) {
      const after = await extract(document(source, [place], "/** y */", "\n"));
      expect(hashes(after)).toEqual(hashes(before));
    }
  });
});

describe("un comentario detrás, en la misma línea, no es de lo de delante", () => {
  it.each([
    [
      "class A { m() {} /** y */\nn() {} }",
      ["class A { m() {} /** y */\nn() {} }", "m() {}", "n() {}"],
    ],
    ["function f() {} /** y */\nfunction g() {}", ["function f() {}", "function g() {}"]],
    ["let a = () => {} /* y */\nlet b = 1", ["let a = () => {}", "let b = 1"]],
  ])("%j", async (source, expected) => {
    const result = await extract(source);
    expect(
      result.symbols.map(({ span }) => source.slice(span.startOffset, span.endOffset)),
    ).toEqual(expected);
  });
});

describe("R13: cambiar el código cambia el suyo", () => {
  const source = `namespace N {
  export class A {
    m() { return 1; }
    n(a: string) {}
  }
  export const k = 1;
}`;

  const changed = async (from: string, to: string) => {
    const before = hashes(await extract(source));
    const after = hashes(await extract(source.replace(from, to)));
    return Object.keys(before)
      .filter((id) => before[id] !== after[id])
      .map((id) => id.replace(/^s:a\.ts#|~0$/g, ""));
  };

  it.each([
    ["return 1", "return 2", ["N", "N.A", "N.A.m"]],
    ["a: string", "a: number", ["N", "N.A", "N.A.n"]],
    ["k = 1", "k = 2", ["N", "N.k"]],
    ["export const k", "export let k", ["N", "N.k"]],
    ["m() {", "m() { // nota\n", ["N", "N.A", "N.A.m"]],
  ])("de %j a %j", async (from, to, expected) => {
    expect(await changed(from, to)).toEqual(expected);
  });

  it("el valor de un patrón cambia el de todos sus nombres", async () => {
    const [first, second] = [
      await extract("const { a, b } = x;"),
      await extract("const { a, b } = y;"),
    ];
    for (const name of ["a", "b"]) {
      expect(find(second, name).hashText).not.toBe(find(first, name).hashText);
    }
    expect(find(first, "a").hashText).not.toBe(find(first, "b").hashText);
  });

  it("el de un declarador no depende de sus vecinos", async () => {
    const first = await extract("const a = 1, b = 2;");
    const second = await extract("const a = 1, b = 3;");
    expect(find(second, "a").hashText).toBe(find(first, "a").hashText);
    expect(find(second, "b").hashText).not.toBe(find(first, "b").hashText);
  });

  it.each(["\n", "\r\n"])("un JSDoc al final de una línea no cambia nada, con %j", async (eol) => {
    const lines = (tail: string) => ["class A {", `  a = 1;${tail}`, "  b = 2;", "}"].join(eol);
    expect(hashes(await extract(lines(" /** nota */")))).toEqual(hashes(await extract(lines(""))));
  });

  it("un `/**` dentro de una cadena sí cuenta", async () => {
    const first = find(await extract('const a = "/** x */";'), "a").hashText;
    expect(find(await extract('const a = "/** y */";'), "a").hashText).not.toBe(first);
  });

  it("de lo que contiene lleva un resumen: el total crece como el archivo", async () => {
    const functions = Array.from({ length: 100 }, (_, i) => `function f${i}() { return ${i}; }`);
    const nested = `${"namespace n{".repeat(30)}${functions.join("\n")}${"}".repeat(30)}`;
    const total = (await extract(nested)).symbols.reduce((sum, s) => sum + s.hashText.length, 0);
    expect(total).toBeLessThan(2 * nested.length);
  });
});
