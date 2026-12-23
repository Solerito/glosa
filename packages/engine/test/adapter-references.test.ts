// R4 a R9 de la 1.4: llamadas y herencia de un archivo, sin enlazar.
import { describe, expect, it } from "vitest";
import { extract, find, referenceLines, textAt } from "./adapter-helpers";

const lines = async (source: string, path?: string) => referenceLines(await extract(source, path));

describe("R4: qué cuenta como referencia", () => {
  it.each([
    ["f();", "- calls f"],
    ["f?.();", "- calls f"],
    ["f!();", "- calls f"],
    ["(f)();", "- calls f"],
    ["f<string>();", "- calls f"],
    ["f`x`;", "- calls f"],
    ["@f class A {}", "A calls f"],
    ["@f() class A {}", "A calls f"],
    ["@a.f class A {}", "A calls a.f"],
    ["new C();", "- instantiates C"],
    ["new C;", "- instantiates C"],
    ["new a.C();", "- instantiates a.C"],
    ["class A extends B {}", "A extends B"],
    ["class A extends B<C> {}", "A extends B"],
    ["class A extends a.b.C {}", "A extends a.b.C"],
    ["class A extends mixin(B) {}", "A calls mixin"],
    ["class A implements B {}", "A implements B"],
    ["class A implements n.B<C> {}", "A implements n.B"],
    ["interface A extends B<C> {}", "A extends B"],
    ["const A = class extends B {}", "A extends B"],
    ["export default class extends B {}", "default extends B"],
    ["abstract class A extends B {}", "A extends B"],
  ])("%s", async (source, expected) => {
    expect(await lines(source)).toEqual([expected]);
  });

  it("varias en la herencia, en orden", async () => {
    expect(
      await lines("class A extends B implements C, D {}\ninterface I extends J, K {}"),
    ).toEqual(["A extends B", "A implements C", "A implements D", "I extends J", "I extends K"]);
  });

  it("super(…) es el constructor de arriba", async () => {
    expect(await lines("class A extends B { constructor() { super(1); } }")).toEqual([
      "A extends B",
      "A.constructor calls super.constructor",
    ]);
  });

  it.each(["a.tsx", "a.jsx"])("componentes en %s", async (path) => {
    const source = "const x = <A.B p={f()}><div/><Foo></Foo><></><svg:rect/><my-tag/><Bar/></A.B>;";
    expect(await lines(source, path)).toEqual([
      "x calls A.B",
      "x calls f",
      "x calls Foo",
      "x calls Bar",
    ]);
  });

  it("clases de JavaScript", async () => {
    expect(await lines("class A extends B {}\nclass C extends n.D {}", "a.js")).toEqual([
      "A extends B",
      "C extends n.D",
    ]);
  });

  it.each([
    'a["f"]();',
    "a[0]();",
    "(() => 1)();",
    "f()();",
    'require("x");',
    'import("x");',
    "type A = B<C>;",
    "new (class {})();",
    "a.b;",
  ])("no da más que lo suyo: %s", async (source) => {
    expect((await lines(source)).filter((line) => line !== "- calls f")).toEqual([]);
  });

  it("la posición es la del nombre", async () => {
    const source = "a.b\n  .f(1);\nnew C();\nclass A extends n.B { constructor() { super(); } }";
    const result = await extract(source);
    expect(result.references.map(({ span }) => textAt(source, span))).toEqual([
      "f",
      "C",
      "B",
      "super",
    ]);
    expect(result.references[0]?.span).toMatchObject({ startLine: 2, startColumn: 3 });
  });
});

