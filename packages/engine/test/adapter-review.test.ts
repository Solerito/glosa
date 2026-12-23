// Lo que salió de la primera revisión de la 1.3, un bloque por hallazgo.
import { describe, expect, it } from "vitest";
import { createCodeParser, type ExtractedSymbol, type FileExtraction } from "../src";
import { adapterFor, extract, find, kinds, names } from "./adapter-helpers";
import { MB } from "./adapter-hostile";
import { nodeHost } from "./node-host";

const parser = createCodeParser(nodeHost);

/** Lo que tarda `extract` sola, sin contar el análisis. */
async function timed(source: string, path = "a.ts") {
  const adapter = adapterFor(path);
  const parsed = await parser.parse(
    {
      source,
      grammar: adapter.grammarFor(path),
      timeLimitMs: 60_000,
      signal: { aborted: false },
      now: () => 0,
    },
    (tree) => {
      const start = performance.now();
      const result = adapter.extract({ path, source, tree, signal: { aborted: false } });
      return { result, ms: performance.now() - start };
    },
  );
  if (parsed.status !== "parsed") throw new Error(parsed.status);
  return parsed.value;
}

const list = (count: number, item: (i: number) => string, separator = ",") =>
  Array.from({ length: count }, (_, i) => item(i)).join(separator);

const exportsOf = (result: FileExtraction) =>
  result.module.exports.map(({ name, symbolId, from }) => [name, symbolId ?? from]);

const flags = (result: FileExtraction) =>
  result.symbols.map((symbol) => [symbol.qualifiedName, symbol.exported]);

const summaries = (result: FileExtraction) =>
  Object.fromEntries(
    result.symbols.map((symbol: ExtractedSymbol) => [
      symbol.qualifiedName,
      symbol.doc?.summary ?? null,
    ]),
  );

describe("1. una ristra de `declare` no desborda la pila", () => {
  it.each([3_000, 100_000])("%i seguidos", async (count) => {
    const result = await extract(`${"declare ".repeat(count)}const x: number;`);
    expect(kinds(result)).toEqual(["constant x"]);
  });
});

describe("3. el coste crece como el archivo", () => {
  const names10k = list(9_000, (i) => `a${i}`);

  it.each([
    [
      "un JSDoc, miles de saltos y miles de constantes",
      `/** x */${"\n".repeat(400_000)}${list(10_000, (i) => `const a${i}=1;`, "")}`,
    ],
    [
      "un JSDoc, miles de `//` y un patrón con miles de nombres",
      `/** x */\n${"//\n".repeat(200_000)}const {${names10k}} = x`,
    ],
    [
      "un patrón con miles de nombres y saltos dentro de su valor",
      `const {${names10k}} = f(/**/${"\n".repeat(700_000)}x)`,
    ],
    [
      "miles de comentarios detrás de un patrón",
      `const {${names10k}} = x${"/* */".repeat(150_000)}`,
    ],
  ])(
    "%s",
    async (_name, source) => {
      const { ms } = await timed(source);
      expect(ms).toBeLessThan(4_000);
    },
    60_000,
  );
});

describe("4. lo que no puede dar nada no se recorre", () => {
  it.each(["}", "(", "{", "["])(
    "1 MB de `%s`",
    async (char) => {
      const { result, ms } = await timed(char.repeat(MB));
      expect(result.symbols).toEqual([]);
      expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["syntax-error"]);
      expect(ms).toBeLessThan(1_000);
    },
    30_000,
  );
});

