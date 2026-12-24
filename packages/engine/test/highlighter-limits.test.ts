// Tamaños y formas hostiles. Los topes de tiempo son holgados: solo cazan un coste cuadrático.
import { describe, expect, it } from "vitest";
import { createHighlighter, type HighlightResult } from "../src";
import { highlightHost, highlightRequest } from "./highlight-host";

const highlighter = createHighlighter(highlightHost);

async function measure(grammar: string, source: string, maxTokens = 10_000_000) {
  await highlighter.highlight(highlightRequest(grammar, ""));
  const start = performance.now();
  const request = highlightRequest(grammar, source, { maxTokens, now: () => performance.now() });
  const result: HighlightResult = await highlighter.highlight(request);
  const ms = Math.round(performance.now() - start);
  if (result.status !== "done") throw new Error(`estado inesperado: ${result.status}`);
  const { tokens, isPartial } = result;
  console.log(`${grammar} ${source.length} B: ${ms} ms, ${tokens.length} trozos, ${isPartial}`);
  let previous = 0;
  const overlapped = tokens.filter(({ start, end }) => {
    const wrong = start < previous || end <= start;
    previous = end;
    return wrong;
  });
  expect(overlapped).toEqual([]);
  expect(previous).toBeLessThanOrEqual(source.length);
  return { tokens, isPartial };
}

const LINE =
  "export function total(items: Item[], tax = 0.21): number { return sum(items) * tax; } // iva\n";

describe("tamaño", () => {
  it("10.000 líneas de TypeScript", { timeout: 30_000 }, async () => {
    const { tokens, isPartial } = await measure("typescript", LINE.repeat(10_000));
    expect(isPartial).toBe(false);
    expect(tokens.length).toBeGreaterThan(100_000);
  });

  it("una línea de 1 MB", { timeout: 30_000 }, async () => {
    const source = `const d = [${"1,".repeat(500_000)}];`;
    const { isPartial } = await measure("javascript", source);
    expect(isPartial).toBe(false);
  });

  it("una cadena de 1 MB con 100.000 escapes", { timeout: 30_000 }, async () => {
    const source = `s = "${"\\n        ".repeat(100_000)}"`;
    const { tokens } = await measure("python", source);
    expect(tokens.length).toBeGreaterThan(200_000);
  });

  it.each([
    ["sumas encadenadas", "javascript", `x = ${"a+".repeat(100_000)}a;`],
    ["llamadas anidadas", "javascript", `${"f(".repeat(20_000)}${")".repeat(20_000)};`],
    ["paréntesis anidados", "typescript", `${"(".repeat(50_000)}a${")".repeat(50_000)};`],
    ["plantillas anidadas", "tsx", `${"`${".repeat(20_000)}a${"}`".repeat(20_000)}`],
    ["miembros encadenados", "csharp", `class A { int x = a${".b()".repeat(50_000)}; }`],
    ["decoradores en el mismo sitio", "python", `${"@A\n".repeat(30_000)}def f(): pass\n`],
    ["100.000 capturas seguidas", "typescript", "A;".repeat(100_000)],
  ])("%s", { timeout: 60_000 }, async (_, grammar, source) => {
    const { tokens } = await measure(grammar, source);
    expect(tokens.length).toBeGreaterThan(0);
  });

  it("por debajo de 2.000 niveles se queda sin tonos, y lo demás no", async () => {
    const source = `x = ${"a+".repeat(100_000)}a; // fin`;
    const { tokens } = await measure("javascript", source);
    expect(tokens.at(-1)).toMatchObject({ name: "comment", end: source.length });
    expect(tokens.length).toBeLessThan(5000);
  });

  it("con `maxTokens` corta un archivo grande", { timeout: 30_000 }, async () => {
    const { tokens, isPartial } = await measure("typescript", LINE.repeat(5000), 1000);
    expect(tokens).toHaveLength(1000);
    expect(isPartial).toBe(true);
  });
});
