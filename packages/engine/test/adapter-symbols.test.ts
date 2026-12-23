// R3 a R12: qué es un símbolo y qué lleva. Los resultados están escritos a mano.
import { describe, expect, it } from "vitest";
import { extract, find, kinds, names, textAt } from "./adapter-helpers";

const symbolsOf = async (source: string, path = "a.ts") => kinds(await extract(source, path));

describe("R3: qué es un símbolo", () => {
  it.each([
    ["function f() {}", ["function f"]],
    ["function* f() {}", ["function f"]],
    ["declare function f(): void;", ["function f"]],
    ["const f = () => 1;", ["function f"]],
    ["const f = function () {};", ["function f"]],
    ["let f = async function* named() {};", ["function f"]],
    ["const f = ((a: number) => a) as Fn;", ["function f"]],
    ["class A {}", ["class A"]],
    ["abstract class A {}", ["class A"]],
    ["const A = class {};", ["class A"]],
    ["const A = class Other {};", ["class A"]],
    ["interface I {}", ["interface I"]],
    ["type T = string;", ["type-alias T"]],
    [
      "enum E { A, B = 2, 'C d' }",
      ["enum E", "enum-member E.A", "enum-member E.B", "enum-member E.C d"],
    ],
    ["const a = 1;", ["constant a"]],
    ["let a = 1;", ["variable a"]],
    ["var a: string;", ["variable a"]],
    ["declare const a: number;", ["constant a"]],
    ["const a = 1, b = 2;", ["constant a", "constant b"]],
  ])("%s", async (source, expected) => {
    expect(await symbolsOf(source)).toEqual(expected);
  });

  it("miembros de clase", async () => {
    const source = `class A {
  a: string;
  static b = () => 1;
  #c;
  constructor(private d: number, readonly e = 1, public override f?: string, g?: number) {}
  m() {}
  static async *s() {}
  get v() { return 1 }
  set v(value) {}
  [k: string]: unknown;
  static {}
}`;
    expect(await symbolsOf(source)).toEqual([
      "class A",
      "field A.a",
      "field A.b",
      "field A.#c",
      "constructor A.constructor",
      "field A.d",
      "field A.e",
      "field A.f",
      "method A.m",
      "method A.s",
      "property A.v",
      "property A.v",
    ]);
  });

  it("firmas de clase abstracta y declarada", async () => {
    const source = `declare class A { constructor(a: string); m(): void; }
abstract class B { protected abstract m(): void; abstract x: string; }`;
    expect(await symbolsOf(source)).toEqual([
      "class A",
      "constructor A.constructor",
      "method A.m",
      "class B",
      "method B.m",
      "field B.x",
    ]);
  });

  it("miembros de interfaz y de alias de tipo objeto", async () => {
    const source = `interface I { p: string; m(a: number): void; new (a: string): I; get g(): number; set g(v: number); (a: string): void; [k: string]: unknown }
type O = { p: string; m(): void; new (): O };
type U = { a: 1 } | { b: 2 };`;
    expect(await symbolsOf(source)).toEqual([
      "interface I",
      "property I.p",
      "method I.m",
      "constructor I.new",
      "property I.g",
      "property I.g",
      "type-alias O",
      "property O.p",
      "method O.m",
      "constructor O.new",
      "type-alias U",
    ]);
  });

  it("espacios de nombres, módulos y global", async () => {
    const source = `namespace N { export const a = 1; function f() {} }
declare module "my-lib" { export function g(): void; }
declare global { interface Window { x: number } }
module M {}
namespace A.B { const c = 1 }
export declare namespace D { namespace E {} }`;
    expect(await symbolsOf(source)).toEqual([
      "namespace N",
      "constant N.a",
      "function N.f",
      "namespace my-lib",
      "function my-lib.g",
      "namespace global",
      "interface global.Window",
      "property global.Window.x",
      "namespace M",
      "namespace A.B",
      "constant A.B.c",
      "namespace D",
      "namespace D.E",
    ]);
  });

  it("cuelga cada símbolo de quien lo contiene", async () => {
    const result = await extract("namespace N { export class A { m() {} } }");
    const [namespace, cls, method] = result.symbols;
    expect([namespace?.parentId, cls?.parentId, method?.parentId]).toEqual([
      null,
      namespace?.id,
      cls?.id,
    ]);
    expect(result.module.symbolIds).toEqual([namespace?.id]);
    expect(method?.id).toBe("s:a.ts#N.A.m~0");
    expect(method?.moduleId).toBe("m:a.ts");
    expect(method?.language).toBe("typescript");
  });
});

