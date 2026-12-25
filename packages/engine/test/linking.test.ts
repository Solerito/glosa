// R17 a R26 de la 1.4, sobre código real ya extraído.
import { describe, expect, it } from "vitest";
import {
  type ExtractedEndpoint,
  type FileExtraction,
  type LinkInput,
  linkProject,
  symbolId,
} from "../src";
import { find, textAt } from "./adapter-helpers";
import { link, prepare, relationLine, relations } from "./linking-helpers";

const exportsOf = (result: { modules: FileExtraction["module"][] }, path: string) =>
  Object.fromEntries(
    result.modules
      .find((module) => module.path === path)
      ?.exports.map(({ name, symbolId }) => [
        name,
        symbolId?.slice(2).replace(/~0$/, "") ?? null,
      ]) ?? [],
  );

describe("R17: imports", () => {
  it("una relación por módulo y destino, en la posición del primero", async () => {
    const source =
      'import "react";\nimport { a } from "./b";\nimport("./b.js");\nimport c from "react";';
    const result = await link({ "a.ts": source, "b.ts": "export const a = 1;" });
    expect(result.relations.map(relationLine)).toEqual([
      "a.ts imports <react react>",
      "a.ts imports b.ts",
    ]);
    const at = result.relations[1]?.at;
    expect(at?.path).toBe("a.ts");
    expect(textAt(source, at?.span ?? { startOffset: 0, endOffset: 0 })).toBe(
      'import { a } from "./b";',
    );
    expect(result.diagnostics).toEqual([]);
  });

  it("lo no resuelto, un aviso por archivo y texto", async () => {
    const result = await link({ "b.ts": 'import "./x";', "a.ts": 'import "./x";\nimport "./x";' });
    expect(result.relations).toEqual([]);
    expect(result.diagnostics).toEqual(
      ["a.ts", "b.ts"].map((path) => ({
        severity: "warning",
        code: "unresolved-import",
        params: { specifier: "./x" },
        at: { path, span: expect.objectContaining({ startOffset: 0, endOffset: 13 }) },
      })),
    );
  });

  it("el texto se corta a 200 caracteres, sin partir un emoji", async () => {
    const result = await link({ "a.ts": `import "./${"x".repeat(197)}😀";` });
    expect(result.diagnostics[0]?.params.specifier).toBe(`./${"x".repeat(197)}`);
  });

  it("R16: lo que está y no se analiza no da ni relación ni aviso", async () => {
    const files = {
      "a.ts": 'import "./a.css"; import x from "./d.json";',
      "a.css": "",
      "d.json": "{}",
    };
    expect(await link(files)).toMatchObject({ relations: [], diagnostics: [] });
  });

  it("R14: lo compilado que no se analiza no tapa la fuente", async () => {
    const files = {
      "p/package.json": '{"name":"u","main":"./dist/index.js"}',
      "p/dist/index.js": "",
      "a.ts": 'import { f } from "u"; f();',
    };
    const linked = async (extra: Record<string, string>) => {
      const input = await prepare({ ...files, ...extra });
      const isKept = ({ module }: FileExtraction) => !module.path.includes("/dist/");
      const result = linkProject({ ...input, extractions: input.extractions.filter(isKept) });
      return [result.relations.map(relationLine), result.diagnostics];
    };
    const expected = (path: string) => [[`a.ts imports ${path}`, `a.ts calls ${path}#f`], []];
    const source = "export function f() {}";
    expect(await linked({ "p/index.ts": source })).toEqual(expected("p/index.ts"));
    expect(await linked({ "p/src/index.ts": source })).toEqual(expected("p/src/index.ts"));
    // Si solo está lo compilado, ni relación ni aviso.
    expect(await linked({})).toEqual([[], []]);
  });

  it("un archivo que falló está en el inventario pero no entre los módulos", async () => {
    const input = await prepare({
      "a.ts": 'import { f } from "./b"; f();',
      "b.ts": "export function f() {}",
    });
    const result = linkProject({ ...input, extractions: input.extractions.slice(0, 1) });
    expect([result.relations, result.diagnostics]).toEqual([[], []]);
  });

  it("proyecto vacío, archivo sin imports, uno que se importa y dos en círculo", async () => {
    expect(await link({})).toEqual({ modules: [], relations: [], endpoints: [], diagnostics: [] });
    expect((await link({ "a.ts": "const a = 1;" })).relations).toEqual([]);
    const result = await link({
      "a.ts": 'import "./a"; import "./b";',
      "b.ts": 'import "./a";',
    });
    expect(result.relations.map(relationLine)).toEqual([
      "a.ts imports a.ts",
      "a.ts imports b.ts",
      "b.ts imports a.ts",
    ]);
  });

  it("R24: dos paquetes con el mismo nombre", async () => {
    const result = await link({
      "a/package.json": '{"name":"x"}',
      "b/package.json": '{"name":"x"}',
      "a/index.ts": "export const f = () => 1;",
      "b/index.ts": "export const f = () => 1;",
      "c.ts": 'import { f } from "x"; f();',
    });
    expect(result.relations.map(relationLine)).toEqual([
      "c.ts imports a/index.ts|b/index.ts ambiguous",
      "c.ts calls a/index.ts#f|b/index.ts#f ambiguous",
    ]);
  });
});

