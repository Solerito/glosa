// Lo que se puede anidar, a 200 niveles: el coste crece con el texto, no con el doble en cada nivel.
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze-helpers";
import { link, relationLine } from "./linking-helpers";

const LEVELS = 200;
const limit = (ms: number) => (process.env.CI ? ms * 3 : ms);

/** `open` por delante y `close` por detrás, tantas veces como niveles; `open` puede ir alternando. */
const nest = (open: string | string[], inner: string, close: string | string[]) => {
  const at = (list: string | string[], level: number) =>
    typeof list === "string" ? list : (list[level % list.length] as string);
  let found = inner;
  for (let level = LEVELS - 1; level >= 0; level -= 1) {
    found = `${at(open, level)}${found}${at(close, level)}`;
  }
  return found;
};

const body = (text: string) => `class C { void M(object o, int x) { ${text} } }`;
const member = (text: string) => `class C { ${text} }`;

const tuple = nest("A<(int,", "B", ")>");

const CASES: [string, string][] = [
  ["tuplas dentro de genéricos", body(`F<${tuple}>();`)],
  ["tuplas como tipo de una variable", body(`${nest("(int, ", "Repo", ")")} t = default;`)],
  ["tuplas como tipo de un campo", member(`${nest("(int, ", "Repo", ")")} _t;`)],
  ["genéricos como tipo de un parámetro", member(`void N(${nest("A<", "B", ">")} a) {}`)],
  ["genéricos al instanciar", body(`var v = new ${nest("A<", "B", ">")}();`)],
  ["arrays", member(`Repo${"[]".repeat(LEVELS)} _r;`)],
  ["arrays al instanciar", body(`var v = new Repo${"[]".repeat(LEVELS)} { };`)],
  ["lambdas", body(`var f = ${"a => ".repeat(LEVELS)}new B();`)],
  ["lambdas con tipo", body(`var f = ${"(A a) => ".repeat(LEVELS)}new B();`)],
  ["patrones de propiedades", body(`var b = o is ${nest("{ P: ", "Repo", " }")};`)],
  ["patrones con tipo", body(`var b = o is ${nest("A { P: ", "B b", " }")};`)],
  ["patrones negados", body(`var b = o is ${"not ".repeat(LEVELS)}Repo;`)],
  ["patrones entre paréntesis", body(`var b = o is ${nest("(", "Repo", " or int)")};`)],
  ["switch como expresión", body(`var v = ${nest("x switch { _ => ", "new B()", " }")};`)],
  ["inicializadores de objeto", body(`var v = ${nest("new A { P = ", "1", " }")};`)],
  ["inicializadores de colección", body(`var v = ${nest("new[] { ", "new B()", " }")};`)],
  ["interpolaciones", body(`var v = ${nest('$"{F(', "new B()", ')}"')};`)],
  ["tipos de función", member(`${nest("Func<", "B", ", int>")} _f;`)],
  ["punteros a función", member(`unsafe ${nest("delegate*<", "int", ", void>")} _f;`)],
  ["llamadas", body(`${nest("F(", "new B()", ")")};`)],
  ["miembros encadenados", body(`var v = a${".B".repeat(LEVELS)};`)],
  ["acceso condicional", body(`var v = a${"?.B()".repeat(LEVELS)};`)],
  ["conversiones", body(`var v = ${"(A)".repeat(LEVELS)}o;`)],
  ["expresiones de tupla", body(`var v = ${nest("(1, ", "new B()", ")")};`)],
  ["deconstrucción", body(`var ${nest("(a, ", "b", ")")} = o;`)],
  ["typeof de tuplas", body(`var v = typeof(${nest("A<(int, ", "B", ")>")});`)],
  ["tuplas y genéricos", body(`${nest("(List<", "Repo", ">, int)")} t = default;`)],
  ["tuplas y arrays", body(`F<${nest("A<(int, ", "B", ")[]>")}>();`)],
  ["lambdas y switch", body(`var v = ${nest("x switch { _ => a => ", "new B()", " }")};`)],
  [
    "clases, métodos y funciones locales",
    body(nest("void L() { ", "new B();", " }")) + nest("class N { ", "", " }"),
  ],
];

describe("anidados", () => {
  it.each(CASES)(
    "200 niveles de %s se analizan enseguida",
    async (_, source) => {
      const started = performance.now();
      const { model } = await analyze({ "a.cs": source });
      expect(performance.now() - started).toBeLessThan(limit(2000));
      // Las declaraciones tienen tope de profundidad, y entonces el archivo sale a medias.
      expect(["analyzed", "partial"]).toContain(model.files[0]?.status.kind);
    },
    60_000,
  );
});

describe("tipos dentro de una tupla", () => {
  const types = "namespace N; public class Repo {} public class User {}";

  it.each([
    ["una variable", "void F() { (Repo a, int b) t = default; }"],
    ["lo que devuelve un método", "(User u, string t) Login() => default;"],
    ["otra tupla de un campo", "((Repo r, int n) pair, int m) _t;"],
    ["un genérico de un campo", "List<((Repo, int), int)> _t;"],
    ["un array de tuplas", "void F((int, User)[] all) {}"],
    ["el 17.º argumento", `Func<${"int, ".repeat(16)}Repo> _f;`],
  ])("unen archivos cuando son el tipo de %s", async (_, text) => {
    const { relations } = await link({ "r.cs": types, "a.cs": `using N; class Order { ${text} }` });
    expect(relations.map(relationLine)).toContain("a.cs imports r.cs");
  });
});
