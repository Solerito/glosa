// R19 y R20: código roto. Nunca lanza y lo que no es de fiar no sale.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extract, find, kinds, names, textAt } from "./adapter-helpers";

const broken = (file: string) =>
  readFileSync(new URL(`../../../fixtures/broken/${file}`, import.meta.url), "utf8");

const fixture = (file: string) => extract(broken(file), file);
const exported = async (file: string) =>
  (await fixture(file)).module.exports.map((entry) => entry.name);

describe("fixtures/broken", () => {
  it("llave sin cerrar: salen las tres", async () => {
    const result = await fixture("unclosed-brace.ts");
    expect(kinds(result)).toEqual([
      "function total",
      "function count",
      "class Registry",
      "method Registry.add",
    ]);
    expect(await exported("unclosed-brace.ts")).toEqual(["total", "count", "Registry"]);
    expect(result.module.symbolIds).toHaveLength(3);
    expect(result.symbols.map((symbol) => symbol.parentId === null)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["syntax-error"]);
  });

  it("cortado a mitad de una clase: lo de antes sigue", async () => {
    const result = await fixture("truncated.ts");
    expect(names(result)).toContain("first");
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["syntax-error"]);
  });

  it("marcas de conflicto: salen las declaraciones de antes y de después", async () => {
    const result = await fixture("conflict.ts");
    expect(names(result)).toEqual(expect.arrayContaining(["before", "after", "After"]));
    expect(result.diagnostics).toHaveLength(1);
  });

  it("vacío: ni símbolos ni diagnósticos", async () => {
    expect(await fixture("empty.ts")).toMatchObject({ symbols: [], diagnostics: [] });
  });

  it("bytes no válidos: lo que se reconozca", async () => {
    const source = broken("bad-encoding.ts");
    expect(source).toContain("\uFFFD");
    const result = await extract(source);
    expect(names(result)).toEqual(expect.arrayContaining(["name", "still"]));
    for (const symbol of result.symbols) {
      expect(textAt(source, symbol.nameSpan)).toBe(symbol.name);
    }
  });

  it("Flow: las funciones con tipos no salen", async () => {
    const result = await fixture("flow.js");
    expect(names(result)).toEqual(["plain"]);
    expect(await exported("flow.js")).toEqual(["typed", "plain"]);
    expect(result.module.exports[0]?.symbolId).toBeNull();
  });
});

describe("R19: el diagnóstico", () => {
  it("uno por archivo, con el número de errores y dónde está el primero", async () => {
    const source = "const a = 1;\nfunction f(a b) {}\nfunction g(c d) {}\n";
    const result = await extract(source);
    expect(result.diagnostics).toEqual([
      {
        severity: "warning",
        code: "syntax-error",
        params: { count: 2 },
        at: {
          path: "a.ts",
          span: {
            startLine: 2,
            startColumn: 13,
            endLine: 2,
            endColumn: 14,
            startOffset: 26,
            endOffset: 27,
          },
        },
      },
    ]);
  });

  it("sintaxis que la gramática no conoce, como `static accessor`", async () => {
    const result = await extract("class A { static accessor x = 1; m() {} }");
    expect(result.diagnostics[0]?.code).toBe("syntax-error");
    expect(names(result)).toEqual(["A", "A.m"]);
  });

  it.each(["{", "}", "(", "`", '"', "/*", "@", "export", "class", "=>", "<<<<<<<", "\u0000"])(
    "no lanza con %j",
    async (source) => {
      await expect(extract(source)).resolves.toBeDefined();
      await expect(
        extract(`${source.repeat(50)}\nexport const a = 1;`, "a.js"),
      ).resolves.toBeDefined();
    },
  );
});

describe("R20: cabeceras rotas", () => {
  it.each([
    "function f(a: ) {}",
    "function f(a b) {}",
    "class C { m(a: string { } }",
    "const f = (a b) => 1;",
    "const a: = 1;",
    "interface I { b( ; }",
    "function f(a): void ] {}",
  ])("%j no saca lo roto", async (source) => {
    const result = await extract(source);
    expect(names(result).filter((name) => /(^|\.)(f|m|a|b)$/.test(name))).toEqual([]);
  });

  it("un error en el cuerpo o en un miembro no quita al contenedor", async () => {
    expect(names(await extract("function f() { return ( }\n"))).toContain("f");
    expect(names(await extract("const config = { a: , b: 1 };"))).toEqual(["config"]);
    expect(names(await extract("class A { m(a b) {} n() {} }"))).toEqual(["A", "A.n"]);
    expect(names(await extract("interface I { m(a b): void; n(): void }"))).toEqual(["I", "I.n"]);
  });

  it.each([
    ["función", "export function broken() {\n  if (x) {\n  }\n"],
    ["función sin `export`", "function broken(a) {\n  if (a) {\n  }\n"],
  ])("un `export` atrapado en una %s sin cerrar es de primer nivel", async (_name, start) => {
    const source = `${start}export function next() {}\n/** d */\nexport class Later { m() {} }\nexport const k = 1;\n`;
    const result = await extract(source);
    expect(names(result)).toEqual(["broken", "next", "Later", "Later.m", "k"]);
    expect(find(result, "next")).toMatchObject({ parentId: null, exported: true });
    expect(find(result, "Later").doc?.summary).toBe("d");
    expect(result.module.exports.map((entry) => entry.name)).toEqual(
      expect.arrayContaining(["next", "Later", "k"]),
    );
  });

  it("varias llaves sin cerrar encadenadas no repiten ningún símbolo", async () => {
    const source = "export function a() {\nexport function b() {\nexport function c() {}\n";
    expect(names(await extract(source))).toEqual(["a", "b", "c"]);
  });

  it("de una clase sin cerrar no salen como miembros las funciones de después", async () => {
    const source = `export class A {
  m() {
    if (x) {
  }
}

export function after1() {}
function notExported() {}
export const after2 = 2;
`;
    expect(names(await extract(source))).toEqual(["A", "A.m"]);
  });

  it("Flow en una clase: no se inventa un campo con el nombre del tipo", async () => {
    const result = await extract("class B { p: string; q = 1; static r: number = 1 }", "a.js");
    expect(names(result)).toEqual(["B", "B.q"]);
  });

  it("Flow en una flecha: una función con tipos no sale como constante", async () => {
    const result = await extract("const c = (a: string): void => {};\nconst d = 1;", "a.js");
    expect(names(result)).toEqual(["d"]);
  });
});
