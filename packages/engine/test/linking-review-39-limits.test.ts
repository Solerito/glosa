// Intentos de romper el lote 3 de la 3.9 en el enlazador, cada uno con el número de su fila.
import { describe, expect, it } from "vitest";
import { linkProject } from "../src";
import { prepare, relations } from "./linking-helpers";
import { fastest } from "./timing";

const LIMIT = process.env.CI ? 3_000 : 1_000;
const FLOOR = process.env.CI ? 1_500 : 500;

const calls = async (files: Record<string, string>) =>
  (await relations(files)).filter((line) => line.includes(" calls "));

describe("102: miles de métodos de extensión con el mismo nombre", () => {
  const files = (count: number, of: (at: number) => string) =>
    Object.fromEntries(Array.from({ length: count }, (_, at) => [`p${at}.cs`, of(at)]));
  const users = (call: string) =>
    Array.from({ length: 10 }, (_, k) => `void M${k}(string s) { ${call} }`).join(" ");

  const CASES: [string, (size: number) => Record<string, string>][] = [
    [
      "ninguno admite los argumentos de la llamada",
      (size) =>
        files(
          size,
          (at) =>
            `static class E${at} { public static void X(this string s, int a, int b) {} } class U${at} { ${users("s.X();")} }`,
        ),
    ],
    [
      "cada uno en su espacio de nombres",
      (size) =>
        files(
          size,
          (at) =>
            `namespace N${at}; static class E { public static void X(this string s) {} } class U { ${users("s.X(); M0(s);")} }`,
        ),
    ],
  ];

  const measure = (input: Awaited<ReturnType<typeof prepare>>, limit: number) =>
    fastest(() => {
      linkProject(input);
    }, limit);

  it.each(CASES)(
    "%s",
    async (_, build) => {
      const small = measure(await prepare(build(1_000)), LIMIT);
      const big = measure(await prepare(build(2_000)), Math.max(3 * small, FLOOR));
      expect(small).toBeLessThan(LIMIT);
      expect(big).toBeLessThan(Math.max(3 * small, FLOOR));
    },
    180_000,
  );
});

describe("94: la base que se ve es la de Python", () => {
  it("desde una clase dos niveles dentro, la del módulo y no la de la clase de fuera", async () => {
    const source = `class Base:
    pass

class Outer:
    class Base:
        pass

    class Mid:
        class Child(Base):
            pass
`;
    expect(await relations({ "a.py": source })).toEqual(["a.py#Outer.Mid.Child extends a.py#Base"]);
  });
});

describe("104: el orden de las bases, con más niveles", () => {
  const f = "    def f(self):\n        pass\n";

  it("lo que hereda la de la izquierda gana a la de la derecha", async () => {
    const source = `class Top:\n${f}class A(Top):\n    pass\nclass B:\n${f}class C(A, B):\n    def g(self):\n        self.f()\n`;
    expect(await calls({ "a.py": source })).toEqual(["a.py#C.g calls a.py#Top.f"]);
  });

  it("con una base desconocida por encima de la de la izquierda, probable", async () => {
    const source = `class A(Unknown):\n    pass\nclass B:\n${f}class C(A, B):\n    def g(self):\n        self.f()\n`;
    expect(await calls({ "a.py": source })).toEqual(["a.py#C.g calls a.py#B.f inferred"]);
  });

  it("con las bases reexportadas por un `__init__`", async () => {
    const found = await calls({
      "p/__init__.py": "from .a import A\nfrom .b import B\n",
      "p/a.py": `class A:\n${f}`,
      "p/b.py": `class B:\n${f}`,
      "m.py": "from p import A, B\n\nclass C(B, A):\n    def g(self):\n        self.f()\n",
    });
    expect(found).toEqual(["m.py#C.g calls p/b.py#B.f"]);
  });
});

describe("145: solo lo que de verdad es un submódulo", () => {
  const project = (init: string, main: string) => ({
    "pkg/__init__.py": init,
    "pkg/helpers.py": "def make_response():\n    pass\n",
    "a.py": main,
  });

  it.each([
    ["un parámetro tapa el paquete", "", "def f(pkg):\n    pkg.helpers.make_response()\n"],
    [
      "una variable local tapa el paquete",
      "",
      "def f():\n    pkg = object()\n    pkg.helpers.make_response()\n",
    ],
    [
      "el paquete tiene algo propio con ese nombre",
      "helpers = object()\n",
      "def f():\n    pkg.helpers.make_response()\n",
    ],
  ])("si %s, no sale nada", async (_, init, body) => {
    expect(await calls(project(init, `import pkg\n\n${body}`))).toEqual([]);
  });
});
