// «Puede que llame a» y los métodos privados (3.10, R15). Los resultados están escritos a mano.
import { describe, expect, it } from "vitest";
import { relations } from "./linking-helpers";

/** Las llamadas de un proyecto, sin los nombres de archivo si es de uno solo. */
async function calls(files: string | Record<string, string>, path = "a.cs") {
  const one = typeof files === "string";
  const found = await relations(one ? { [path]: files } : files);
  const lines = found.filter((line) => line.includes(" calls "));
  return one ? lines.map((line) => line.replaceAll(`${path}#`, "")) : lines;
}

describe("C#: un privado de otra clase no se ofrece", () => {
  const caller = "class B { void F(object x) { x.Load(); } }";

  it("ni cuando es el único", async () => {
    expect(await calls(`class A { private void Load() { } void G() { } }\n${caller}`)).toEqual([]);
    expect(await calls(`class A { void Load() { } }\n${caller}`)).toEqual([]);
  });

  it("y los demás, sí", async () => {
    const source = `class A { private void Load() { } }
class C { public void Load() { } }
${caller}`;
    expect(await calls(source)).toEqual(["B.F calls C.Load inferred"]);
  });

  it("no cuentan para el tope de diez", async () => {
    const others = Array.from({ length: 11 }, (_, at) => `class P${at} { void Load() { } }`);
    const source = `${others.join("\n")}\nclass C { public void Load() { } }\n${caller}`;
    expect(await calls(source)).toEqual(["B.F calls C.Load inferred"]);
  });

  it("`internal` y `protected` siguen como estaban", async () => {
    const source = `class A { internal void Load() { } }
class C { protected void Load() { } }
${caller}`;
    expect(await calls(source)).toEqual(["B.F calls A.Load|C.Load ambiguous"]);
  });

  it("desde fuera de toda clase tampoco", async () => {
    const source = "object x = null;\nx.Load();\nclass A { private void Load() { } }";
    expect(await calls(source)).toEqual([]);
  });
});

describe("C#: lo que sí se puede llamar", () => {
  const private_ = "private void Load() { }";
  const uses = "void F(object x) { x.Load(); }";

  it("desde la misma clase", async () => {
    expect(await calls(`class A { ${private_} ${uses} }`)).toEqual(["A.F calls A.Load inferred"]);
  });

  it("desde otra parte del mismo tipo, en otro archivo", async () => {
    const files = {
      "a.cs": `partial class A { ${private_} }`,
      "b.cs": `partial class A { ${uses} }`,
    };
    expect(await calls(files)).toEqual(["b.cs#A.F calls a.cs#A.Load inferred"]);
  });

  it("desde una clase anidada, pero no al revés", async () => {
    expect(await calls(`class A { ${private_} class In { class Deep { ${uses} } } }`)).toEqual([
      "A.In.Deep.F calls A.Load inferred",
    ]);
    expect(await calls(`class A { ${uses} class In { ${private_} } }`)).toEqual([]);
  });

  it("`private protected`, desde las que heredan y desde sus anidadas", async () => {
    const source = `class A { private protected void Load() { } }
class B : A { }
class C : B { ${uses} class In { void G(object x) { x.Load(); } } }
class D { void H(object x) { x.Load(); } }`;
    expect(await calls(source)).toEqual([
      "C.F calls A.Load inferred",
      "C.In.G calls A.Load inferred",
    ]);
  });

  it("un `private` de la base no, ni en el orden `protected private`", async () => {
    expect(await calls(`class A { ${private_} }\nclass B : A { ${uses} }`)).toEqual([]);
    const source = `class A { protected private void Load() { } }\nclass B : A { ${uses} }`;
    expect(await calls(source)).toEqual(["B.F calls A.Load inferred"]);
  });

  it("con una sobrecarga privada y otra que no, desde fuera se apunta a la que no", async () => {
    const overloads = "private void Load(int a) { } public void Load() { }";
    const source = `class A { ${overloads} ${uses} }\nclass B { void G(object x) { x.Load(); } }`;
    expect(await calls(source)).toEqual([
      "A.F calls A.Load inferred",
      "B.G calls A.Load~1 inferred",
    ]);
  });
});

describe("C#: con el tipo escrito", () => {
  it("entre sobrecargas dudosas no queda la privada de otra clase", async () => {
    const source = `class A { private void Load(string a) { } public void Load(int a) { } }
class B { void F(A a) { a.Load(1); } }`;
    expect(await calls(source)).toEqual(["B.F calls A.Load~1 inferred"]);
  });

  it("un método de extensión privado no se ofrece fuera de su clase", async () => {
    const source = `static class X { private static void Ext(this string s) { } static void G(string s) { s.Ext(); } }
class B { void F(string s) { s.Ext(); } }`;
    expect(await calls(source)).toEqual(["X.G calls X.Ext inferred"]);
  });
});

describe("TypeScript y JavaScript: `private` y `#nombre`", () => {
  const ts = (source: string) => calls(source, "a.ts");

  it.each([
    ["private load() {}", "load"],
    ["#load() {}", "#load"],
  ])("`%s` no se ofrece fuera de su clase", async (written, name) => {
    const source = `class A { ${written} }
class B { f(x: any) { x.${name}(); } }
function g(x: any) { x.${name}(); }`;
    expect(await ts(source)).toEqual([]);
  });

  it.each([
    ["private load() {}", "load"],
    ["#load() {}", "#load"],
  ])("`%s` se ofrece dentro, también desde una función de dentro", async (written, name) => {
    const source = `class A { ${written} f(x: any) { x.${name}(); } g(all: any[]) { all.forEach((x) => x.${name}()); } }`;
    expect(await ts(source)).toEqual([
      `A.f calls A.${encodeURIComponent(name)} inferred`,
      `A.g calls A.${encodeURIComponent(name)} inferred`,
    ]);
  });

  it("en JavaScript, también", async () => {
    const source = "class A { #load() {} }\nclass B { f(x) { x.#load(); } }";
    expect(await calls(source, "a.js")).toEqual([]);
  });

  it("el de otro archivo tampoco, y uno público de la misma forma, sí", async () => {
    const files = {
      "a.ts": "export class A { private load() {} }",
      "b.ts": "export class C { load() {} }\nexport function f(x: any) { x.load(); }",
    };
    expect(await calls(files)).toEqual(["b.ts#f calls b.ts#C.load inferred"]);
  });
});

describe("Python: el guion bajo es un convenio", () => {
  it("se sigue ofreciendo desde otra clase", async () => {
    const source = `class A:
    def _load(self): pass

class B:
    def f(self, x):
        x._load()
`;
    expect(await calls(source, "a.py")).toEqual(["B.f calls A._load inferred"]);
  });
});
