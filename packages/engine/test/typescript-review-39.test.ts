// Fallos del repaso (3.9) en el adaptador de TypeScript y JavaScript. El número es el de la fila.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { extract, find, names } from "./adapter-helpers";
import { relations } from "./linking-helpers";

describe("fallo 11: marcas de conflicto sin `export`", () => {
  const marks =
    "<<<<<<< HEAD\nconst limit = 10;\n=======\nconst limit = 20;\n>>>>>>> feature/limit\n";
  const around = (before: string, after: string) => `${before}\n\n${marks}\n${after}\n`;

  it.each([
    ["a.ts", "function before(): void {}", "function after(): void {}"],
    ["a.ts", "async function before(a: string) {\n  run();\n}", "const after = () => 1;"],
    ["a.ts", "class before {}", "const after = 2;"],
    ["a.ts", "const before = 1;", "const after = 2;"],
    ["a.js", "function before() {}", "function after() {}"],
    ["a.js", "const before = 1;", "const after = 2;"],
  ])("%s: %s", async (path, before, after) => {
    const result = await extract(around(before, after), path);
    expect(names(result)).toEqual(expect.arrayContaining(["before", "after"]));
    expect(find(result, "before").span.startLine).toBe(1);
    expect(result.diagnostics.map(({ code }) => code)).toContain("syntax-error");
  });
});

describe("fallo 66: `this.f()` en una clase local", () => {
  const OTHER = "class Other { f() {} }\n";

  it.each([
    ["this.f();", "class Local { g() { this.f(); } }"],
    ["this.f() en una flecha", "class Local { g() { return () => this.f(); } }"],
    ["super.f()", "class Local extends Base { g() { super.f(); } }"],
    ["clase sin nombre", "return class extends Base { g() { this.f(); } };"],
  ])("%s", async (_, body) => {
    const found = await relations({ "a.ts": `${OTHER}export function make() { ${body} }` });
    expect(found.filter((line) => line.includes("Other"))).toEqual([]);
  });

  it("lo que cuelga de `this` y el `this` de un objeto siguen buscándose por el nombre", async () => {
    const source = `${OTHER}export function make() { class Local { g() { this.dep.f(); } } }
export function obj() { return { g() { this.f(); } }; }`;
    expect(await relations({ "a.ts": source })).toEqual([
      "a.ts#make calls a.ts#Other.f inferred",
      "a.ts#obj calls a.ts#Other.f inferred",
    ]);
  });
});

describe("fallo 66: lo que una clase local hereda sigue enlazado", () => {
  const BASE = "class Base { f() {} g() {} }\nclass Other { f() {} h() {} }\n";
  const inside = async (body: string) =>
    await relations({ "a.ts": `${BASE}export function make() { ${body} }` });

  it.each(["this.f();", "super.f();"])("`%s`, con su base", async (call) => {
    const found = await inside(`class Local extends Base { run() { ${call} } }`);
    expect(found).toContain("a.ts#make calls a.ts#Base.f");
    expect(found.filter((line) => line.includes("Other"))).toEqual([]);
  });

  it("lo que ella misma define no es lo de la base; con `super`, sí", async () => {
    const own = await inside("class Local extends Base { f() {} run() { this.f(); } }");
    expect(own.filter((line) => line.includes(".f"))).toEqual([]);
    const parent = await inside("class Local extends Base { g() { super.g(); } }");
    expect(parent).toContain("a.ts#make calls a.ts#Base.g");
  });

  it("lo que la base no tiene no se busca en otra clase", async () => {
    const found = await inside("class Local extends Base { run() { this.h(); } }");
    expect(found.filter((line) => line.includes("Other"))).toEqual([]);
  });
});

describe("fallo 67: el decorador de un método de una clase local", () => {
  const complexity = async (source: string, name: string) =>
    find(await extract(source), name).callable?.complexity;

  it.each([
    ["de un método", "class L { @D(a ? 1 : 2) m() {} }"],
    ["de un parámetro", "class L { m(@D(a ? 1 : 2) x) {} }"],
    ["de la clase", "@D(a ? 1 : 2) class L {}"],
  ])("%s cuenta para la función", async (_, body) => {
    expect(await complexity(`function f() { ${body} }`, "f")).toBe(2);
  });

  it("el de un método que es un símbolo no cuenta", async () => {
    expect(await complexity("export class A { @D(a ? 1 : 2) m() {} }", "A.m")).toBe(1);
  });
});

