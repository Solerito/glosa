// Intentos de romper el adaptador: propiedades sobre código sano y destrozado, y casos límite.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { FileExtraction, Span } from "../src";
import { extract, find, kinds } from "./adapter-helpers";

const FRAGMENTS = [
  "export function f(a: string, b = 1) {}",
  "function f(): void;",
  "export default class { m() {} }",
  "class __proto__ { constructor(private a: string) {} }",
  "interface constructor { a?: 1; new (): x }",
  "type T = { '%23#~': 1; [k]: 2 };",
  "enum E { A, 'b c' = 2 }",
  "namespace N.M { export const x = 1 }",
  "declare module 'm' { const h: 1 }",
  "declare global { var g: 1 }",
  "const { a, b: [c] } = x, d = () => 2;",
  "/** 🚀 @param a */",
  "// 😀",
  "export { f, a as default };",
  "export * from './x';",
  "import { q } from './q';",
  "@dec(1)",
  "export",
  "const ñandú = '\uFFFD';",
  "const \\u{61}bc = 1;",
  "{",
  "}",
  "(",
  "`${",
  "/*",
  "<<<<<<< HEAD",
  "=",
  "module.exports = { f };",
  "exports.z = function () {};",
  "class B extends A { constructor() { super(); this.m(); } m(f) { f(); a.b.c(); } }",
  "const { r } = require('./r'), s = import('./s');",
  "try { throw new E(); } catch (a) { a.f(); }",
  "f(a => a && f(), new E);",
  "module.exports = { r };",
];

const program = fc
  .record({
    parts: fc.array(fc.constantFrom(...FRAGMENTS), { maxLength: 14 }),
    eol: fc.constantFrom("\n", "\r\n", " "),
    bom: fc.boolean(),
    cut: fc.double({ min: 0, max: 1, noNaN: true }),
    truncate: fc.boolean(),
    path: fc.constantFrom("a.ts", "a.tsx", "a.js"),
  })
  .map(({ parts, eol, bom, cut, truncate, path }) => {
    const text = parts.join(eol);
    const body = truncate ? text.slice(0, Math.floor(text.length * cut)) : text;
    return { path, source: (bom ? "\uFEFF" : "") + body };
  });

/** La línea y la columna que corresponden a un desplazamiento, contadas a mano. */
function position(source: string, offset: number) {
  const before = source.slice(0, offset).split("\n");
  return [before.length, before.at(-1)?.length ?? 0];
}

function checkSpan(source: string, span: Span) {
  expect(span.startOffset).toBeGreaterThanOrEqual(0);
  expect(span.endOffset).toBeGreaterThanOrEqual(span.startOffset);
  expect(span.endOffset).toBeLessThanOrEqual(source.length);
  expect([span.startLine, span.startColumn]).toEqual(position(source, span.startOffset));
  expect([span.endLine, span.endColumn]).toEqual(position(source, span.endOffset));
}

function checkInvariants(source: string, result: FileExtraction) {
  const ids = result.symbols.map((symbol) => symbol.id);
  const known = new Set(ids);
  expect(known.size).toBe(ids.length);
  for (const symbol of result.symbols) {
    checkSpan(source, symbol.span);
    checkSpan(source, symbol.nameSpan);
    if (symbol.parentId !== null) expect(known.has(symbol.parentId)).toBe(true);
    const written = source.slice(symbol.nameSpan.startOffset, symbol.nameSpan.endOffset);
    if (symbol.name !== "default") expect(written).toBe(symbol.name);
    expect(symbol.signature).not.toContain("\n");
    expect(symbol.signature.length).toBeLessThanOrEqual(1000);
    for (const parameter of symbol.callable?.parameters ?? []) {
      expect(source).toContain(parameter.name);
      if (parameter.type) expect(source).toContain(parameter.type.text);
      if (parameter.defaultValue !== null) expect(source).toContain(parameter.defaultValue);
    }
  }
  for (const entry of result.module.exports) {
    if (entry.symbolId !== null) expect(known.has(entry.symbolId)).toBe(true);
  }
  for (const id of result.module.symbolIds) expect(known.has(id)).toBe(true);
  for (const { specifier, span } of result.imports) {
    checkSpan(source, span);
    expect(source).toContain(specifier);
  }
  for (const { from, name, span, receiver } of result.references) {
    checkSpan(source, span);
    expect(from === result.module.id || known.has(from)).toBe(true);
    const written = source.slice(span.startOffset, span.endOffset);
    expect(written).toBe(receiver.kind === "super" && written === "super" ? "super" : name);
  }
}