describe("5. R4: lo de dentro de algo sin cerrar no es del módulo", () => {
  it.each([
    ["const f = (a) => {\n const g = 1;", []],
    ['app.get("/", (req, res) => {\n const user = 1;', []],
    ["class A {\n m() {\n const local = 1;", []],
    ["const o = {\n a() {\n const local = 1;", []],
    ["items.forEach(function (x) {\n const y = 1;", []],
    ["const a = 0;\nuseEffect(() => {\n const t = 1;\n", ["constant a"]],
    ["new Promise((resolve) => {\n const p = 1;\n const q = () => {", []],
    ["x = [\n function () {\n const q = 1;", []],
    ["describe('x', () => {\n it('y', () => {\n  const v = 1;\n });\n", []],
    [
      "const f = async () => {\n const g = 1;\n if (g) {\n  const h = 2;\n }\nexport function k() {}",
      ["function k"],
    ],
    ["const f = () => {\n const g = 1;\nexport const h = 2;\nconst i = 3;", ["constant h"]],
  ])("%j", async (source, expected) => {
    expect(kinds(await extract(source))).toEqual(expected);
  });

  it.each([["const a = 1;\n}\nconst b = 2;"], ["const a = 1;\nfoo(;\nconst b = 2;"]])(
    "lo que sí es de primer nivel sigue saliendo: %j",
    async (source) => {
      const found = names(await extract(source));
      expect(found).toContain("a");
      expect(found).toContain("b");
    },
  );

  it("un `import` detrás de algo sin cerrar sigue contando: no puede ser local", async () => {
    const source = "const f = () => {\nimport x from './a';\nexport { x };";
    expect(exportsOf(await extract(source))).toEqual([["x", "./a"]]);
  });

  it("las llaves de un `namespace` no esconden lo suyo", async () => {
    const result = await extract("namespace N { const a = 1; export function f() {} }");
    expect(names(result)).toEqual(["N", "N.a", "N.f"]);
  });
});

describe("6. R18: el JSDoc de una declaración que no sale no es del módulo", () => {
  it.each([
    ["/** Suma. */ export function add(a b) {}", null],
    ["/** Suma. */\nfunction add(a b) {}", null],
    ["/** Suma. */\n// nota\nfunction add() {}", null],
    ["/** Suma. */\n/* nota */\nexport const add = 1;", null],
    ["/** Suma. */\n// nota\nexport default function () {}", null],
    ["/** Suma. */\n// nota\nnamespace N {}", null],
    ["/** Mod. */\n// nota\nimport x from 'y';", "Mod."],
    ["/** Mod. */\n\nexport * from './a';", "Mod."],
    ["/** Mod. */\n// nota\nexport { a };", "Mod."],
    ["/** Mod. */\n// nota\nfoo();", "Mod."],
    ["/** Mod. */\n/** Suma. */\nfunction add() {}", "Mod."],
  ])("%j", async (source, expected) => {
    expect((await extract(source)).module.doc?.summary ?? null).toBe(expected);
  });
});

describe("7. R18: con etiqueta de módulo vale aunque haya código delante", () => {
  it.each(["file", "fileoverview", "module", "packageDocumentation"])("`@%s`", async (tag) => {
    const result = await extract(`const a = 1;\n/** Cosas.\n * @${tag}\n */\nfunction f() {}`);
    expect(result.module.doc?.summary).toBe("Cosas.");
    expect(find(result, "f").doc).toBeNull();
  });

  it("solo si es el primer JSDoc del archivo", async () => {
    const result = await extract("/** Uno. */\nconst a = 1;\n/** @module m */\nfunction f() {}");
    expect(result.module.doc).toBeNull();
    expect(find(result, "f").doc?.tags).toEqual([{ name: "module", text: "m" }]);
  });
});