describe("R18: exportaciones", () => {
  it("sigue la cadena, con nombres cambiados y `export *`", async () => {
    const result = await link({
      "a.ts":
        'export { x as y, default as z } from "./b"; export * from "./b"; export * as n from "./b"; export { r } from "react"; export { falta } from "./b";',
      "b.ts": 'export { w as x } from "./c"; export * from "./c"; export default class D {}',
      "c.ts": "export const w = 1; export { v as k }; const v = 2;",
      "d.ts":
        'import { k } from "./a"; import * as all from "./a"; export { k as q, all }; export { x } from "./b";',
    });
    expect(exportsOf(result, "a.ts")).toEqual({
      y: "c.ts#w",
      z: "b.ts#D",
      "*": null,
      n: null,
      r: null,
      falta: null,
    });
    expect(exportsOf(result, "d.ts")).toEqual({ q: "c.ts#v", all: null, x: "c.ts#w" });
  });

  it("dos `export *` en círculo terminan", async () => {
    const files = {
      "a.ts": 'export * from "./b";',
      "b.ts": 'export * from "./a";',
      "c.ts": 'import { x } from "./a"; x(); export { x };',
    };
    expect(await relations(files)).toEqual([]);
    expect(exportsOf(await link(files), "c.ts")).toEqual({ x: null });
  });

  it("lo escrito manda sobre `export *`, que no lleva el `default`", async () => {
    const result = await link({
      "a.ts": 'export * from "./b"; export { f } from "./c";',
      "b.ts": "export function f() {} export default function g() {}",
      "c.ts": "export function f() {}",
      "d.ts": 'export { f, default as g } from "./a";',
    });
    expect(exportsOf(result, "d.ts")).toEqual({ f: "c.ts#f", g: null });
  });

  it("si hay dos posibles, no elige", async () => {
    const result = await link({
      "a.ts": 'export * from "./b"; export * from "./c";',
      "b.ts": "export function f() {}",
      "c.ts": "export function f() {}",
      "d.ts": 'export { f } from "./a";',
    });
    expect(exportsOf(result, "d.ts")).toEqual({ f: null });
  });
});