describe("fallo 81: llamadas con tipos", () => {
  const HEAD = `function f() {}
function tag() {}
class A { static f() {} }
`;
  it.each([
    "await f<string>(1);",
    "await A.f<string>(1);",
    "!f<T>();",
    "typeof f<T>();",
    "void f<T>();",
    "-f<T>();",
    "~f<T>();",
    "f!<T>();",
    "const x = [await f<T>()];",
    "!await f<A<B>>();",
    "await f<A<B<C>>>(1);",
    "++f<T>().x;",
  ])("%s", async (line) => {
    const written = `${HEAD}export async function g() { ${line} }`;
    const plain = `${HEAD}export async function g() { ${line.replace(/<[\w<>]+>\(/, "(")} }`;
    const expected = await relations({ "a.ts": plain });
    expect(expected).toHaveLength(1);
    expect(await relations({ "a.ts": written })).toEqual(expected);
  });

  it("entre paréntesis, lo llamado es lo que dé: no `f`", async () => {
    const source = `${HEAD}export async function g() { (await f)(); (!f)(); }`;
    expect(await relations({ "a.ts": source })).toEqual([]);
  });

  it.each([
    "tag<T>`a`;",
    `tag<string>\`a \${1}\`;`,
    "const x = tag<A<B>>`a`;",
    "const x = tag<A<B<C>>>`a`;",
    "const x = tag<T[]>`a`;",
    "const x = tag<{ a: string }>`a`;",
    "const x = await tag<T>`a`;",
  ])("%s", async (line) => {
    const source = `${HEAD}export async function g() { ${line} }`;
    expect(await relations({ "a.ts": source })).toEqual(["a.ts#g calls a.ts#tag"]);
  });

  it("en un método etiquetado", async () => {
    const source = `${HEAD}export function g() { A.f<T>\`a\`; }`;
    expect(await relations({ "a.ts": source })).toEqual(["a.ts#g calls a.ts#A.f"]);
  });

  it("en JavaScript, `a < b > \\`x\\`` es una comparación", async () => {
    const source = `${HEAD}export function g(b) { return tag < b > \`x\`; }`;
    expect(await relations({ "a.js": source })).toEqual([]);
  });
});

describe("fallo 134: comentarios dentro de un tipo", () => {
  const source = `export function f(
  options: {
    // el nombre
    name: string; /** la edad */
    age: number;
  },
  size = /* grande */ 10,
): {
  ok: boolean; // si ha ido bien
} {}
export class A<T extends /* c */ object> {
  box: Map<string, /* c */ number> = new Map();
}
export type Pair = {
  a: string; // primero
};
export const value: /* c */ string = "// no es un comentario";
`;

  it("parámetros, valores por defecto, retorno y tipos salen sin ellos", async () => {
    const result = await extract(source);
    const { callable } = find(result, "f");
    expect(
      callable?.parameters.map(({ type, defaultValue }) => [type?.text, defaultValue]),
    ).toEqual([
      ["{\n    name: string;\n    age: number;\n  }", null],
      [undefined, "10"],
    ]);
    expect(callable?.returnType?.text).toBe("{\n  ok: boolean;\n}");
    expect(find(result, "A").typeParameters).toEqual(["T extends object"]);
    expect(find(result, "A.box").valueType?.text).toBe("Map<string, number>");
    expect(find(result, "Pair").valueType?.text).toBe("{\n  a: string;\n}");
    expect(find(result, "value").valueType?.text).toBe("string");
  });

  it("un `//` de dentro de un texto se queda", async () => {
    const result = await extract('export function f(url = "http://x") {}');
    expect(find(result, "f").callable?.parameters[0]?.defaultValue).toBe('"http://x"');
  });
});

describe("fallo 158: `declare module`", () => {
  it("lo de dentro está exportado", async () => {
    const result = await extract(
      'declare module "x" { export function f(): void; const hidden: number; }',
      "a.d.ts",
    );
    expect(find(result, "x.f")).toMatchObject({ exported: true, visibility: "public" });
    expect(find(result, "x.hidden")).toMatchObject({ exported: true });
  });

  it("`declare global` no cambia", async () => {
    const result = await extract("declare global { function f(): void }", "a.d.ts");
    expect(find(result, "global.f")).toMatchObject({ exported: false, visibility: "public" });
  });

  it("un `namespace` sin exportar tampoco", async () => {
    const result = await extract("declare namespace N { function f(): void }", "a.d.ts");
    expect(find(result, "N.f")).toMatchObject({ exported: false });
  });
});

