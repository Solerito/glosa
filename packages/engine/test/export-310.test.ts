// Lo que sale en el README unido y en las páginas del zip.
import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { buildReadme, mergeReadme, renderMerge } from "../src";
import { blocks } from "../src/generators/markdown";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";
import { found, list, modelOf } from "./readme-helpers";

const paint = (markdown: string) => new MarkdownIt({ html: true }).render(markdown);
const textOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

describe("un `<!--` escapado no abre un comentario", () => {
  const sections = buildReadme(
    modelOf({
      name: found("taller", "package.json"),
      install: list(["npm install", "package-lock.json"]),
    }),
    "essential",
  ).sections.filter((section) => section.included);

  const merged = (existing: string) => renderMerge(mergeReadme(existing, sections));

  /** Si lo añadido queda dentro de un `<details>` que nadie cierra. */
  const isHidden = (markdown: string) => {
    const html = paint(markdown).replace(/<!--[\s\S]*?-->/g, "");
    const before = html.slice(0, html.indexOf("npm install"));
    return before.split("<details").length > before.split("</details>").length;
  };

  it.each([
    "# T\n\n## Notas\n\nVer \\<!--<details>\n-->\n",
    "# T\n\nVer \\<!--<details>-->\n",
    "# T\n\n## Notas\n\n\\\\\\<!--<details>\n-->\n",
  ])("lo añadido se ve y lo escrito no cambia: %j", (existing) => {
    const result = merged(existing);
    expect(result).toContain("npm install");
    expect(isHidden(result)).toBe(false);
    for (const line of existing.split("\n")) expect(result).toContain(line);
  });

  it.each([
    ["un comentario de verdad", "# T\n\n## Notas\n\nVer <!--<details>\n-->\n"],
    ["uno tras una barra escrita", "# T\n\n## Notas\n\nVer \\\\<!--<details>\n-->\n"],
  ])("el `<details>` de %s sigue sin contar", (_, existing) => {
    const without = merged(existing.replace("<details>", ""));
    expect(merged(existing).replace("<details>", "")).toBe(without);
  });

  it("un `<details>` tras una barra escrita abre: lo añadido no queda dentro", () => {
    const result = merged("# T\n\n## Notas\n\nVer \\\\<details>\n");
    expect(isHidden(result)).toBe(false);
  });
});

async function pageOf(lines: string[]) {
  const project = await analyze({ "a.ts": lines.join("\n") });
  return pages(project).get("modulos/a.ts.md") ?? "";
}

const example = async (code: string[]) => {
  const page = await pageOf([
    "/**",
    " * @example",
    ...code.map((line) => ` * ${line}`),
    " */",
    "export function f() {}",
  ]);
  return paint(page.slice(page.indexOf("**Ejemplo:**")));
};

/** El ejemplo entero, como un solo bloque de código. */
const asCode = (code: string[]) => `<pre><code class="language-typescript">${code.join("\n")}\n`;

describe("un ejemplo cuyo código escribe una valla dentro de un texto", () => {
  it.each([
    [["const md = `", "~~~", "x", "~~~", "`;"]],
    [['const md = """', "~~~", "x", "~~~", '""";']],
    [["md = '''", "```", "x", "```", "'''"]],
    [['var md = @"', "~~~", "x", "~~~", '";']],
  ])("sale entero como código: %j", async (code) => {
    const html = await example(code);
    expect(textOf(html)).toContain(code.join("\n"));
    expect(html).toContain("<pre><code");
    expect(html).not.toContain("<p>x</p>");
  });

  it("y con la valla de acentos graves, también", async () => {
    const code = ["const md = `", "```", "x", "```", "`;"];
    expect(await example(code)).toContain(asCode(code));
  });

  it.each([
    ["prosa con un código en línea", ["Usa `f`:", "```ts", "f();", "```"]],
    ["prosa con un apóstrofo", ["It's used like this:", "```ts", "f();", "```"]],
    ["prosa con dos comillas triples", ['Con """ y """:', "```ts", "f();", "```"]],
  ])("con %s, la valla sigue siendo una valla", async (_, code) => {
    const html = await example(code);
    expect(html).toContain('<pre><code class="language-ts">f();\n</code></pre>');
    expect(html).not.toContain("```");
  });
});

describe("la barra escrita fuera de las vallas de un ejemplo", () => {
  it.each(['"\\_"', "a \\* b", "\\*no\\*", "x\\_y"])("%s se conserva", async (written) => {
    const html = await example([`Escribe ${written} así:`, "```ts", "f();", "```"]);
    expect(textOf(html)).toContain(`Escribe ${written} así:`);
    expect(html).not.toContain("<em>");
  });

  it("en una descripción, `\\*` sigue siendo el signo", async () => {
    const page = await pageOf(["/** Vale \\*todo\\*. */", "export function f() {}"]);
    expect(textOf(paint(page))).toContain("Vale *todo*.");
  });
});

describe("una dirección suelta que acaba en una entidad", () => {
  const shown = (text: string) => textOf(paint(blocks(text))).trim();

  it.each([
    "Ver www.example.com&nbsp;",
    "Ver www.example.com&nbsp;.",
    "Ver https://example.com/a&copy; hoy",
    "Ver www.example.com&#160;&nbsp;",
    "Ver (www.example.com&nbsp;) aquí",
  ])("%s se ve como está escrito", (text) => {
    expect(shown(text)).toBe(text);
  });

  it("la dirección sigue suelta y la entidad se escribe como texto", () => {
    expect(blocks("Ver www.example.com&nbsp;")).toBe("Ver www.example.com&amp;nbsp;");
  });

  it.each([
    "https://example.com/?a=1&b=2",
    "https://example.com/?a=1&nbsp",
    "https://example.com/a;b",
  ])("%s no cambia", (url) => {
    expect(blocks(url)).toBe(url);
  });

  it("miles de entidades seguidas no tardan", () => {
    const started = performance.now();
    blocks(`www.a.com${"&a1;".repeat(100_000)}`);
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});

describe("un `2) #` detrás de una lista numerada sangrada", () => {
  it.each([
    "Note:\n  1. uno\n2) # texto",
    "Note:\n    1. uno\n2) # texto",
    ".. note::\n\n  1. uno\n2) # texto",
    "Note:\n  - uno\n2) # texto",
    "Note:\n  1. uno\n2) - # texto",
  ])("no es un título: %j", (text) => {
    const html = paint(blocks(text));
    expect(html).not.toContain("<h1>");
    expect(textOf(html)).toContain("# texto");
  });

  it.each([
    ["sigue la misma lista", "Note:\n  1. uno\n2. dos", "<li>dos</li>"],
    ["dentro de un párrafo", "Texto\n2) algo", "<p>Texto\n2) algo</p>"],
    ["una almohadilla en medio", "Note:\n  texto\n2) la # 3", "2) la # 3"],
  ])("lo que no abre un título no cambia: %s", (_, text, html) => {
    expect(paint(blocks(text))).toContain(html);
    expect(blocks(text)).not.toContain("\\");
  });
});