describe("R19: nombres sueltos", () => {
  it("del módulo, importados y globales", async () => {
    const files = {
      "a.ts": `import { f as g, C } from "./b";
import d from "./b";
import { ext } from "ext";
function h() {}
function run() { g(); h(); d(); new C(); ext(); parse(); }`,
      "b.ts": "export function f() {} export class C {} export default function () {} ",
      "c.ts": "export function parse() {}",
    };
    expect(await relations(files)).toEqual([
      "a.ts#run calls b.ts#f",
      "a.ts#run calls a.ts#h",
      "a.ts#run calls b.ts#default",
      "a.ts#run instantiates b.ts#C",
    ]);
  });

  it("de los namespace que lo contienen, de dentro afuera", async () => {
    const source = `function f() {}
function g() {}
namespace N {
  export function f() {}
  export namespace M { export const run = () => { f(); g(); h(); }; export function h() {} }
}
namespace N { export const again = () => f(); }`;
    expect(await relations({ "a.ts": source })).toEqual([
      "a.ts#N.M.run calls a.ts#N.f",
      "a.ts#N.M.run calls a.ts#g",
      "a.ts#N.M.run calls a.ts#N.M.h",
      "a.ts#N.again calls a.ts#N.f",
    ]);
  });

  it("un miembro de la clase no se llama por su nombre", async () => {
    expect(await relations({ "a.ts": "class A { f() {} g() { f(); } }" })).toEqual([]);
  });

  it("interfaz y constante con el mismo nombre", async () => {
    const files = {
      "a.ts": "export const Id = () => 1; export interface Id {}",
      "b.ts": 'import { Id } from "./a"; Id(); class A implements Id {}',
    };
    expect(await relations(files)).toEqual(["b.ts calls a.ts#Id", "b.ts#A implements a.ts#Id~1"]);
  });

  it("de una función con sobrecargas, la primera", async () => {
    const source = "function f(a: 1): void; function f(a: 2): void; function f(a) {} f();";
    expect(await relations({ "a.ts": source })).toEqual(["a.ts calls a.ts#f"]);
  });

  it("CommonJS", async () => {
    const files = {
      "a.cjs": `const { save, other: o } = require("./b.cjs");
const b = require("./b.cjs");
const one = require("./one.cjs");
save(); o(); b.save(); one(); new b.Store();
const express = require("express");
express();`,
      "b.cjs":
        "function save() {} exports.other = function () {}; module.exports.save = save; exports.Store = class {};",
      "one.cjs": 'module.exports = require("./two.cjs");',
      "two.cjs": "module.exports = function two() {};",
    };
    expect(await relations(files)).toEqual([
      "a.cjs calls b.cjs#save",
      "a.cjs calls b.cjs#other",
      "a.cjs calls two.cjs#two",
      "a.cjs instantiates b.cjs#Store",
    ]);
  });

  it("__proto__ y constructor son nombres como otros", async () => {
    const files = {
      "a.ts": 'import { __proto__ as p, constructor } from "./b"; p(); constructor(); toString();',
      "b.ts": "export function __proto__() {} export function constructor() {}",
    };
    expect(await relations(files)).toEqual([
      "a.ts calls b.ts#__proto__",
      "a.ts calls b.ts#constructor",
    ]);
  });
});

describe("R20: receptor con nombre", () => {
  it("un módulo, también reexportado", async () => {
    const files = {
      "a.ts":
        'import * as b from "./b"; import { ns } from "./b"; b.f(); ns.g(); b.ns.h(); b.falta();',
      "b.ts": 'export function f() {} export * as ns from "./c";',
      "c.ts": "export function g() {} export function h() {}",
    };
    expect(await relations(files)).toEqual([
      "a.ts calls b.ts#f",
      "a.ts calls c.ts#g",
      "a.ts calls c.ts#h",
    ]);
  });

  it("el `default` de algo que no lo tiene es el módulo", async () => {
    const files = {
      "a.ts": 'import store from "./store.cjs"; store.save(); store();',
      "store.cjs": "exports.save = function () {};",
    };
    expect(await relations(files)).toEqual(["a.ts calls store.cjs#save"]);
  });

  it("una clase, con lo heredado y solo lo estático", async () => {
    const files = {
      "a.ts": `import { B } from "./b";
class A extends B { static own() {} f() {} }
A.own(); A.made(); A.f(); A.falta(); B.made();`,
      "b.ts": "export class B { static made() {} made() {} }",
    };
    expect(await relations(files)).toEqual([
      "a.ts#A extends b.ts#B",
      "a.ts calls a.ts#A.own",
      "a.ts calls b.ts#B.made",
    ]);
  });

  it("un enum con su namespace, y un namespace con puntos", async () => {
    const source = `enum E { X } namespace E { export function parse() {} }
namespace A.B { export function f() {} }
E.parse(); A.B.f(); A.f(); E.X();`;
    expect((await relations({ "a.ts": source })).filter((line) => line.includes("calls"))).toEqual([
      "a.ts calls a.ts#E.parse",
      "a.ts calls a.ts#A.B.f",
      "a.ts calls a.ts#E.X",
    ]);
  });

  it("una constante es como una expresión; un global o algo externo no sale", async () => {
    const files = {
      "a.ts": `import { cart } from "./b"; import { ext } from "ext";
const own = make();
cart.addItem(); own.addItem(); ext.addItem(); console.addItem(); cart.sub.total();`,
      "b.ts": "export const cart = new Cart(); class Cart { addItem() {} total() {} }",
    };
    expect(await relations(files)).toEqual([
      "a.ts calls b.ts#Cart.addItem inferred",
      "a.ts calls b.ts#Cart.total inferred",
      "b.ts#cart instantiates b.ts#Cart",
    ]);
  });
});

