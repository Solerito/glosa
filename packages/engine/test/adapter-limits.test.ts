// R21 y R22: en el límite, uno más, y archivos de 1 MB que no pueden costar el cuadrado.
import { describe, expect, it } from "vitest";
import type { FileExtraction } from "../src";
import { extract } from "./adapter-helpers";
import { HOSTILE, MB, nested } from "./adapter-hostile";

const limits = (result: FileExtraction) =>
  result.diagnostics
    .filter((diagnostic) => diagnostic.code === "limit-reached")
    .map((diagnostic) => diagnostic.params.limit);

const constants = (count: number) =>
  Array.from({ length: count }, (_, i) => `const a${i}=1;`).join("\n");

describe("R21: topes", () => {
  it("10.000 símbolos caben", async () => {
    const result = await extract(constants(10_000));
    expect(result.symbols).toHaveLength(10_000);
    expect(result.diagnostics).toEqual([]);
  });

  it("el 10.001 no, y se avisa una vez", async () => {
    const result = await extract(`${constants(10_001)}\nclass A { m() {} }\nexport { a10000 };`);
    expect(result.symbols).toHaveLength(10_000);
    expect(result.symbols.at(-1)?.name).toBe("a9999");
    expect(result.diagnostics).toEqual([
      {
        severity: "warning",
        code: "limit-reached",
        params: { limit: "symbols" },
        at: { path: "a.ts", span: null },
      },
    ]);
    // Se exporta lo que no ha salido: está, pero no se puede señalar.
    expect(result.module.exports).toEqual([{ name: "a10000", symbolId: null, from: null }]);
  });

  it("32 niveles caben y el 33 no", async () => {
    const fits = await extract(nested(32));
    expect(fits.symbols).toHaveLength(32);
    expect(limits(fits)).toEqual([]);

    const over = await extract(nested(33));
    expect(over.symbols).toHaveLength(32);
    expect(limits(over)).toEqual(["depth"]);
  });

  it("los miembros cuentan como un nivel", async () => {
    const result = await extract(nested(31, "class A { m() {} }"));
    expect(result.symbols.at(-1)?.name).toBe("A");
    expect(limits(result)).toEqual(["depth"]);
  });
});

describe("R28 de la 1.4: referencias e imports", () => {
  const calls = (count: number) => Array.from({ length: count }, (_, i) => `f${i}();`).join("\n");

  it("10.000 entre todos caben y uno más no, y se avisa una vez", async () => {
    const fits = await extract(`import "./a";\n${calls(9_999)}`);
    expect([fits.imports.length, fits.references.length]).toEqual([1, 9_999]);
    expect(fits.diagnostics).toEqual([]);

    const over = await extract(`${calls(10_001)}\nimport "./a";`);
    // Los imports primero: sin ellos no se enlaza lo demás.
    expect([over.imports.length, over.references.length]).toEqual([1, 9_999]);
    expect(over.diagnostics).toEqual([
      {
        severity: "warning",
        code: "limit-reached",
        params: { limit: "references" },
        at: { path: "a.ts", span: null },
      },
    ]);
  });

  it("lo repetido y lo local no gastan", async () => {
    const source = `function f(a: X) { ${"b(); a();".repeat(10_001)} }`;
    const result = await extract(source);
    expect(result.references).toHaveLength(1);
    expect(result.diagnostics).toEqual([]);
  });

  it("los símbolos tienen prioridad, y nada apunta a uno que no ha salido", async () => {
    // Los nombres de `const` llenan los 50 MB, como en la prueba de R22.
    const bindings = Array.from({ length: 9_000 }, (_, i) => `漢${i}`).join();
    const tail = `import './a';class Z{m(){g();this.h()}}h();${"i".repeat(20_000)}();`;
    const source = `export function f(${"a,".repeat(450_000)}){};export const {${bindings}}=x;${tail}`;
    const result = await extract(source, "a.js");
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(50 * MB);
    expect(limits(result)).toEqual(["symbols", "references"]);
    const ids = new Set([result.module.id, ...result.symbols.map((symbol) => symbol.id)]);
    for (const { from } of result.references) expect(ids.has(from)).toBe(true);
  }, 30_000);
});

describe("R22: el tamaño del resultado", () => {
  it("lo que no cabe se omite y se avisa, y las exportaciones que caben salen", async () => {
    // Cada `b` lleva una firma de 3 KB en UTF-8, y `f`, 33 MB de parámetros.
    const bindings = Array.from({ length: 9_000 }, (_, i) => `漢${i}`).join();
    const source = `export function f(${"a,".repeat(450_000)}){};export const {${bindings}}=x`;
    expect(source.length).toBeLessThanOrEqual(MB);
    const result = await extract(source, "a.js");
    expect(limits(result)).toEqual(["symbols"]);
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(50 * MB);
    expect(result.symbols[0]?.callable?.parameters).toHaveLength(450_000);
    expect(result.symbols.length).toBeGreaterThan(1);
    expect(result.symbols.length).toBeLessThan(9_001);

    const ids = new Set(result.symbols.map((symbol) => symbol.id));
    const { exports, symbolIds } = result.module;
    // Están todas; las de un símbolo omitido no lo señalan.
    expect(exports).toHaveLength(9_001);
    const pointing = exports.filter((entry) => entry.symbolId !== null);
    expect(pointing).toHaveLength(ids.size);
    for (const { symbolId } of pointing) expect(ids.has(symbolId as string)).toBe(true);
    expect(symbolIds).toEqual(result.symbols.map((symbol) => symbol.id));
  }, 30_000);
});

describe("R22: 1 MB hostil", () => {
  it.each(HOSTILE)(
    "%s: termina y no pasa de 50 MB",
    async (_name, path, source) => {
      expect(source.length).toBeLessThanOrEqual(MB);
      const result = await extract(source, path);
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(50 * MB);
    },
    20_000,
  );
});
