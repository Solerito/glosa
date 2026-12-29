// Límites del lote 4b de la 3.9 (zip, Markdown e identidad). El número del fallo es el de su fila.
import * as fc from "fast-check";
import markdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { measureCoverage } from "../src";
import { blocks, inline } from "../src/generators/markdown";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";

const paint = (markdown: string) => markdownIt({ html: true }).render(markdown);

async function pageOf(path: string, lines: string[]) {
  const project = await analyze({ [path]: lines.join("\n") });
  return { project, page: pages(project).get(`modulos/${path}.md`) ?? "" };
}

describe("fallo 169: un `!` delante de `<url>` hace una imagen", () => {
  it("fallo 169: en el zip no queda ninguna imagen", async () => {
    const { page } = await pageOf("a.ts", [
      "/** Ojo!<https://example.test/pixel.png> */",
      "export function f() {}",
    ]);
    expect(page).toContain("example.test/pixel.png");
    expect(paint(page)).not.toContain("<img");
  });

  it("fallo 169: ningún texto del código se pinta como imagen", async () => {
    const piece = fc.constantFrom(
      "a",
      " ",
      "\n",
      "!",
      "\\",
      "[",
      "]",
      "<https://example.test/p>",
      "<mailto:a@example.test>",
      "https://example.test/a_b",
    );
    await fc.assert(
      fc.property(fc.array(piece, { maxLength: 8 }), (pieces) => {
        const text = pieces.join("");
        expect(paint(blocks(text))).not.toContain("<img");
        expect(paint(inline(text.replaceAll("\n", " ")))).not.toContain("<img");
      }),
      { numRuns: 2000, seed: 39 },
    );
  });
});

describe("fallo 130: una parte de un tipo parcial anidado no es una sobrecarga privada", () => {
  // En C#, basta con que una parte diga la visibilidad: la que calla no es privada.
  const source = [
    "namespace App;",
    "public class Outer",
    "{",
    "    public partial class Inner { }",
    "    /// <summary>Texto de la segunda parte.</summary>",
    "    partial class Inner : System.IDisposable { public void Dispose() { } }",
    "}",
  ];

  it("fallo 130: su comentario y su firma no se pierden", async () => {
    const { page } = await pageOf("a.cs", source);
    expect(page).toContain("Texto de la segunda parte.");
    expect(page).toContain("partial class Inner : System.IDisposable");
  });

  it("fallo 130: la cobertura no lo da por pendiente", async () => {
    const { project } = await pageOf("a.cs", source);
    const missing = measureCoverage(project.model).missing.map(
      ({ symbolId }) => project.model.symbols.find(({ id }) => id === symbolId)?.qualifiedName,
    );
    expect(missing).not.toContain("Outer.Inner");
  });
});

describe("fallo 127: `static class Result` junto a `Result<T>`", () => {
  it("fallo 127: el genérico lleva sus genéricos en el título", async () => {
    const { page } = await pageOf("a.cs", [
      "namespace App;",
      "public static class Result { public static int Ok() => 1; }",
      "public class Result<T> { public T Value { get; } }",
    ]);
    const headings = page.match(/^#{3,6} .*$/gm);
    expect(headings).toEqual([
      "### `Result`",
      "#### `Result.Ok`",
      "### `Result<T>`",
      "#### `Result<T>.Value`",
    ]);
  });
});

describe("fallo 137: un error con tipo en el comentario no tapa el que no lo tiene", () => {
  it("fallo 137: con `@throws RangeError si…` sin llaves sigue saliendo el relanzado", async () => {
    const { page } = await pageOf("a.ts", [
      "/** @throws RangeError si x es negativo */",
      "export function f(x: number) {",
      "  try { if (x < 0) throw new RangeError(); } catch (e) { throw e; }",
      "}",
    ]);
    expect(page).toContain("RangeError si x es negativo");
    expect(page).toContain("Un error sin tipo escrito");
  });
});

describe("fallo 164: un ejemplo cuyo código escribe una valla", () => {
  it("fallo 164: el resto del código no pierde sus signos", async () => {
    const { page } = await pageOf("a.ts", [
      "/**",
      " * @example",
      " * const md = `",
      " * ```js",
      " * x",
      " * ```",
      " * `;",
      " * run(md); _go_(c**2);",
      " */",
      "export function g() {}",
    ]);
    const shown = paint(page).replaceAll(/<[^>]*>/g, "");
    expect(shown).toContain("_go_(c**2);");
  });
});