describe("R21: this y super", () => {
  it("en la clase y en sus antepasadas, también de otro archivo", async () => {
    const files = {
      "a.ts": `import { B } from "./b";
export class A extends B {
  constructor() { super(); }
  f() { this.g(); this.h(); this.k(); super.f(); this.falta(); }
  g() {}
  static s() { this.g(); this.t(); }
  static t() {}
}`,
      "b.ts": `class C { k = () => 1; constructor() {} }
export class B extends C { f() {} h() {} g() {} }
export class Z { falta() {} }`,
    };
    expect((await relations(files)).filter((line) => line.startsWith("a.ts#A."))).toEqual([
      "a.ts#A.constructor calls b.ts#C.constructor",
      "a.ts#A.f calls a.ts#A.g",
      "a.ts#A.f calls b.ts#B.h",
      "a.ts#A.f calls b.ts#C.k",
      "a.ts#A.f calls b.ts#B.f",
      "a.ts#A.s calls a.ts#A.t",
    ]);
  });

  it("los ciclos de herencia terminan, con sus relaciones", async () => {
    const files = {
      "a.ts": "class A extends A { m() { this.x(); super.m(); } }",
      "b.ts": `import { D } from "./d";
export class B extends D { m() { this.x(); this.y(); } }`,
      "c.ts": 'import { B } from "./b"; export class C extends B { y() {} }',
      "d.ts": 'import { C } from "./c"; export class D extends C {}',
    };
    expect(await relations(files)).toEqual([
      "a.ts#A extends a.ts#A",
      "b.ts#B extends d.ts#D",
      "b.ts#B.m calls c.ts#C.y",
      "c.ts#C extends b.ts#B",
      "d.ts#D extends c.ts#C",
    ]);
  });
});

describe("R22: solo por el nombre del método", () => {
  const classes = (count: number) =>
    Array.from({ length: count }, (_, i) => `export class C${i} { save() {} }`).join("\n");

  it("uno, inferred", async () => {
    expect(await relations({ "a.ts": "x().save();", "b.ts": classes(1) })).toEqual([
      "a.ts calls b.ts#C0.save inferred",
    ]);
  });

  it("10 salen y 11 no, con un aviso por proyecto", async () => {
    const ten = await link({ "a.ts": "x().save();", "b.ts": classes(10) });
    expect(ten.relations).toHaveLength(1);
    expect(ten.relations[0]?.targets).toHaveLength(10);
    expect(ten.relations[0]?.confidence).toBe("ambiguous");
    expect(ten.diagnostics).toEqual([]);

    const eleven = await link({
      "a.ts": "x().save(); function f() { x().save(); }",
      "b.ts": classes(11),
    });
    expect(eleven.relations).toEqual([]);
    expect(eleven.diagnostics).toEqual([
      {
        severity: "warning",
        code: "limit-reached",
        params: { limit: "call-targets", count: 2 },
        at: null,
      },
    ]);
  });

  it("las sobrecargas cuentan como uno, y una función suelta no es un método", async () => {
    const source =
      "class A { save(a: 1): void; save(a: 2): void; save(a) {} } function save() {} x().save();";
    expect(await relations({ "a.ts": source })).toEqual(["a.ts calls a.ts#A.save inferred"]);
  });
});

describe("R23: herencia externa", () => {
  it("exact si es importada e inferred si es global; las llamadas no salen", async () => {
    const source = `import { Component as Base, type Props } from "react";
import React from "react";
import * as ns from "@x/y/z";
class A extends Base implements Props, NodeJS.Timer {}
class B extends React.PureComponent {}
class C extends ns.D {}
class E extends Error {}
class F extends React {}
Base(); React.f(); new Base(); new Error();`;
    expect(await relations({ "a.ts": source })).toEqual([
      "a.ts#A extends <Component react>",
      "a.ts#A implements <Props react>",
      "a.ts#A implements <NodeJS.Timer null> inferred",
      "a.ts#B extends <PureComponent react>",
      "a.ts#C extends <D @x/y>",
      "a.ts#E extends <Error null> inferred",
      "a.ts#F extends <React react>",
    ]);
  });

  it("de algo que no se encuentra no sale", async () => {
    const files = {
      "a.ts":
        'import { B } from "./falta"; import { C } from "./b"; class A extends B {} class D extends C {}',
      "b.ts": "",
    };
    expect(await relations(files)).toEqual([]);
  });

  it("solo hereda una clase o una interfaz: no la función que tiene una dentro", async () => {
    const source =
      "function f() { return class extends Error {}; }\nif (x) { class A extends Error {} }";
    expect(await relations({ "a.ts": source })).toEqual([]);
  });
});