describe("R5: de quién es cada una", () => {
  it("del símbolo más interno, y si no, del módulo", async () => {
    const source = `a0();
function f(x = a1()) { a2(); }
const g = () => a3(), h = a4();
class A {
  p = a5();
  static { a6(); }
  @a7() m() { a8(); }
  constructor(private q = a9()) {}
}
namespace N { b0(); export const c = b1(); }
enum E { X = b2() }
export default b3();`;
    expect(await lines(source)).toEqual([
      "- calls a0",
      "f calls a1",
      "f calls a2",
      "g calls a3",
      "h calls a4",
      "A.p calls a5",
      "A calls a6",
      "A.m calls a7",
      "A.m calls a8",
      "A.q calls a9",
      "N calls b0",
      "N.c calls b1",
      "E.X calls b2",
      "default calls b3",
    ]);
  });

  it("lo de una función local es de quien la contiene", async () => {
    const source = "function f() { function g() { a(); } const h = () => { b(); }; }";
    expect(await lines(source)).toEqual(["f calls a", "f calls b"]);
  });

  it("si el símbolo no ha salido, es de quien lo contiene", async () => {
    const broken = await extract("function f(a b) { g(); }");
    expect(broken.symbols).toEqual([]);
    expect(referenceLines(broken)).toEqual(["- calls g"]);

    const fill = Array.from({ length: 9_999 }, (_, i) => `const a${i}=1;`).join("");
    const over = await extract(`${fill}class A { m() { g(); } }`);
    expect(over.symbols).toHaveLength(10_000);
    expect(referenceLines(over)).toEqual(["A calls g"]);
  });

  it("la herencia de una clase local no es la de la clase que la contiene", async () => {
    expect(await lines("class A { static { class X extends B {} } }")).toEqual([]);
  });
});

describe("R6: el receptor", () => {
  it.each([
    ["a.f();", "- calls a.f"],
    ["a?.f();", "- calls a.f"],
    ["a!.f();", "- calls a.f"],
    ["(a as B).f();", "- calls a.f"],
    ["a.b.f();", "- calls a.b.f"],
    ["a!.b?.c.f();", "- calls a.b.c.f"],
    ["a().f();", "- calls ?.f"],
    ["a[0].f();", "- calls ?.f"],
    ["(a || b).f();", "- calls ?.f"],
    ["import.meta.f();", "- calls ?.f"],
    ["this.f();", "- calls ?.f"],
  ])("%s", async (source, expected) => {
    expect(await lines(source)).toContain(expected);
  });

  it("con un parámetro `this`, `this` no es la clase; `super`, sí", async () => {
    const source = `class A {
  m(this: Other, x = this.a()) { this.b(); const f = () => { this.c(); }; super.d(); }
  n() { this.e(); }
  o(this: Other) { return class { p() { this.f(); } }; }
}`;
    expect(await lines(source)).toEqual([
      "A.m calls ?.a",
      "A.m calls ?.b",
      "A.m calls ?.c",
      "A.m calls super.d",
      "A.n calls this.e",
      "A.o calls ?.f",
    ]);
  });

  it("this y super dentro de una clase", async () => {
    const source = `class A {
  p = this.a();
  static { this.b(); }
  m() {
    this.c(); super.d(); this.#e(); this.q.f();
    const x = () => this.g();
    function y() { this.h(); }
    const z = { n() { this.i(); super.j(); }, o: () => this.k(), get r() { return this.l(); } };
    class L { s() { this.t(); super.u(); } }
    items.each(function () { this.v(); });
  }
}`;
    const found = await lines(source);
    expect(found).toEqual([
      "A.p calls this.a",
      "A calls this.b",
      "A.m calls this.c",
      "A.m calls super.d",
      "A.m calls this.#e",
      "A.m calls ?.f",
      "A.m calls this.g",
      "A.m calls ?.h",
      "A.m calls ?.i",
      "A.m calls ?.j",
      "A.m calls this.k",
      "A.m calls ?.l",
      "A.m calls ?.t",
      "A.m calls ?.u",
      "A.m calls items.each",
      "A.m calls ?.v",
    ]);
  });

  it("super(…) de una clase local no es de la clase que la contiene", async () => {
    const source = "class A { m() { return class extends B { constructor() { super(); } }; } }";
    expect(await lines(source)).not.toContain("A.m calls super.constructor");
  });
});

