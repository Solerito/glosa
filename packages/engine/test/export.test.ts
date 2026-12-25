// `exportProject`: R16 a R22 de la 1.6.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { exportProject, languageAdapters, openInput } from "../src";
import { pagePaths } from "../src/generators/export/names";
import { blocks } from "../src/generators/markdown";
import { analyze, fixtureFiles, fixtureProjects } from "./analyze-helpers";
import { brokenLinks, linksOf, OPTIONS, outsideFences, pages, withoutCode } from "./export-helpers";

const prose = (markdown: string) => outsideFences(blocks(markdown)).map(withoutCode).join("\n");

describe("exportProject", () => {
  it("R16: los archivos que lleva, según las opciones", async () => {
    const project = await analyze(fixtureFiles("ts-api"));
    const all = [...pages(project, { readme: "# Mío\n" }).keys()];
    expect(all).toContain("indice.md");
    expect(all).toContain("README.md");
    expect(all).toContain("endpoints.md");
    expect(all).toContain("cobertura.md");
    expect(all).toContain("modulos/express/app.ts.md");
    const bare = pages(project, { include: { reference: false, diagrams: false } });
    expect([...bare.keys()]).toEqual(["indice.md", "cobertura.md"]);
    expect(exportProject(project, { ...OPTIONS, format: "obsidian" })).toEqual({
      ok: false,
      reason: "unsupported-format",
    });
  });

  it("R17 y R18: la página de ts-basic es la revisada a mano", async () => {
    const project = await analyze(
      fixtureFiles("ts-basic"),
      {},
      {
        kind: "github",
        owner: "ada",
        repo: "shop",
        ref: "main",
      },
    );
    const page = pages(project).get("modulos/cart.ts.md");
    await expect(page).toMatchFileSnapshot("expected/ts-basic-cart.md");
  });

  it("R17: parámetros, devuelve, errores, ejemplos, sin privados y sin documentar", async () => {
    const source = [
      "/**",
      " * Divide.",
      " * @param a - Dividendo | de la tabla.",
      " * @returns El cociente.",
      " * @throws {RangeError} Si `b` es cero.",
      " * @example",
      " * divide(1, 2);",
      " */",
      "export function divide(a: number, b = 1): number {",
      '  if (b === 0) throw new RangeError("b");',
      "  return a / b;",
      "}",
      "export class C {",
      "  private secretMember() {}",
      "}",
    ].join("\n");
    const page = pages(await analyze({ "a.ts": source })).get("modulos/a.ts.md") ?? "";
    expect(page).toContain("| `a` | `number` | Dividendo \\| de la tabla. |");
    expect(page).toContain("| `b = 1` |");
    expect(page).toContain("**Devuelve:** `number` — El cociente.");
    expect(page).toContain("- `RangeError`: Si `b` es cero.");
    expect(page).toContain("divide(1, 2);");
    expect(page).toContain("Sin documentar");
    expect(page).not.toContain("secretMember");
    expect(page).toContain("`a.ts`, línea 9");
  });

  it("R17: un parámetro de resto se dice con palabras, sin la sintaxis de un lenguaje", async () => {
    const project = await analyze({
      "a.py": "def f(*products, **options):\n    pass\n",
      "b.ts": "export function g(...args: string[]) {}",
    });
    const files = pages(project);
    expect(files.get("modulos/a.py.md")).toContain("| `products` (resto) |");
    expect(files.get("modulos/a.py.md")).toContain("| `options` (resto) |");
    expect(files.get("modulos/b.ts.md")).toContain("| `args` (resto) | `string[]` |");
  });

  it("R16: un módulo vacío dice que no tiene símbolos", async () => {
    const page = pages(await analyze({ "a.ts": "" })).get("modulos/a.ts.md");
    expect(page).toContain("Sin símbolos");
  });

  it("R19: ningún enlace interno roto en los fixtures", async () => {
    for (const name of fixtureProjects().filter((n) => /^(ts|js|py)/.test(n))) {
      const files = pages(await analyze(fixtureFiles(name)));
      expect(brokenLinks(files)).toEqual([]);
      expect([...files.values()].flatMap(linksOf).length).toBeGreaterThan(0);
    }
  });

  it("R19: nombres raros y repetidos enlazan bien", async () => {
    const source = [
      "export class K {",
      "  __proto__() {}",
      "  constructor() {}",
      '  "a|b`c*d<e"() {}',
      "  go() { this.__proto__(); this['a|b`c*d<e'](); }",
      "}",
      "export function Símbolos() { new K().go(); }",
      "export function símbolos() { Símbolos(); }",
    ].join("\n");
    const files = pages(await analyze({ "a b (1)#%.ts": source }));
    expect(brokenLinks(files)).toEqual([]);
    expect([...files.values()].join("")).toContain("### ``K.a|b`c*d<e``".replace("###", "####"));
  });

  it("R20: nombres válidos en cualquier sistema y distintos", () => {
    const long = `${"carpeta/".repeat(40)}${"x".repeat(80)}.ts`;
    const paths = [
      "CON.ts",
      "aux/com1.ts",
      "a<b>:c.ts",
      "dir./file .ts",
      "src/Cart.ts",
      "src/cart.ts",
      "Src/other.ts",
      long,
      `${long}x`,
      `${"ñ".repeat(170)}.ts`,
      "a.ts",
      "a.ts.md/b.ts",
    ].sort();
    const out = [...pagePaths(paths).values()];
    expect(new Set(out.map((name) => name.toLowerCase())).size).toBe(paths.length);
    for (const name of out) {
      expect(name.length).toBeLessThanOrEqual(180);
      expect(name).toMatch(/^modulos\/.+\.md$/);
      for (const part of name.split("/")) {
        expect(part).not.toMatch(/[<>:"\\|?*]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i);
        expect(Buffer.byteLength(part)).toBeLessThanOrEqual(255);
      }
    }
    const byPath = pagePaths(paths);
    expect(byPath.get("src/Cart.ts")).toMatch(/\/Cart\.ts\.md$/);
    expect(byPath.get("src/cart.ts")).toMatch(/\/cart\.ts~2\.md$/);
  });

  it.each([
    ["</details><script>alert(1)</script>", /<\w|<\//],
    ["![x](http://evil/p.png)", /(?<!\\)!\[x\]\(/],
    ["[x](javascript:alert(1))", /(?<!\\)\]\(javascript/],
    ["# Título\n\n## Otro", /^\s*#/m],
    ["- # en lista\n- - ## doble", /^[-\s]*#/m],
    ["Título\n===\n\nOtro\n---", /^\s*(===|---)/m],
    ["| a | b |\n|---|---|\n| 1 | 2 |", /(?<!\\)\|/],
    ["```js\nsin cerrar", /VALLA|(?<!\\)`/],
    ["~~~\nsin cerrar", /^~~~/m],
    ["[x]: http://a\n[^1]: nota", /^\[/m],
    ["$$\nabierto", /(?<!\\)\$/],
    ["www <!-- abierto", /<!--/],
    ["xmpp:a@b.c ftp://x", /xmpp:|ftp:/],
  ])("R21: %j queda como texto", (comment, forbidden) => {
    expect(prose(comment)).not.toMatch(forbidden);
  });

  it("R21: el Markdown sencillo se sigue leyendo", () => {
    const comment = [
      "Con **negrita**, `a < b` y [enlace](https://example.com/a).",
      "",
      "- uno",
      "  - dos",
      "",
      "1. tres",
      "",
      "```ts",
      "const x = `y`;",
      "```",
    ].join("\n");
    const out = blocks(comment);
    expect(out).toContain("Con **negrita**, `a < b` y [enlace](https://example.com/a).");
    expect(out).toContain("- uno\n  - dos");
    expect(out).toContain("1. tres");
    expect(out).toContain("```ts\nconst x = `y`;\n```");
  });

  it("R21: con cualquier texto no salen HTML, títulos ni vallas abiertas", async () => {
    const atom = fc.constantFrom(
      ..."` ~ < > [ ] ( ) ! # | - = * _ \\ $ & : a".split(" "),
      " ",
      "\n",
      "```",
      "    ",
      "javascript:",
      "http://",
    );
    await fc.assert(
      fc.asyncProperty(fc.array(atom, { maxLength: 40 }), async (atoms) => {
        const text = prose(atoms.join(""));
        expect(text).not.toContain("<");
        expect(text).not.toContain("VALLA");
        expect(text).not.toMatch(/^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*#/m);
        expect(text).not.toMatch(/(?<!\\)\]\((?!https?:|mailto:)/);
      }),
      { numRuns: 500 },
    );
  });

  it("R21: tras una barra escapada empieza código, y lo de dentro no es HTML", () => {
    expect(blocks("\\`<`")).toBe("\\\\`<`");
    expect(prose("\\`<`")).toBe("\\\\C");
  });

  it("R21: un error sin tipo no abre un título dentro de su lista", async () => {
    const source = "/** @throws # no es un título */\nexport function f() {}\n";
    const page = pages(await analyze({ "a.ts": source })).get("modulos/a.ts.md") ?? "";
    expect(page).toContain("- \\# no es un título");
  });

  it("R21: muchas vallas sin cerrar no cuelgan", () => {
    const comment = Array.from({ length: 1500 }, (_, i) => `${"~".repeat(1503 - i)}x`).join("\n");
    const start = performance.now();
    blocks(`${comment}\n${"~".repeat(200_000)}\u2028x`);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("R22: mismos bytes y se abre con openInput", async () => {
    const project = await analyze(fixtureFiles("ts-workspace"));
    const first = exportProject(project, OPTIONS);
    const second = exportProject(structuredClone(project), OPTIONS);
    if (!first.ok || !second.ok) throw new Error("sin exportar");
    expect(first.fileName).toBe("demo-docs.zip");
    expect(first.mimeType).toBe("application/zip");
    expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes))).toBe(true);
    const opened = await openInput(
      {
        kind: "zip",
        origin: { kind: "zip", fileName: first.fileName },
        data: new Blob([first.bytes as Uint8Array<ArrayBuffer>]),
      },
      languageAdapters,
    );
    if (!opened.ok) throw new Error(opened.code);
    expect(opened.project.inventory.diagnostics).toEqual([]);
    expect(opened.project.inventory.files.map(({ path }) => path)).toContain("indice.md");
  });
});