describe("R4: lo que no es un símbolo", () => {
  it.each([
    ["function f() { const a = 1; function g() {} class B {} }", ["function f"]],
    ["if (a) { const b = 1; }\nfor (const x of y) {}\n{ let z = 1 }", []],
    ["const api = { getUser() {}, name: 'x' };", ["constant api"]],
    ["interface I { (a: string): void; [k: string]: unknown }", ["interface I"]],
    ["foo(); a = 1; export {};", []],
  ])("%s", async (source, expected) => {
    expect(await symbolsOf(source)).toEqual(expected);
  });
});

describe("R5: sobrecargas", () => {
  it("cada firma es un símbolo con su n", async () => {
    const source = `function f(a: string): void;
function f(a: number): void;
function f(a: unknown) {}
class A { m(): void; m(a?: number): void {} }`;
    const result = await extract(source);
    expect(result.symbols.map((symbol) => symbol.id)).toEqual([
      "s:a.ts#f~0",
      "s:a.ts#f~1",
      "s:a.ts#f~2",
      "s:a.ts#A~0",
      "s:a.ts#A.m~0",
      "s:a.ts#A.m~1",
    ]);
  });
});

describe("R6: desestructuración y constantes envueltas", () => {
  it("saca una constante por nombre", async () => {
    const source = "const { a, b: c, d = 1, ...e } = x, [f, , g = 2, ...[h]] = y;";
    expect(await symbolsOf(source)).toEqual([
      "constant a",
      "constant c",
      "constant d",
      "constant e",
      "constant f",
      "constant g",
      "constant h",
    ]);
  });

  it("baja por los patrones anidados sin contar las claves", async () => {
    expect(await symbolsOf("let { j: { k }, [l]: m } = z;")).toEqual(["variable k", "variable m"]);
  });

  it.each(["const C = memo(() => null);", "const C = forwardRef(function C() {});"])(
    "%s es constante",
    async (source) => {
      expect(await symbolsOf(source)).toEqual(["constant C"]);
    },
  );
});

describe("R7: nombres", () => {
  it.each([
    ["export default function () {}", ["function default"]],
    ["export default async () => {};", ["function default"]],
    ["export default class {}", ["class default"]],
    ["export default memo(X);", ["constant default"]],
    ["export default { a: 1 };", ["constant default"]],
    ["export default foo;", []],
    ["export default a.b;", []],
  ])("%s", async (source, expected) => {
    expect(await symbolsOf(source)).toEqual(expected);
  });

  it("quita las comillas y deja los calculados como están escritos", async () => {
    const source = `class A { 'a b'() {} "c"() {} [Symbol.iterator]() {} 12() {} }`;
    const result = await extract(source);
    expect(names(result)).toEqual(["A", "A.a b", "A.c", "A.[Symbol.iterator]", "A.12"]);
    expect(textAt(source, find(result, "A.a b").nameSpan)).toBe("a b");
    expect(textAt(source, find(result, "A.[Symbol.iterator]").nameSpan)).toBe("[Symbol.iterator]");
  });

  it("acepta `__proto__` y `constructor` como un nombre más", async () => {
    const source = "const __proto__ = 1, constructor = 2; class toString { valueOf() {} }";
    expect(await symbolsOf(source)).toEqual([
      "constant __proto__",
      "constant constructor",
      "class toString",
      "method toString.valueOf",
    ]);
  });
});