describe("8. R13: la sangría del JSDoc no deja rastro", () => {
  const lines = [
    "export class A {",
    "  a = 1;",
    "",
    "  @d() m() {}",
    "}",
    "export interface I {",
    "  x?: string;",
    "}",
    "namespace N {",
    "  export const k = 1;",
    "}",
  ];
  const hashes = async (source: string) =>
    (await extract(source)).symbols.map((symbol) => symbol.hashText);

  it.each(["\n", "\r\n"])(
    "con %j y cualquier sangría",
    async (eol) => {
      const base = await hashes(lines.join(eol));
      for (const [at, line] of lines.entries()) {
        if (line === "" || line === "}") continue;
        for (const indent of ["", " ", "       ", "\t\t"]) {
          const comments = [
            `${indent}/** d */`,
            `${indent}/**${eol}${indent}   * d${eol}${indent} */`,
          ];
          for (const comment of comments) {
            const documented = lines.toSpliced(at, 0, comment).join(eol);
            expect(await hashes(documented), `${at} ${JSON.stringify(comment)}`).toEqual(base);
          }
        }
      }
    },
    30_000,
  );

  it("dos seguidos, cada uno con su sangría", async () => {
    const base = await hashes(lines.join("\n"));
    const documented = lines.toSpliced(1, 0, "      /** uno */", "/** dos */").join("\n");
    expect(await hashes(documented)).toEqual(base);
  });
});

describe("9. R11 y R14: se apunta a lo que se ha declarado", () => {
  it.each([
    ["interface Foo {}\nexport const Foo = 1;", [["Foo", "s:a.ts#Foo~1"]], [false, true]],
    ["export interface Foo {}\nexport const Foo = 1;", [["Foo", "s:a.ts#Foo~1"]], [true, true]],
    ["interface Foo {}\nconst Foo = 1;\nexport { Foo };", [["Foo", "s:a.ts#Foo~1"]], [true, true]],
    [
      "type Foo = 1;\nfunction Foo() {}\nexport default Foo;",
      [["default", "s:a.ts#Foo~1"]],
      [true, true],
    ],
    ["interface Foo {}\nexport default class Foo {}", [["default", "s:a.ts#Foo~1"]], [false, true]],
    [
      "function f(a: string): void;\nexport function f(a: any) {}",
      [["f", "s:a.ts#f~0"]],
      [true, true],
    ],
    [
      "export interface A { x: 1 }\nexport interface A { y: 2 }",
      [["A", "s:a.ts#A~0"]],
      [true, true, true, true],
    ],
    ["const b = 1;\nexport function b(x y) {}", [["b", null]], [false]],
  ])("%j", async (source, expected, exported) => {
    const result = await extract(source);
    expect(exportsOf(result)).toEqual(expected);
    expect(result.symbols.map((symbol) => symbol.exported)).toEqual(exported);
  });
});

describe("10. R14: lo que viene de un `require` es como lo importado", () => {
  const load = 'const a = require("./a");\n';

  it.each([
    [`${load}module.exports = { a };`, [["a", "./a"]]],
    [`${load}module.exports = { b: a };`, [["b", "./a"]]],
    [`${load}module.exports = a;`, [["default", "./a"]]],
    [`${load}exports.c = a;`, [["c", "./a"]]],
    [
      'const { x, y: z } = require("./a");\nmodule.exports = { x, z };',
      [
        ["x", "./a"],
        ["z", "./a"],
      ],
    ],
    ['var a = require("./a");\nmodule.exports = a;', [["default", "./a"]]],
  ])("%j", async (source, expected) => {
    const result = await extract(source, "a.js");
    expect(result.module.exports.map(({ name, from }) => [name, from])).toEqual(expected);
    expect(result.module.exports.every((entry) => entry.symbolId === null)).toBe(true);
    expect(result.symbols.length).toBeGreaterThan(0);
    expect(result.symbols.some((symbol) => symbol.exported)).toBe(false);
  });

  it.each([
    "const a = require(name);\nmodule.exports = a;",
    'const a = require("./a").b;\nmodule.exports = a;',
  ])("%j no es un import", async (source) => {
    const result = await extract(source, "a.js");
    expect(exportsOf(result)).toEqual([["default", "s:a.js#a~0"]]);
  });

  it("en TypeScript también", async () => {
    expect(exportsOf(await extract(`${load}export { a };`))).toEqual([["a", "./a"]]);
  });
});

