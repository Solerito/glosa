// Los fallos del enlazador que salieron al repasar lo hecho (3.9), cada uno con su número.
import { describe, expect, it } from "vitest";
import { linkProject } from "../src";
import { prepare, relations } from "./linking-helpers";
import { fastest } from "./timing";

const LIMIT = process.env.CI ? 3_000 : 1_000;
const FLOOR = process.env.CI ? 1_500 : 500;

const calls = async (files: Record<string, string>) =>
  (await relations(files)).filter((line) => line.includes(" calls "));

const method = (name: string, bases = "") => `class ${name}${bases}:
    def f(self):
        pass

`;

describe("94: una base anidada en la misma clase", () => {
  const nested = (module: string) => `${module}class Outer:
    class Base:
        def f(self):
            pass

    class Child(Base):
        def g(self):
            self.f()
`;

  it.each([
    ["sin otra en el módulo", ""],
    ["con otra `Base` en el módulo", method("Base")],
  ])("%s, se hereda de ella", async (_, module) => {
    expect(await relations({ "a.py": nested(module) })).toEqual([
      "a.py#Outer.Child extends a.py#Outer.Base",
      "a.py#Outer.Child.g calls a.py#Outer.Base.f",
    ]);
  });

  it("dos niveles, y una clase dentro de la base", async () => {
    const source = `class Outer:
    class Mid:
        class Base:
            class In:
                pass

        class Child(Base):
            pass

        class Other(Base.In):
            pass
`;
    expect(await relations({ "a.py": source })).toEqual([
      "a.py#Outer.Mid.Child extends a.py#Outer.Mid.Base",
      "a.py#Outer.Mid.Other extends a.py#Outer.Mid.Base.In",
    ]);
  });

  it("declarada después, no es esa", async () => {
    const source = `class Base:
    pass

class Outer:
    class Child(Base):
        pass

    class Base:
        pass
`;
    expect(await relations({ "a.py": source })).not.toContain(
      "a.py#Outer.Child extends a.py#Outer.Base",
    );
  });
});

describe("104: las bases mandan de izquierda a derecha", () => {
  const both = method("A") + method("B");

  it("con `self` y con el tipo escrito", async () => {
    const source = `${both}class C(A, B):
    def g(self):
        self.f()

def h(x: C):
    x.f()

def i():
    C.f(None)
`;
    expect(await calls({ "a.py": source })).toEqual([
      "a.py#C.g calls a.py#A.f",
      "a.py#h calls a.py#A.f",
      "a.py#i calls a.py#A.f",
    ]);
  });

  it("con una base desconocida delante, probable", async () => {
    const source = `${both}class C(Unknown, A, B):
    def g(self):
        self.f()
`;
    expect(await calls({ "a.py": source })).toEqual(["a.py#C.g calls a.py#A.f inferred"]);
  });

  it("en un rombo, la que sustituye gana a la de arriba", async () => {
    const source = `${method("Base")}class L(Base):
    pass

${method("R", "(Base)")}class M(L, R):
    def g(self):
        self.f()
`;
    expect(await calls({ "a.py": source })).toEqual(["a.py#M.g calls a.py#R.f"]);
  });

  it("con `super()`, la siguiente de la izquierda", async () => {
    const source = `${both}class C(A, B):
    def f(self):
        super().f()
`;
    expect(await calls({ "a.py": source })).toEqual(["a.py#C.f calls a.py#A.f"]);
  });
});

describe("145: un submódulo de un paquete traído entero", () => {
  const files = (main: string) => ({
    "pkg/__init__.py": "",
    "pkg/helpers.py": "def make_response():\n    pass\n\ndef other():\n    pass\n",
    "a.py": main,
  });
  const use = (imports: string, chain = "pkg.helpers.make_response") =>
    files(`${imports}\n\ndef f():\n    ${chain}()\n`);

  it("sin traer el submódulo, la relación es probable", async () => {
    expect(await calls(use("import pkg"))).toEqual([
      "a.py#f calls pkg/helpers.py#make_response inferred",
    ]);
  });

  it("con un alias", async () => {
    expect(await calls(use("import pkg as p", "p.helpers.make_response"))).toEqual([
      "a.py#f calls pkg/helpers.py#make_response inferred",
    ]);
  });

  it("si además se trae algo del submódulo, es segura", async () => {
    expect(await calls(use("import pkg\nfrom pkg.helpers import other"))).toEqual([
      "a.py#f calls pkg/helpers.py#make_response",
    ]);
  });

  it("de una carpeta sin `__init__.py`", async () => {
    const found = await calls({
      "pkg/sub/helpers.py": "def make_response():\n    pass\n",
      "a.py": "import pkg\n\ndef f():\n    pkg.sub.helpers.make_response()\n",
    });
    expect(found).toEqual(["a.py#f calls pkg/sub/helpers.py#make_response inferred"]);
  });

  it("lo que no es un submódulo no se inventa", async () => {
    expect(await calls(use("import pkg", "pkg.nothing.make_response"))).toEqual([]);
  });
});

describe("24: lo que se abre para todo el proyecto no se lleva lo privado de un archivo", () => {
  it("con `global using static`, pregunte quien pregunte primero", async () => {
    const found = await calls({
      "a.cs":
        "file static class Helpers { public static void Log() { } }\nclass A { void F() { Log(); } }",
      "b.cs": "class B { void F() { Log(); } }",
      "c.cs": "public static class Helpers { public static void Log() { } }",
      "g.cs": "global using static Helpers;",
    });
    expect(found.filter((line) => line.startsWith("b.cs#"))).toEqual([
      "b.cs#B.F calls c.cs#Helpers.Log",
    ]);
  });
});