describe("R20: métodos integrados sobre algo importado", () => {
  it("no salen, ni con más candidatos de la cuenta", async () => {
    const classes = Array.from({ length: 11 }, (_, i) => `class C${i} { map() {} save() {} }`);
    const files = {
      "a.ts": 'import list, { one } from "./b"; list.map(); one.map(); list.own();',
      "b.ts": `${classes.join(" ")} class D { own() {} } export const one = []; export default [];`,
    };
    const result = await link(files);
    expect(result.diagnostics).toEqual([]);
    expect(result.relations.filter(({ kind }) => kind === "calls").map(relationLine)).toEqual([
      "a.ts calls b.ts#D.own inferred",
    ]);
  });

  it("de una clase, un módulo o un namespace sí", async () => {
    const files = {
      "a.ts": 'import * as b from "./b"; b.map(); b.A.get(); b.N.add();',
      "b.ts":
        "export function map() {} export class A { static get() {} } export namespace N { export function add() {} }",
    };
    expect(await relations(files)).toEqual([
      "a.ts calls b.ts#map",
      "a.ts calls b.ts#A.get",
      "a.ts calls b.ts#N.add",
    ]);
  });
});

describe("R18: un nombre que quizá venga de un paquete", () => {
  it("con todo lo demás resuelto, es del paquete", async () => {
    const files = {
      "a.ts": 'import { B } from "./i"; class A extends B {}',
      "b.ts": "",
      "i.ts": 'export * from "ext"; export * from "./b";',
    };
    expect(await relations(files)).toEqual(["a.ts#A extends <B ext>"]);
  });

  it("con un `export *` sin resolver al lado, no se sabe", async () => {
    const files = {
      "a.ts": 'import { B } from "./i"; class A extends B {}',
      "i.ts": 'export * from "ext"; export * from "./falta";',
    };
    expect(await relations(files)).toEqual([]);
  });

  it("con uno a un archivo que falló, tampoco", async () => {
    const input = await prepare({
      "a.ts": 'import { B } from "./i"; class A extends B {}',
      "i.ts": 'export * from "ext"; export * from "./z";',
      "z.ts": "export class B {}",
    });
    const result = linkProject({ ...input, extractions: input.extractions.slice(0, 2) });
    expect(result.relations.filter(({ kind }) => kind === "extends")).toEqual([]);
  });
});

describe("R24: un nombre con varios símbolos", () => {
  it("dos `export *` que chocan", async () => {
    const files = {
      "a.ts": 'import { f, g } from "./i"; f(); g();',
      "b.ts": "export function f() {} export function g() {}",
      "c.ts": 'export function f() {} export { g } from "./b";',
      "i.ts": 'export * from "./c"; export * from "./b";',
    };
    expect(await relations(files)).toEqual([
      "a.ts calls b.ts#f|c.ts#f ambiguous",
      "a.ts calls b.ts#g",
    ]);
  });
});