describe("11. R10: el `@type` de un desestructurado no es el de cada nombre", () => {
  it("se quedan sin tipo", async () => {
    const source = `/** @type {Props} */
const { a, b } = load();
/** @type {List} */
const [c] = load();
/** @type {Props} */
const d = load();`;
    const result = await extract(source, "a.js");
    expect(result.symbols.map((symbol) => symbol.valueType?.text ?? null)).toEqual([
      null,
      null,
      null,
      "Props",
    ]);
  });
});

describe("12 y 13. R8: la firma de una flecha", () => {
  it.each([
    ["const e = (() => 1) as Fn;", "a.ts", "const e = ()"],
    ["const e = <Fn>(() => 2);", "a.ts", "const e = ()"],
    [
      "export const load = (async ({ params }) => {}) satisfies PageLoad;",
      "a.ts",
      "export const load = async ({ params })",
    ],
    ["const e = ((\n  x,\n) => x)!;", "a.ts", "const e = ( x, )"],
    ["export default (() => 1) as Fn;", "a.ts", "export default ()"],
    ["exports.a = (() => 1);", "a.js", "exports.a = ()"],
    ["const A = (class {}) as Ctor;", "a.ts", "const A = class"],
    [
      "export const createFilter = (max = 10, ...tags: string[]): Filter => ({});",
      "a.ts",
      "export const createFilter = (max = 10, ...tags: string[]): Filter",
    ],
    ["const f = x => x;", "a.ts", "const f = x =>"],
    ["const f = async id => load(id);", "a.ts", "const f = async id =>"],
    ["export default async () => {};", "a.ts", "export default async ()"],
  ])("%j", async (source, path, expected) => {
    const [symbol] = (await extract(source, path)).symbols;
    expect(symbol?.signature).toBe(expected);
  });
});

describe("14. R17: dentro de un ejemplo solo cortan las etiquetas de JSDoc", () => {
  it("un decorador no abre otra", async () => {
    const source = `/**
 * @example
 * @Injectable()
 * class A {}
 * @returns nada
 */
function f() {}`;
    const { doc } = find(await extract(source), "f");
    expect(doc?.examples).toEqual(["@Injectable()\nclass A {}"]);
    expect(doc?.returns).toBe("nada");
    expect(doc?.tags).toEqual([]);
  });
});

describe("15. lo de un ámbito `declare` se exporta solo", () => {
  it.each([
    [
      "export declare namespace N { const x: number; namespace M { function y(): void } }",
      [
        ["N", true],
        ["N.x", true],
        ["N.M", true],
        ["N.M.y", true],
      ],
    ],
    [
      "export declare namespace N { const x: number; export const y: number }",
      [
        ["N", true],
        ["N.x", true],
        ["N.y", true],
      ],
    ],
    [
      "export declare namespace N { const x: number; export const y: number; export {} }",
      [
        ["N", true],
        ["N.x", false],
        ["N.y", true],
      ],
    ],
    [
      "export declare namespace N { const x: number; export {} }",
      [
        ["N", true],
        ["N.x", false],
      ],
    ],
    [
      "declare namespace N { const x: number }",
      [
        ["N", false],
        ["N.x", false],
      ],
    ],
    [
      "export namespace N { const x = 1 }",
      [
        ["N", true],
        ["N.x", false],
      ],
    ],
  ])("%j", async (source, expected) => {
    expect(flags(await extract(source))).toEqual(expected);
  });

  it("lo exportado así es público", async () => {
    const result = await extract("export declare namespace N { const x: number }");
    expect(find(result, "N.x").visibility).toBe("public");
  });
});

