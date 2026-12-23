// R14 y R15: cada forma de exportar y a qué apunta. Los resultados están escritos a mano.
import { describe, expect, it } from "vitest";
import { extract, names } from "./adapter-helpers";

/** `nombre → símbolo`, `nombre ← módulo` o `nombre ?`. */
async function exportsOf(source: string, path = "a.ts"): Promise<string[]> {
  const result = await extract(source, path);
  return result.module.exports.map(({ name, symbolId, from }) => {
    if (symbolId) return `${name} → ${symbolId.replace(`s:${path}#`, "")}`;
    return from === null ? `${name} ?` : `${name} ← ${from}`;
  });
}

describe("R14: `export` en TypeScript", () => {
  it.each([
    ["export function f() {}", ["f → f~0"]],
    [
      "export class A {}\nexport interface I {}\nexport type T = 1;\nexport enum E {}",
      ["A → A~0", "I → I~0", "T → T~0", "E → E~0"],
    ],
    ["export const a = 1, b = () => 2;", ["a → a~0", "b → b~0"]],
    ["export const { a, b: c } = x;", ["a → a~0", "c → c~0"]],
    ["export declare function f(): void;", ["f → f~0"]],
    ["export namespace N { export const a = 1 }", ["N → N~0"]],
    ["export default function f() {}", ["default → f~0"]],
    ["export default class {}", ["default → default~0"]],
    ["export default () => 1;", ["default → default~0"]],
    ["export default 42;", ["default → default~0"]],
    ["const a = 1;\nexport default a;", ["default → a~0"]],
    ["export default a;\nconst a = 1;", ["default → a~0"]],
    ["function a() {}\nexport default (a as Fn);", ["default → a~0"]],
    [
      "function a() {}\nexport { a as b, a as default, a as 'x y' };",
      ["b → a~0", "default → a~0", "x y → a~0"],
    ],
    ["interface A {}\nexport type { A };", ["A → A~0"]],
    ["const foo = 1;\nexport = foo;", ["default → foo~0"]],
    ['export { a, b as c } from "./x";', ["a ← ./x", "c ← ./x"]],
    ['export * from "./x";\nexport * from "./y";', ["* ← ./x", "* ← ./y"]],
    ['export * as ns from "./x";', ["ns ← ./x"]],
    [
      'import a, { b as c, d } from "./x";\nimport * as e from "y";\nexport { a, c, d, e };',
      ["a ← ./x", "c ← ./x", "d ← ./x", "e ← y"],
    ],
    ['import f = require("z");\nexport { f };', ["f ← z"]],
    ['import { a } from "./x";\nexport default a;', ["default ← ./x"]],
    ["export import g = N.h;", ["g ?"]],
    ["export as namespace Lib;", []],
    ['declare module "x" { export function a(): void }', []],
    ["namespace N { export const a = 1 }", []],
  ])("%j", async (source, expected) => {
    expect(await exportsOf(source)).toEqual(expected);
  });

  it("conservan el orden del archivo", async () => {
    const source = 'export * from "./x";\nexport const a = 1;\nexport { b } from "./y";';
    expect(await exportsOf(source)).toEqual(["* ← ./x", "a → a~0", "b ← ./y"]);
  });
});

describe("R15: lo que no está y las sobrecargas", () => {
  it.each([
    ["export { nada };", ["nada ?"]],
    ["export default nada;", ["default ?"]],
    ["export default a.b;", ["default ?"]],
    ["export default function (a: ) {}", ["default ?"]],
    ["export function f(a: ) {}", ["f ?"]],
  ])("%j", async (source, expected) => {
    expect(await exportsOf(source)).toEqual(expected);
  });

  it("apunta a la primera sobrecarga y todas quedan exportadas", async () => {
    const source = "function f(a: 1): void;\nfunction f(a) {}\nexport { f };";
    const result = await extract(source);
    expect(await exportsOf(source)).toEqual(["f → f~0"]);
    expect(result.symbols.map((symbol) => symbol.exported)).toEqual([true, true]);
  });

  it("no repite la entrada de tres sobrecargas con `export`", async () => {
    const source =
      "export function f(a: 1): void;\nexport function f(a: 2): void;\nexport function f(a) {}";
    expect(await exportsOf(source)).toEqual(["f → f~0"]);
  });

  it("una entrada de un nombre raro no toca el prototipo", async () => {
    const source = "export { constructor, __proto__, toString };";
    expect(await exportsOf(source)).toEqual(["constructor ?", "__proto__ ?", "toString ?"]);
  });
});

describe("R14: CommonJS", () => {
  const js = (source: string) => exportsOf(source, "a.js");

  it.each([
    ["const a = 1;\nmodule.exports = a;", ["default → a~0"]],
    ["const a = 1, c = 2;\nmodule.exports = { a, b: c };", ["a → a~0", "b → c~0"]],
    [
      "module.exports = { d() {}, e: 1, f: () => 2, 'g h': x.y, [k]: 3 };",
      ["d ?", "e ?", "f ?", "g h ?", "[k] ?"],
    ],
    ['module.exports = { ...require("./x"), a: require("./a") };', ["* ← ./x", "a ← ./a"]],
    ['module.exports = require("./x");', ["default ← ./x"]],
    ["module.exports = class Foo {};", ["default → Foo~0"]],
    ["module.exports = function () {};", ["default → default~0"]],
    ["module.exports = 42;", ["default → default~0"]],
    ["exports.a = function () {};", ["a → a~0"]],
    ["module.exports.a = (x) => x;", ["a → a~0"]],
    ["exports.a = function b() {};", ["a → a~0"]],
    ["exports.a = class {};", ["a → a~0"]],
    ["function f() {}\nexports.a = f;", ["a → f~0"]],
    ['exports.a = require("./a");', ["a ← ./a"]],
    ["exports['a b'] = 1;", ["a b ?"]],
    ["exports[key] = 1;", []],
    ["exports.a = exports.b = function () {};", ["a → a~0", "b → a~0"]],
    ["exports = module.exports = x;", ["default ?"]],
    ["if (x) module.exports = a;\nfunction f() { exports.b = 1 }", []],
    ["a.exports = 1; module.other = 2; this.a = 3;", []],
  ])("%j", async (source, expected) => {
    expect(await js(source)).toEqual(expected);
  });

  it("`exports.a = function` crea además el símbolo, exportado", async () => {
    const result = await extract("exports.a = function b(x) { return x };", "a.js");
    expect(result.symbols).toHaveLength(1);
    expect(result.symbols[0]).toMatchObject({
      kind: "function",
      name: "a",
      visibility: "public",
      exported: true,
      signature: "exports.a = function b(x)",
    });
  });

  it("un valor cualquiera no crea símbolo", async () => {
    const result = await extract("exports.a = 1;\nexports.b = express.Router();", "a.js");
    expect(names(result)).toEqual([]);
  });

  it("una cadena de asignaciones sin fin no se sigue", async () => {
    const source = `${"exports.a = ".repeat(100)}function () {};`;
    const result = await extract(source, "a.js");
    expect(result.module.exports).toEqual([]);
  });

  it("en TypeScript no exporta", async () => {
    expect(await exportsOf("exports.a = function () {};")).toEqual([]);
  });
});