describe("R7: lo local tapa a lo del módulo", () => {
  const outside = "function save() {}\n";
  const calls = async (source: string, path?: string) =>
    (await lines(outside + source, path)).filter((line) => line.endsWith("calls save"));

  it.each([
    ["un parámetro", "function f(save) { save(); }"],
    ["un parámetro de flecha", "const f = (save) => save();"],
    ["un parámetro de método", "class A { m(save) { save(); } }"],
    ["un parámetro desestructurado", "function f({ a: [save] }) { save(); }"],
    ["uno abreviado", "function f({ save = 1 }) { save(); }"],
    ["uno con valor", "function f(save = 1) { save(); }"],
    ["el resto", "function f(...save) { save(); }"],
    ["const", "function f() { const save = 1; save(); }"],
    ["let sin valor", "function f() { let save; save(); }"],
    ["un patrón", "function f() { const { b: { save } } = x; save(); }"],
    ["el resto de un patrón", "function f() { const { ...save } = x; save(); }"],
    ["var", "function f() { var save; save(); }"],
    ["var en un bloque anterior", "function f() { if (x) { var save; } save(); }"],
    ["var en un for", "function f() { for (var save of x) {} save(); }"],
    ["let en un bloque", "function f() { { let save; save(); } }"],
    ["let en un bloque del módulo", "{ let save; save(); }"],
    ["un for", "function f() { for (let save = 1; save(); ) {} }"],
    ["un for…of", "function f() { for (const save of x) save(); }"],
    ["un for…of con patrón", "function f() { for (const [save] of x) save(); }"],
    ["catch", "function f() { try {} catch (save) { save(); } }"],
    ["catch con patrón", "function f() { try {} catch ({ save }) { save(); } }"],
    ["una función local", "function f() { save(); function save() {} }"],
    ["una clase local", "function f() { class save {} save(); }"],
    ["un enum local", "function f() { enum save {} save(); }"],
    ["el nombre de una función con nombre", "const f = function save() { save(); };"],
    ["el nombre de una clase con nombre", "const f = class save { m() { save(); } };"],
    ["un case", "function f() { switch (x) { case 1: let save; case 2: save(); } }"],
    ["desde una función anidada", "function f(save) { return () => { save(); }; }"],
    ["usado antes de declararse", "function f() { save(); const save = 1; }"],
    ["una función en un bloque del módulo", "if (x) { function save() {} save(); }"],
    ["un bloque static", "class A { static { const save = 1; save(); } }"],
  ])("%s", async (_name, source) => {
    expect(await calls(source)).toEqual([]);
  });

  it.each([
    ["un parámetro de otra", "function f() { save(); } function g(save) {}", "f"],
    ["un parámetro de flecha vecina", "const f = [(save) => 1, () => save()];", "f"],
    ["let de un bloque ya cerrado", "function f() { { let save; } save(); }", "f"],
    ["un for ya cerrado", "function f() { for (let save;;) {} save(); }", "f"],
    ["catch, desde fuera", "function f() { try { save(); } catch (save) {} }", "f"],
    ["la clave de un patrón", "function f({ save: a }) { save(); }", "f"],
    ["la clave de un objeto", "function f() { const a = { save: 1 }; save(); }", "f"],
    ["var de una función anidada", "function f() { () => { var save; }; save(); }", "f"],
    ["var de un bloque static", "class A { static { var save; } p = save(); }", "A.p"],
    ["una etiqueta", "function f() { save: for (;;) {} save(); }", "f"],
    ["un tipo local", "function f() { interface save {} save(); }", "f"],
    ["el nombre de una función con nombre", "const f = [function save() {}, save()];", "f"],
    ["un miembro de la clase", "class A { save() {} m() { save(); } }", "A.m"],
    ["var del cuerpo, desde un valor por defecto", "function f(a = save()) { var save; }", "f"],
    ["un parámetro de una firma", "declare function g(save: 1): void; save();", "-"],
  ])("no tapa %s", async (_name, source, from) => {
    expect(await calls(source)).toEqual([`${from} calls save`]);
  });

  it("un método de algo local es una expresión, también con puntos", async () => {
    const source = "function f(a) { a.save(); a.b.load(); new a.C(); }\nconst a = 1;";
    expect(await lines(source)).toEqual(["f calls ?.save", "f calls ?.load", "f instantiates ?.C"]);
  });

  it("un símbolo no es local, tampoco dentro de un namespace", async () => {
    const source = "namespace N { function f() {} f(); { let g; } g(); }\nconst h = () => h();";
    expect(await lines(source)).toEqual(["N calls f", "N calls g", "h calls h"]);
  });

  it("algo del módulo que no es símbolo cuenta como local", async () => {
    // El `var` del bloque es del módulo y no sale como símbolo.
    expect(await lines("if (x) { var a = y; } a(); a.f();")).toEqual(["- calls ?.f"]);
  });

  it("lo importado no es local, salvo dentro de una función", async () => {
    const source = `import { a } from "x";
const b = require("y");
a(); b(); b.f();
function g() { const c = require("z"); c(); c.f(); }
c();`;
    expect(await lines(source)).toEqual(["- calls a", "- calls b", "- calls b.f", "g calls ?.f"]);
  });

  it("los nombres de exports.x no se llaman por su nombre", async () => {
    expect(await lines("exports.a = function () {}; a(); b();", "a.js")).toEqual(["- calls b"]);
  });

  it("la herencia de algo local no sale", async () => {
    const source = "function f(B) { return class extends B {}; }\nclass B {}";
    expect(await lines(source)).toEqual([]);
  });

  it("__proto__ y constructor son nombres como otros", async () => {
    const source = "function f(__proto__) { __proto__(); constructor(); } __proto__();";
    expect(await lines(source)).toEqual(["f calls constructor", "- calls __proto__"]);
  });
});