describe("17. R23: un `qualifiedName` largo", () => {
  const long = "x".repeat(600);
  const cut = /^x+…[0-9a-f]{16}$/;

  it("de 500 caracteres cabe entero y de 501 ya no", async () => {
    const fits = "x".repeat(500);
    expect(names(await extract(`const ${fits} = 1;`))).toEqual([fits]);
    const [name = ""] = names(await extract(`const ${fits}y = 1;`));
    expect(name).toHaveLength(500);
    expect(name).toMatch(cut);
  });

  it("dos con el mismo principio son distintos y quitar uno no cambia el otro", async () => {
    const both = await extract(`const ${long}a = 1;\nconst ${long}b = 2;`);
    const alone = await extract(`const ${long}b = 2;`);
    const [first, second] = both.symbols;
    expect(first?.qualifiedName).not.toBe(second?.qualifiedName);
    expect(second?.id).toBe(alone.symbols[0]?.id);
  });

  it("los miembros de un nombre largo también se distinguen", async () => {
    const result = await extract(`class ${long} { a() {} b() {} }`);
    const found = names(result);
    expect(new Set(found).size).toBe(3);
    for (const name of found) {
      expect(name.length).toBeLessThanOrEqual(500);
      expect(name).toMatch(cut);
    }
  });

  it("un miembro que no cabe detrás de su contenedor se recorta", async () => {
    const owner = "x".repeat(490);
    const result = await extract(`class ${owner} { aaaaaaaaaaaaaaa() {} bbbbbbbbbbbbbbb() {} }`);
    const [, a = "", b = ""] = names(result);
    expect(a).toHaveLength(500);
    expect(a).not.toBe(b);
  });

  it("no resume el nombre del contenedor una vez por miembro", async () => {
    const source = `class ${"x".repeat(600_000)} { ${list(9_000, (i) => `m${i}(){}`, "")} }`;
    const { result, ms } = await timed(source);
    expect(result.symbols.length).toBeGreaterThan(1);
    expect(ms).toBeLessThan(5_000);
  }, 60_000);
});

describe("18. R16: comentarios que no son de nadie", () => {
  it.each([
    ["/** @typedef {object} Opts */\nfunction f() {}", { f: null }],
    ["/** @callback Done */\nconst d = 1;", { d: null }],
    ["const x = 1; /** nota de x */\nconst y = 2;", { x: null, y: null }],
    ["class A {\n  a = 1; /** nota */\n  b = 2;\n}", { A: null, "A.a": null, "A.b": null }],
    ["interface I {\n  a: 1; /** nota */\n  b: 2;\n}", { I: null, "I.a": null, "I.b": null }],
    ["enum E {\n  A, /** nota */\n  B,\n}", { E: null, "E.A": null, "E.B": null }],
    ["type T = {\n  a: 1; /** nota */\n  b: 2;\n};", { T: null, "T.a": null, "T.b": null }],
    ["const a = 1, /** nota */\n  b = 2;", { a: null, b: null }],
    ["type A = { a: 1; /** de b */ b: 2 }", { A: null, "A.a": null, "A.b": "de b" }],
    ["const a = 1; /** de b */ const b = 2;", { a: null, b: "de b" }],
    ["export /** de f */\nfunction f() {}", { f: "de f" }],
    ["/* n */ /** de f */\nfunction f() {}", { f: "de f" }],
    ["/** @typedef {x} Y */\n/** Propio. */\nfunction f() {}", { f: "Propio." }],
    ["export /** @typedef {x} Y */ function f() {}", { f: null }],
  ])("%j", async (source, expected) => {
    const result = await extract(source);
    expect(summaries(result)).toEqual(expected);
    expect(result.module.doc).toBeNull();
  });

  it.each([
    "/** @typedef {object} Opts */\nimport x from 'y';",
    "/** @callback Done */\n\nfoo();",
    "import x from 'y'; /** nota */\n\nfoo();",
  ])("%j no es del módulo", async (source) => {
    expect((await extract(source)).module.doc).toBeNull();
  });

  it("un `@typedef` no da tipos en JavaScript", async () => {
    const result = await extract("/** @typedef {Map} M\n * @type {Set} */\nconst a = f();", "a.js");
    expect(result.symbols[0]?.valueType).toBeNull();
  });
});
