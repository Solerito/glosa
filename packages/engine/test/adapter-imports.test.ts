// R1 a R3 de la 1.4: qué imports salen de un archivo y con qué nombres.
import { describe, expect, it } from "vitest";
import { extract, importLines, textAt } from "./adapter-helpers";

const lines = async (source: string, path?: string) => importLines(await extract(source, path));

describe("R1: formas de importar", () => {
  it.each([
    ['import "./a";', "static ./a"],
    ['import a from "./a";', "static ./a default>a"],
    ['import { a } from "./a";', "static ./a a>a"],
    ['export { a } from "./a";', "reexport ./a a>a"],
    ['export * from "./a";', "reexport ./a *>*"],
    ['export * as a from "./a";', "reexport ./a *>a"],
    ['import a = require("./a");', "static ./a *>a"],
    ['require("./a");', "static ./a"],
    ['function f() { return import("./a"); }', "dynamic ./a"],
    ['const f = async () => (await import("./a", { with: {} })).b;', "dynamic ./a"],
    ['type A = import("./a").X;', "static ./a type"],
    ['let a: typeof import("./a");', "static ./a type"],
    ['function f(a: import("./a").X) {}', "static ./a type"],
    ["require(`./a`);", "static ./a"],
    ["import(`./a`);", "dynamic ./a"],
    ['if (x) { y(require("./a")); }', "static ./a"],
    ['declare module "m" { import { a } from "./a"; }', "static ./a a>a"],
  ])("%s", async (source, expected) => {
    expect(await lines(source)).toEqual([expected]);
  });

  it.each([
    "require(name);",
    "import(name);",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: es código de ejemplo
    "require(`./${name}`);",
    'require("./a" + b);',
    'require("./a", b);',
    'require.resolve("./a");',
    'import.meta.glob("./a");',
    'const a = "require(\'./a\')"; // import "./b"',
    "export { a }; const a = 1;",
  ])("no es un import: %s", async (source) => {
    expect(await lines(source)).toEqual([]);
  });

  it("van en orden, con repetidos y con su posición", async () => {
    const source = 'import "./b";\nconst a = require("./a");\nimport "./b";';
    const result = await extract(source);
    expect(importLines(result)).toEqual(["static ./b", "static ./a *>a", "static ./b"]);
    expect(result.imports.map(({ span }) => textAt(source, span))).toEqual([
      'import "./b";',
      'require("./a")',
      'import "./b";',
    ]);
  });

  it("también en código con errores", async () => {
    const source = 'import { a } from "./a";\nfunction f() {\nimport b from "./b";\n';
    expect(await lines(source)).toEqual(["static ./a a>a", "static ./b default>b"]);
  });
});

describe("R2: nombres y tipos", () => {
  it.each([
    ['import a, { b as c, default as d } from "x";', "static x default>a b>c default>d"],
    ['import a, * as b from "x";', "static x default>a *>b"],
    ['import { "a-b" as c } from "x";', "static x a-b>c"],
    ['import type { A } from "x";', "static x A>A type"],
    ['import type A from "x";', "static x default>A type"],
    ['import { type A, type B as C } from "x";', "static x A>A B>C type"],
    ['import { type A, b } from "x";', "static x A>A b>b"],
    ['import {} from "x";', "static x"],
    ['export { a as b, default as c } from "x";', "reexport x a>b default>c"],
    ['export { a as default } from "x";', "reexport x a>default"],
    ['export type { A } from "x";', "reexport x A>A type"],
    ['export type * from "x";', "reexport x *>* type"],
    ['export { type A } from "x";', "reexport x A>A type"],
    ['const { b: c, d } = require("x");', "static x b>c d>d"],
    ['const { a = 1, ...b } = require("x");', "static x a>a"],
    ['const { a: { b } } = require("x");', "static x"],
    ['const a = (require("x") as any);', "static x *>a"],
    ['var a = require("x"), { b } = require("y");', "static x *>a\nstatic y b>b"],
    ['const a = require("x").b;', "static x"],
    ['function f() { const { a } = require("x"); }', "static x a>a"],
  ])("%s", async (source, expected) => {
    expect((await lines(source)).join("\n")).toBe(expected);
  });

  it("un nombre local que tapa al del módulo no cuenta como importado", async () => {
    const source = 'function a() {}\nfunction f() { const { a } = require("x"); }';
    expect(await lines(source)).toEqual(["static x"]);
  });
});

describe("R3: importar y exportar después", () => {
  it.each([
    ['import { a as b } from "x"; export { b as c };', "reexport x a>c"],
    ['import a from "x"; export default a;', "reexport x default>default"],
    ['import * as a from "x"; export { a };', "reexport x *>a"],
    ['import type { A } from "x"; export { A };', "reexport x A>A type"],
    ['import { A } from "x"; export type { A };', "reexport x A>A type"],
    ['import { type A } from "x"; export { A };', "reexport x A>A type"],
    ['import a = require("x"); export = a;', "reexport x *>default"],
  ])("%s", async (source, expected) => {
    const result = await extract(source);
    expect(importLines(result).slice(1)).toEqual([expected]);
    expect(result.module.exports[0]?.from).toBe("x");
  });

  it.each([
    ['const { a: b } = require("x"); module.exports = { c: b };', "reexport x a>c"],
    ['const a = require("x"); module.exports = a;', "reexport x *>default"],
    ['module.exports = require("x");', "reexport x *>default"],
    ['exports.a = require("x");', "reexport x *>a"],
    ['module.exports = { a: require("x") };', "reexport x *>a"],
    ['module.exports = { ...require("x") };', "reexport x *>*"],
  ])("CommonJS: %s", async (source, expected) => {
    const result = await extract(source, "a.js");
    expect(importLines(result).filter((line) => line.startsWith("reexport"))).toEqual([expected]);
    expect(importLines(result).filter((line) => line.startsWith("static"))).toHaveLength(1);
  });

  it("exportar algo propio no añade ninguno", async () => {
    expect(await lines("const a = 1; export { a, b };")).toEqual([]);
  });
});