describe("R8: métodos de los tipos integrados", () => {
  it.each(["map", "push", "get", "add", "then", "toString", "call", "toFixed", "test"])(
    "x().%s() no sale",
    async (name) => {
      expect(await lines(`x().${name}(); a.${name}(); this.${name}();`)).toEqual([
        "- calls x",
        `- calls a.${name}`,
      ]);
    },
  );

  it("dice qué nombres son de un tipo integrado", async () => {
    const source = 'import { a } from "x"; a.map(); a.save(); a.b.add();';
    const { references } = await extract(source);
    expect(references.map(({ name, builtinName }) => [name, builtinName])).toEqual([
      ["map", true],
      ["save", false],
      ["add", true],
    ]);
  });

  it("en la propia clase sí", async () => {
    expect(await lines("class A { get() { this.get(); super.map(); } }")).toEqual([
      "A.get calls this.get",
      "A.get calls super.map",
    ]);
  });

  it("de una constante del propio archivo tampoco se sabe de quién son", async () => {
    const source =
      "const list = []; class A { static get() {} }\nlist.push(); list.save(); A.get();";
    expect(await lines(source)).toEqual(["- calls list.save", "- calls A.get"]);
  });
});

describe("R9: repetidas", () => {
  it("una por símbolo, la primera", async () => {
    const source = "function f() { a(); b(); a(); x.a(); a(); }\nfunction g() { a(); }";
    const result = await extract(source);
    expect(referenceLines(result)).toEqual(["f calls a", "f calls b", "f calls x.a", "g calls a"]);
    expect(result.references[0]?.span.startOffset).toBe(source.indexOf("a()"));
    expect(result.references[0]?.from).toBe(find(result, "f").id);
  });
});