describe("R8: firma", () => {
  it.each([
    [
      "export function f(a: string, b = 1): void { return }",
      "export function f(a: string, b = 1): void",
    ],
    [
      "export async function f<T extends object>(\n  a: T,\n): Promise<T> {}",
      "export async function f<T extends object>( a: T, ): Promise<T>",
    ],
    ["function f(a: string): void;", "function f(a: string): void"],
    ["export default function () {}", "export default function ()"],
    [
      "export const f = async (a: number): Promise<number> => a;",
      "export const f = async (a: number): Promise<number>",
    ],
    ["const f = function () {};", "const f = function ()"],
    [
      "export class A<T> extends B<T> implements C {}",
      "export class A<T> extends B<T> implements C",
    ],
    ["const A = class extends B {};", "const A = class extends B"],
    ["export interface I<T> extends J { a: T }", "export interface I<T> extends J"],
    ["export const enum E { A }", "export const enum E"],
    ["export type O<T> = { a: T };", "export type O<T>"],
    ["type U = string | number;", "type U = string | number"],
    ["export declare namespace A.B {}", "export declare namespace A.B"],
    ['declare module "x";', 'declare module "x"'],
    ["export const a: string = 'secreto';", "export const a: string"],
    ["let a: number;", "let a: number"],
    ["const { a } = x;", "const { a }"],
    ["function /* 1 */ f(/* 2 */ a /* 3 */) // 4\n{}", "function f(a )"],
  ])("%j", async (source, expected) => {
    const result = await extract(source);
    expect(result.symbols[0]?.signature).toBe(expected);
  });

  it("de los miembros, sin decoradores ni valor", async () => {
    const source = `@sealed
export class A {
  @Column({ type: "text" }) readonly name: string = "x";
  @Get("/") async list(@Query() q?: string): Promise<void> {}
  constructor(@Inject() private readonly repo: Repo) {}
}
enum E { B = 2 }`;
    const result = await extract(source);
    expect(result.symbols.map((symbol) => symbol.signature)).toEqual([
      "export class A",
      "readonly name: string",
      "async list(q?: string): Promise<void>",
      "constructor(private readonly repo: Repo)",
      "private readonly repo: Repo",
      "enum E",
      "B = 2",
    ]);
    expect(result.symbols.map((symbol) => symbol.decorators)).toEqual([
      ["@sealed"],
      ['@Column({ type: "text" })'],
      ['@Get("/")'],
      [],
      ["@Inject()"],
      [],
      [],
    ]);
  });

  it("de `const A = @x class {}`", async () => {
    const [symbol] = (await extract("const A = @x class {};")).symbols;
    expect(symbol).toMatchObject({
      kind: "class",
      signature: "const A = class",
      decorators: ["@x"],
    });
  });

  it("de un `set` con el parámetro decorado", async () => {
    const result = await extract("class A { set v(@x() a: string) {} }");
    expect(find(result, "A.v").signature).toBe("set v(a: string)");
  });

  it("de una clase con decoradores y sin `export`", async () => {
    const [symbol] = (await extract("@a @b() class A {}")).symbols;
    expect(symbol).toMatchObject({ signature: "class A", decorators: ["@a", "@b()"] });
    expect(symbol?.span.startOffset).toBe(0);
  });

  it("se recorta a 1.000 caracteres con `…`", async () => {
    const long = `function f(${"abcdefghi, ".repeat(200)}z) {}`;
    const signature = (await extract(long)).symbols[0]?.signature ?? "";
    expect(signature).toHaveLength(1000);
    expect(signature).toBe(`${long.slice(0, 999)}…`);
  });

  it("de 1.000 caracteres justos no se recorta", async () => {
    const exact = `function ${"f".repeat(989)}()`;
    expect((await extract(`${exact} {}`)).symbols[0]?.signature).toBe(exact);
  });
});