describe("R25: endpoints", () => {
  const endpoint = (handler: ExtractedEndpoint["handler"], start = 0): ExtractedEndpoint => ({
    method: "GET",
    path: "/x",
    rawPath: "/x",
    framework: "express",
    handlerId: null,
    confidence: "exact",
    at: {
      path: "a.ts",
      span: {
        startLine: 1,
        startColumn: start,
        endLine: 1,
        endColumn: start + 1,
        startOffset: start,
        endOffset: start + 1,
      },
    },
    router: null,
    handler,
  });

  it("rellena handlerId con las mismas reglas si es seguro", async () => {
    const input = await prepare({
      "a.ts": 'import { list } from "./b"; import * as b from "./b"; class A { own() {} m() {} }',
      "b.ts":
        "export function list() {} export class X { twice() {} } class Y { twice() {} once() {} }",
    });
    const [a] = input.extractions as [FileExtraction];
    const inside = find(a, "A.m").span.startOffset;
    const endpoints = [
      endpoint({ name: "list", receiver: { kind: "none" } }),
      endpoint({ name: "list", receiver: { kind: "name", name: "b" } }),
      endpoint({ name: "own", receiver: { kind: "self" } }, inside),
      endpoint({ name: "once", receiver: { kind: "expression" } }),
      endpoint({ name: "twice", receiver: { kind: "expression" } }),
      endpoint({ name: "falta", receiver: { kind: "none" } }),
      endpoint(null),
    ];
    const linked: LinkInput = {
      ...input,
      extractions: [{ ...a, endpoints }, ...input.extractions.slice(1)],
    };
    const result = linkProject(linked);
    expect(result.endpoints.map(({ handlerId }) => handlerId)).toEqual([
      symbolId("b.ts", "list", 0),
      symbolId("b.ts", "list", 0),
      null,
      null,
      null,
      null,
      // Salen por su posición en el archivo, y este está dentro de `A.m`.
      symbolId("a.ts", "A.own", 0),
    ]);
    // Lo que solo sirve para enlazar no llega al resultado.
    const { router, handler, ...written } = endpoints[0] as ExtractedEndpoint;
    expect(result.endpoints[0]).toStrictEqual({
      ...written,
      handlerId: symbolId("b.ts", "list", 0),
    });
    expect(endpoints[0]?.handlerId).toBeNull();
  });

  it("`controller.get` no es el `get` de otra clase", async () => {
    const input = await prepare({
      "a.ts": 'import { controller } from "./b"; controller.get;',
      "b.ts": "export const controller = make(); export class Cache { get() {} list() {} }",
    });
    const [a, b] = input.extractions as [FileExtraction, FileExtraction];
    const receiver = { kind: "name", name: "controller" } as const;
    const endpoints = [endpoint({ name: "get", receiver }), endpoint({ name: "list", receiver })];
    const result = linkProject({ ...input, extractions: [{ ...a, endpoints }, b] });
    expect(result.endpoints.map(({ handlerId }) => handlerId)).toEqual([null, null]);
  });
});

describe("R26: una por clase, origen y destinos", () => {
  it.each(["other.load(); this.load();", "this.load(); other.load();"])(
    "con la mayor seguridad, en la primera posición: %s",
    async (body) => {
      const source = `export class C { load() {} m(other: C) { ${body} } }`;
      const result = await link({ "a.ts": source });
      expect(result.relations.map(relationLine)).toEqual(["a.ts#C.m calls a.ts#C.load"]);
      expect(result.relations[0]?.at.span.startOffset).toBe(
        source.lastIndexOf(body) + body.indexOf("load"),
      );
    },
  );

  it("dos nombres de lo mismo dan una, la primera", async () => {
    const files = {
      "a.ts": 'import { f, f as g } from "./b"; g(); f();',
      "b.ts": "export function f() {}",
    };
    const result = await link(files);
    const calls = result.relations.filter(({ kind }) => kind === "calls");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.at.span.startOffset).toBe(files["a.ts"].indexOf("g()"));
  });
});

describe("por el nombre, solo los métodos que se pueden llamar", () => {
  it("un método de Python no es destino de una llamada de TypeScript o JavaScript", async () => {
    const python = "class A:\n    def save(self): pass\n";
    expect(await relations({ "a.ts": "x().save();", "b.py": python })).toEqual([]);
    expect(
      await relations({ "a.js": "x().save();", "b.py": python, "c.ts": "class C { save() {} }" }),
    ).toEqual(["a.js calls c.ts#C.save inferred"]);
  });

  it("ni cuenta para el tope de candidatos", async () => {
    const python = Array.from({ length: 11 }, (_, i) => `class P${i}:\n    def save(self): pass\n`);
    const result = await link({
      "a.ts": "x().save();",
      "b.py": python.join(""),
      "c.ts": "class C { save() {} }",
    });
    expect(result.relations.map(relationLine)).toEqual(["a.ts calls c.ts#C.save inferred"]);
    expect(result.diagnostics).toEqual([]);
  });
});