describe("fallo 11, ronda 1: código válido con líneas que parecen marcas se lee entero", () => {
  const label = fc
    .array(
      fc.constantFrom(
        "HEAD",
        " ",
        "`",
        "'",
        '"',
        ["$", "{x}"].join(""),
        "{",
        "}",
        "<p>",
        "/*",
        "*/",
        "\\",
        "(a)",
      ),
      {
        maxLength: 5,
      },
    )
    .map((parts) => parts.join(""));
  const mark = fc.constantFrom("<<<<<<<", "=======", "|||||||", ">>>>>>>");
  const line = fc.tuple(mark, label).map(([sign, text]) => `${sign} ${text}`);
  /** Cada bloque es código válido con marcas dentro: la última puede cerrar lo que las guarda. */
  const inside = (without: RegExp) =>
    fc.array(
      line.filter((text) => !without.test(text)),
      { maxLength: 4 },
    );
  const block = fc.oneof(
    fc
      .tuple(
        inside(/`|\$\{|\\$/),
        line.filter((text) => !/`|\$\{|\\$/.test(text)),
      )
      .map(([lines, last]) => `export const t = \`\n<<<<<<< HEAD\n${lines.join("\n")}\n${last}\`;`),
    fc
      .tuple(
        inside(/\*\//),
        line.filter((text) => !/\*\//.test(text)),
      )
      .map(([lines, last]) => `/*\n<<<<<<< HEAD\n${lines.join("\n")}\n${last} */`),
    line.map((text) => {
      const safe = text.replace(/["\\]/g, "");
      return `export const s = "a\\\n<<<<<<< HEAD\\\n${safe}";`;
    }),
  );

  it("propiedad: ni faltan funciones ni hay errores", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(block, { minLength: 1, maxLength: 3 }), async (blocks) => {
        const source = blocks
          .map(
            (text, i) =>
              `${text.replace(/const [ts] =/, `const v${i} =`)}\nexport function f${i}() {}\n`,
          )
          .join("");
        const result = await extract(source);
        expect(result.diagnostics).toEqual([]);
        expect(names(result).filter((name) => name.startsWith("f"))).toEqual(
          blocks.map((_, i) => `f${i}`),
        );
      }),
      { numRuns: 200 },
    );
  });
});

describe("fallo 66, ronda 1: lo asignado en la clase local también es suyo", () => {
  const BASE = "class Base { f() {} }\n";

  it.each([
    ["una asignación a `this`", "constructor() { super(); this.f = () => 1; } g() { this.f(); }"],
    [
      "una propiedad del constructor",
      "constructor(private f: () => void) { super(); } g() { this.f(); }",
    ],
    ["asignada en otro método", "init() { this.f = other; } g() { this.f(); }"],
  ])("%s no es lo de la base", async (_, members) => {
    const source = `${BASE}export function make() { class L extends Base { ${members} } }`;
    const found = await relations({ "a.ts": source });
    expect(found.filter((line) => line.includes("Base.f"))).toEqual([]);
  });
});

describe("fallo 134, ronda 1: quitar un comentario no junta lo de sus lados", () => {
  it.each([
    ["1 -/*x*/-1", "1 - -1"],
    ["1 - /*x*/-1", "1 - -1"],
    ["a /*x*/-1", "a-1"],
    ["+/*x*/+b", "+ +b"],
    ["g(a /*x*/)", "g(a)"],
    ["g/*x*/(a)", "g(a)"],
    ["[/*x*/ a]", "[ a]"],
  ])("`%s` da `%s`", async (written, expected) => {
    const result = await extract(`export function h(p = ${written}) {}`);
    expect(find(result, "h").callable?.parameters[0]?.defaultValue).toBe(expected);
  });
});

describe("fallo 111, ronda 1: los alias que no son enrutadores no llenan el tope", () => {
  it("1.001 alias de algo importado no avisan", async () => {
    const many = Array.from({ length: 1001 }, (_, i) => `export const a${i} = base;`).join("\n");
    const result = await extract(`import { base } from "./b";\n${many}`);
    expect(result.diagnostics).toEqual([]);
  });
});

describe("fallo 81, ronda 1: un comentario entre los tipos de la etiqueta", () => {
  const HEAD = "function tag() {}\n";

  it.each(["tag</* c */ T>`a`;", "tag<T /* > */>`a`;"])("`%s`", async (line) => {
    const found = await relations({ "a.ts": `${HEAD}export function g() { ${line} }` });
    expect(found).toEqual(["a.ts#g calls a.ts#tag"]);
  });
});

describe("fallo 81, ronda 1: un `>` delante de una plantilla que no es una etiqueta", () => {
  const HEAD = "function f(n: number) { return n; }\nfunction tag() {}\n";

  it.each([
    "if (f(n) > `a`) {}",
    "const x = n < 1 && f(n) > `a`;",
    "const x = (n) => `a`;",
    "const s = `<tag>`;",
    "// tag<T>`a`\n",
    "const s = 'tag<T>`a`';",
  ])("`%s`", async (line) => {
    const found = await relations({ "a.ts": `${HEAD}export function g(n: number) { ${line} }` });
    expect(found.filter((relation) => relation.includes("calls a.ts#tag"))).toEqual([]);
  });
});