describe("R2, R12, R19: propiedades sobre código sano y destrozado", () => {
  it("no lanza, ids únicos, posiciones dentro del archivo y mismo resultado dos veces", async () => {
    await fc.assert(
      fc.asyncProperty(program, async ({ path, source }) => {
        const result = await extract(source, path);
        checkInvariants(source, result);
        expect(await extract(source, path)).toEqual(result);
      }),
      { numRuns: 250, seed: 1303 },
    );
  }, 30_000);
});

describe("R13: el JSDoc escrito delante del símbolo, con su sangría", () => {
  const lines = [
    "export class A {",
    "  x = 1;",
    "  @d() m(a: string) {}",
    "  get v() { return 1 }",
    "  constructor(private a: string) {}",
    "}",
    "export interface I {",
    "  a?: string;",
    "}",
    "export enum E {",
    "  A,",
    "  B = 2,",
    "}",
    "namespace N {",
    "  export const a = 1, b = () => 2;",
    "}",
    "export default function () {}",
  ];
  const hashes = async (source: string) =>
    (await extract(source)).symbols.map((symbol) => symbol.hashText);

  it.each(["\n", "\r\n"])("en cualquier línea, con %j", async (eol) => {
    const base = await hashes(lines.join(eol));
    expect(base).toHaveLength(15);
    for (const [at, line] of lines.entries()) {
      if (line.trim() === "}") continue;
      const indent = line.slice(0, line.length - line.trimStart().length);
      const documented = lines.toSpliced(at, 0, `${indent}/** 🚀 z */`).join(eol);
      expect(await hashes(documented), line).toEqual(base);
    }
  });
});

describe("R13: cualquier cambio en un hijo cambia el hashText del contenedor", () => {
  const source = "namespace N { class A { a() {} b() {} } const { p, q } = x; }";
  const containerOf = async (text: string) => find(await extract(text), "N").hashText;

  it.each([
    ["renombrar", "a() {}", "z() {}"],
    ["reordenar", "a() {} b() {}", "b() {} a() {}"],
    ["borrar", " b() {}", ""],
    ["renombrar en un patrón", "p, q", "p, r"],
  ])("%s", async (_name, from, to) => {
    expect(await containerOf(source.replace(from, to))).not.toBe(await containerOf(source));
  });
});

describe("datos que no están en el código", () => {
  it("R4: lo de dentro de una flecha sin cerrar no es del módulo", async () => {
    const result = await extract("const f = (a: string) => {\n  const g = 1;");
    expect(kinds(result)).not.toContain("constant g");
  });

  it("R18: el JSDoc de una función con la cabecera rota no es del módulo", async () => {
    const result = await extract("/** Suma dos números. */\nexport function add(a b) {}");
    expect(result.module.doc).toBeNull();
  });
});

describe("contra la especificación", () => {
  it("R18: `@fileoverview` detrás de un `require` sigue siendo del módulo", async () => {
    const source = 'const fs = require("fs");\n/** @fileoverview Utilidades. */\n\nfs.x();';
    const result = await extract(source, "a.js");
    expect(result.module.doc?.tags).toEqual([{ name: "fileoverview", text: "Utilidades." }]);
  });

  it("R22: con texto no ASCII el resultado tampoco pasa de 50 MB", async () => {
    // Menos de 1 MB de fuente: 300 KB de una ruta en chino repetida por cada nombre exportado.
    const names = Array.from({ length: 50_000 }, (_, i) => `a as b${i}`).join();
    const source = `import a from "${"漢".repeat(100_000)}";export{${names}}`;
    expect(Buffer.byteLength(source)).toBeLessThan(1_048_576);
    const result = await extract(source);
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(50 * 1_048_576);
  }, 20_000);
});