describe("R9: parámetros y tipos como texto del código", () => {
  it("parámetros de TypeScript", async () => {
    const source =
      "function f<T, U = string>(this: Window, a: T, b?: U, c = 1, { items, onRemove }: Props = {}, ...rest: number[]): a is T {}";
    const [f] = (await extract(source)).symbols;
    expect(f?.typeParameters).toEqual(["T", "U = string"]);
    expect(f?.callable?.returnType).toEqual({ text: "a is T" });
    expect(f?.callable?.parameters).toEqual([
      { name: "this", type: { text: "Window" }, optional: false, rest: false, defaultValue: null },
      { name: "a", type: { text: "T" }, optional: false, rest: false, defaultValue: null },
      { name: "b", type: { text: "U" }, optional: true, rest: false, defaultValue: null },
      { name: "c", type: null, optional: true, rest: false, defaultValue: "1" },
      {
        name: "{ items, onRemove }",
        type: { text: "Props" },
        optional: true,
        rest: false,
        defaultValue: "{}",
      },
      { name: "rest", type: { text: "number[]" }, optional: false, rest: true, defaultValue: null },
    ]);
  });

  it("parámetros de JavaScript y de una flecha sin paréntesis", async () => {
    const result = await extract("const f = x => x; function g(a, [b], c = 2, ...d) {}", "a.js");
    expect(find(result, "f").callable?.parameters).toEqual([
      { name: "x", type: null, optional: false, rest: false, defaultValue: null },
    ]);
    expect(find(result, "g").callable?.parameters).toEqual([
      { name: "a", type: null, optional: false, rest: false, defaultValue: null },
      { name: "[b]", type: null, optional: false, rest: false, defaultValue: null },
      { name: "c", type: null, optional: true, rest: false, defaultValue: "2" },
      { name: "d", type: null, optional: false, rest: true, defaultValue: null },
    ]);
  });

  it("lo que no está escrito es null, y los contratos de la 1.4 van vacíos", async () => {
    const [f] = (await extract("function f(a) {\n  if (a) throw a;\n}")).symbols;
    expect(f?.callable).toEqual({
      parameters: [{ name: "a", type: null, optional: false, rest: false, defaultValue: null }],
      returnType: null,
      throws: [],
      complexity: 1,
      lineCount: 3,
    });
    expect(f?.valueType).toBeNull();
    expect(f?.doc).toBeNull();
  });

  it("valueType de propiedades, campos, constantes y alias", async () => {
    const source = `const a: Map<string, number> = x;
const b = 1;
type U = string | number;
type O = { a: string };
interface I { p?: boolean; get g(): number; set s(v: Date); }
class A { f: A[] = []; }`;
    const result = await extract(source);
    const types = Object.fromEntries(
      result.symbols.map((symbol) => [symbol.qualifiedName, symbol.valueType?.text ?? null]),
    );
    expect(types).toEqual({
      a: "Map<string, number>",
      b: null,
      U: "string | number",
      O: "{ a: string }",
      "O.a": "string",
      I: null,
      "I.p": "boolean",
      "I.g": "number",
      "I.s": "Date",
      A: null,
      "A.f": "A[]",
    });
    for (const name of ["I.p", "I.g", "A.f", "a"]) expect(find(result, name).callable).toBeNull();
  });

  it("modificadores", async () => {
    const source = `export abstract class A {
  static readonly a = 1;
  protected abstract m(): void;
  public static async *g() {}
  override o() {}
}
async function f() {}
function* g() {}
const h = async () => 1;`;
    const result = await extract(source);
    expect(result.symbols.map((symbol) => [symbol.qualifiedName, symbol.modifiers])).toEqual([
      ["A", ["abstract"]],
      ["A.a", ["static", "readonly"]],
      ["A.m", ["abstract"]],
      ["A.g", ["static", "async", "generator"]],
      ["A.o", ["override"]],
      ["f", ["async"]],
      ["g", ["generator"]],
      ["h", ["async"]],
    ]);
  });
});

