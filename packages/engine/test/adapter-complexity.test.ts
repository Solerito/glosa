// R10 y R11 de la 1.4: complejidad y errores que lanza cada función.
import { describe, expect, it } from "vitest";
import { extract, find, textAt } from "./adapter-helpers";

describe("R10: complejidad", () => {
  const complexity = async (body: string) =>
    find(await extract(`function f(a, b) { ${body} }`), "f").callable?.complexity;

  it.each([
    ["", 1],
    ["if (a) {}", 2],
    ["if (a) {} else if (b) {} else {}", 3],
    ["return a ? 1 : 2;", 2],
    ["for (;;) {}", 2],
    ["for (const x of a) {}", 2],
    ["for (const x in a) {}", 2],
    ["while (a) {}", 2],
    ["do {} while (a);", 2],
    ["switch (a) { case 1: case 2: break; default: }", 3],
    ["try {} catch {} finally {}", 2],
    ["return a && b || a ?? b;", 4],
    ["a &&= b; a ||= b; a ??= b;", 4],
    ["a += b; a & b; a | b; !a; a?.b;", 1],
    ["const g = () => { if (a) {} };", 2],
    ["type T = A extends B ? 1 : 2;", 1],
    ["const s = 'if && ||'; // if (a) {}", 1],
  ])("%s es %i", async (body, expected) => {
    expect(await complexity(body)).toBe(expected);
  });

  it("los valores por defecto cuentan", async () => {
    const result = await extract("const f = (a = b ?? c) => a;");
    expect(find(result, "f").callable?.complexity).toBe(2);
  });

  it("una firma vale 1 y lo de otro símbolo no cuenta", async () => {
    const result = await extract(`function f(a?: string): void;
function f(a = b || c) { if (a) {} }
abstract class A {
  abstract m(a?: 1): void;
  @dec(x ? 1 : 2) n() { return a && b; }
  constructor(private q = a || b) { if (a) {} }
}
interface I { m(): A extends B ? 1 : 2 }`);
    const of = (name: string, n = 0) => find(result, name, n).callable?.complexity;
    expect([of("f"), of("f", 1), of("A.m"), of("A.n"), of("A.constructor"), of("I.m")]).toEqual([
      1, 3, 1, 2, 2, 1,
    ]);
  });
});

describe("R11: errores que lanza", () => {
  const throwsOf = async (source: string, name = "f") => {
    const { throws } = find(await extract(source), name).callable ?? { throws: [] };
    return throws.map((thrown) => thrown.type);
  };

  it.each([
    ["throw new X();", ["X"]],
    ["throw new X;", ["X"]],
    ["throw new a.b.X<T>(1);", ["a.b.X"]],
    ["throw (new X() as Error);", ["X"]],
    ["throw a;", [null]],
    ["throw X();", [null]],
    ["throw new (g())();", [null]],
    ["if (a) throw new X(); throw new X();", ["X", "X"]],
    ["const g = () => { throw new X(); };", []],
    ["function g() { throw new X(); }", []],
    ["try { throw new X(); } catch {}", []],
    ["try { { if (a) throw new X(); } } catch {}", []],
    ["try { throw new X(); } finally {}", ["X"]],
    ["try {} catch { throw new X(); }", ["X"]],
    ["try {} catch {} finally { throw new X(); }", ["X"]],
    ["try { try {} catch { throw new X(); } } catch {}", []],
    ["try { try { throw new X(); } finally {} } catch {}", []],
    ["try { g(); } catch {} throw new X();", ["X"]],
  ])("%s", async (body, expected) => {
    expect(await throwsOf(`function f(a) { ${body} }`)).toEqual(expected);
  });

  it("de flechas, métodos y constructores, con su posición", async () => {
    const source = `const f = (() => { throw new X(); }) as Fn;
class A { m() { throw new Y(); } constructor() { throw 1; } p = () => { throw new Z(); }; }`;
    const result = await extract(source);
    expect(find(result, "f").callable?.throws.map(({ span }) => textAt(source, span))).toEqual([
      "throw new X();",
    ]);
    expect(await throwsOf(source, "A.m")).toEqual(["Y"]);
    expect(await throwsOf(source, "A.constructor")).toEqual([null]);
  });

  it("100 caben y el 101 no", async () => {
    expect(await throwsOf(`function f() { ${"throw 1;".repeat(100)} }`)).toHaveLength(100);
    expect(await throwsOf(`function f() { ${"throw 1;".repeat(101)} }`)).toHaveLength(100);
  });
});