describe("102: miles de símbolos con el mismo nombre no cuestan el cuadrado", () => {
  const many = <T>(count: number, of: (at: number) => T): T[] =>
    Array.from({ length: count }, (_, at) => of(at));
  const files = (count: number, of: (at: number) => [string, string]) =>
    Object.fromEntries(many(count, of));

  const CASES: [string, (size: number) => Record<string, string>][] = [
    [
      "una `partial class` de C# cuyas partes llaman a un método repetido en todas",
      (size) =>
        files(size, (at) => [
          `p${at}.cs`,
          `public partial class A { public void F() { } ${many(20, (k) => `void M${at}_${k}() { F(); }`).join(" ")} }`,
        ]),
    ],
    [
      "una `partial class` con un constructor en cada parte, y quien los llama",
      (size) =>
        files(size, (at) => [
          `p${at}.cs`,
          `public partial class A { public A(int x) { } } ${many(10, (k) => `class B${at}_${k} : A { B${at}_${k}() : base(1) { } }`).join(" ")}`,
        ]),
    ],
    [
      "métodos de extensión repetidos en una `partial class`",
      (size) =>
        files(size, (at) => [
          `p${at}.cs`,
          `static partial class E { public static void X(this string s) { } } class U${at} { ${many(10, (k) => `void M${k}(string s) { s.X(); M0(s); }`).join(" ")} }`,
        ]),
    ],
    [
      "un módulo de Python con miles de `def` iguales y quien usa sus atributos",
      (size) => ({
        "m.py": many(size, () => "def f():\n    pass\n").join(""),
        ...files(size, (at) => [
          `u${at}.py`,
          `from m import f\n\ndef g():\n${many(40, (k) => `    f.a${k}()\n`).join("")}`,
        ]),
      }),
    ],
    [
      "miles de tipos de C# que se llaman igual en el mismo espacio de nombres",
      (size) =>
        files(size, (at) => [
          `p${at}.cs`,
          `namespace N; public class B : I { public void X() { } } public interface I { } class U${at} : B { ${many(10, (k) => `void M${k}(B b) { b.X(); new B(); }`).join(" ")} }`,
        ]),
    ],
    [
      "la misma extensión en una clase `file` de cada archivo",
      (size) =>
        files(size, (at) => [
          `p${at}.cs`,
          `file static class E { public static void X(this string s) { } } class U${at} { ${many(10, (k) => `void M${k}(string s) { s.X(); }`).join(" ")} }`,
        ]),
    ],
    [
      "cada extensión en su espacio de nombres, todos abiertos para todo el proyecto",
      (size) => ({
        "g.cs": many(size, (at) => `global using N${at};`).join("\n"),
        ...files(size, (at) => [
          `p${at}.cs`,
          `namespace N${at}; static class E { public static void X(this string s) { } } class U { ${many(10, (k) => `void M${k}(string s) { s.X(); M0(s); }`).join(" ")} }`,
        ]),
      }),
    ],
  ];

  it("una extensión se sigue encontrando por el espacio propio, un `using` o su archivo", async () => {
    const written = files(20, (at) => [
      `n${at}.cs`,
      `namespace N${at}; public static class E { public static void X(this string s) { } }`,
    ]);
    written["a.cs"] = "using N7;\nclass A { void F(string s) { s.X(); } }";
    written["b.cs"] = "namespace N3.Deep; class B { void F(string s) { s.X(); } }";
    written["c.cs"] =
      "static partial class C { static void F(string s) { s.Y(); } }\nfile static class H { public static void Y(this string s) { } }";
    written["d.cs"] = "class D { void F(string s) { s.Y(); } }";
    const found = await relations(written);
    expect(found.filter((line) => line.includes(" calls ")).sort()).toEqual([
      "a.cs#A.F calls n7.cs#E.X inferred",
      "b.cs#B.F calls n3.cs#E.X inferred",
      "c.cs#C.F calls c.cs#H.Y inferred",
    ]);
  });

  // Guarda del tope de tipos repetidos: la relación sigue saliendo, hacia el primero.
  it("con cuarenta tipos repetidos, la llamada sigue yendo al primero como probable", async () => {
    const written = Object.fromEntries(
      Array.from({ length: 40 }, (_, at) => [
        `p${String(at).padStart(2, "0")}.cs`,
        "namespace N; public class B { public static void X() { } }",
      ]),
    );
    written["u.cs"] = "namespace N; class U { void M() { B.X(); } }";
    const found = await relations(written);
    expect(found.filter((line) => line.startsWith("u.cs#"))).toEqual([
      "u.cs#U.M calls p00.cs#B.X inferred",
    ]);
  });

  const measure = async (input: Awaited<ReturnType<typeof prepare>>, limit: number) => {
    let result = linkProject(input);
    const time = fastest(() => {
      result = linkProject(input);
    }, limit);
    return { time, result };
  };

  it.each(CASES)(
    "%s",
    async (_, build) => {
      const small = await measure(await prepare(build(1_000)), LIMIT);
      const big = await measure(await prepare(build(2_000)), Math.max(3 * small.time, FLOOR));
      expect(small.time).toBeLessThan(LIMIT);
      // Por debajo de unas décimas, lo que se mide es ruido.
      expect(big.time).toBeLessThan(Math.max(3 * small.time, FLOOR));
      for (const { result } of [small, big]) {
        expect(result.diagnostics.filter(({ params }) => params.limit === "link-steps")).toEqual(
          [],
        );
        expect(result.relations.length).toBeGreaterThan(0);
      }
    },
    120_000,
  );
});