describe("R11: visibilidad y exportados", () => {
  it("la escrita, `#` y public; los miembros heredan el exportado", async () => {
    const source = `export class A { a; private b; protected c; public d; #e; }
class B { m() {} }
function f() {}
export function g() {}
const h = 1, i = 2;
export { h };
export default f;`;
    const result = await extract(source);
    expect(
      result.symbols.map((symbol) => [symbol.qualifiedName, symbol.visibility, symbol.exported]),
    ).toEqual([
      ["A", "public", true],
      ["A.a", "public", true],
      ["A.b", "private", false],
      ["A.c", "protected", false],
      ["A.d", "public", true],
      ["A.#e", "private", false],
      ["B", "internal", false],
      ["B.m", "public", false],
      ["f", "public", true],
      ["g", "public", true],
      ["h", "public", true],
      ["i", "internal", false],
    ]);
  });

  it("en un namespace, se exporta lo que lleva `export` dentro de uno exportado", async () => {
    const source = `export namespace N { export class A { m() {} } const b = 1; }
namespace M { export const c = 1; }`;
    const result = await extract(source);
    expect(
      result.symbols.map((symbol) => [symbol.qualifiedName, symbol.visibility, symbol.exported]),
    ).toEqual([
      ["N", "public", true],
      ["N.A", "public", true],
      ["N.A.m", "public", true],
      ["N.b", "internal", false],
      ["M", "internal", false],
      ["M.c", "public", false],
    ]);
  });
});

describe("R12: posiciones", () => {
  it("span incluye decoradores y `export`, no el comentario", async () => {
    const source = "/** d */\n@a\nexport class A {\n  /** e */\n  @b()\n  m() {}\n}\n";
    const result = await extract(source);
    expect(textAt(source, find(result, "A").span).startsWith("@a\nexport class A")).toBe(true);
    expect(textAt(source, find(result, "A.m").span)).toBe("@b()\n  m() {}");
    expect(find(result, "A.m").span).toEqual({
      startLine: 5,
      startColumn: 2,
      endLine: 6,
      endColumn: 8,
      startOffset: source.indexOf("@b"),
      endOffset: source.indexOf("m() {}") + 6,
    });
    expect(textAt(source, find(result, "A.m").nameSpan)).toBe("m");
  });

  it("con BOM, CRLF y emojis", async () => {
    const source = "\uFEFFconst a = '😀', b = 2;\r\n/* 😀 */ export function ñ() {}\r\n";
    const result = await extract(source);
    expect(names(result)).toEqual(["a", "b", "ñ"]);
    for (const symbol of result.symbols) {
      expect(textAt(source, symbol.nameSpan)).toBe(symbol.name);
    }
    expect(find(result, "a").span).toMatchObject({ startLine: 1, startColumn: 1, startOffset: 1 });
    expect(find(result, "ñ").span).toMatchObject({ startLine: 2, startColumn: 9 });
    expect(result.module.lineCount).toBe(2);
  });

  it("de un anónimo, el nombre apunta a `default`", async () => {
    const source = "export default class {}";
    const [symbol] = (await extract(source)).symbols;
    expect(textAt(source, symbol?.nameSpan ?? { startOffset: 0, endOffset: 0 })).toBe("default");
  });
});

describe("el módulo", () => {
  it("lleva la ruta, el nombre y las líneas", async () => {
    const result = await extract("const a = 1;\nconst b = 2", "src/x/cart.test.ts");
    expect(result.module).toMatchObject({
      id: "m:src/x/cart.test.ts",
      path: "src/x/cart.test.ts",
      language: "typescript",
      name: "cart.test",
      namespace: null,
      doc: null,
      lineCount: 2,
    });
    expect([result.imports, result.references, result.endpoints, result.mounts]).toEqual([
      [],
      [],
      [],
      [],
    ]);
  });

  it.each(["", "// a\n/* b */\n", "\uFEFF"])(
    "%j no tiene símbolos ni diagnósticos",
    async (source) => {
      const result = await extract(source);
      expect(result).toMatchObject({ symbols: [], diagnostics: [] });
      expect(result.module).toMatchObject({ symbolIds: [], exports: [], doc: null });
    },
  );

  it("deja de recorrer si se cancela", async () => {
    const result = await extract("const a = 1;", "a.ts", { aborted: true });
    expect(result.symbols).toEqual([]);
  });
});

describe("TSX y JSX", () => {
  it.each(["a.tsx", "a.jsx"])("%s", async (path) => {
    const source = "export function View() { return <ul>{items.map((i) => <li key={i} />)}</ul>; }";
    expect(await symbolsOf(source, path)).toEqual(["function View"]);
  });
});
