// R26 a R29 de la 1.4: orden, código roto y topes del enlazador.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type ExtractedEndpoint,
  type ExtractedSymbol,
  type FileExtraction,
  type LinkInput,
  languageAdapters,
  linkProject,
  moduleId,
  type RawImport,
  type RawReference,
  symbolId,
} from "../src";
import { extract } from "./adapter-helpers";
import { isStorable, link, prepare, relationLine } from "./linking-helpers";

const span = {
  startLine: 1,
  startColumn: 0,
  endLine: 1,
  endColumn: 0,
  startOffset: 0,
  endOffset: 0,
};

const PROJECT = {
  "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}',
  "p/package.json": '{"name":"p"}',
  "q/package.json": '{"name":"p"}',
  "p/index.ts": "export class P { save() {} static f() {} }",
  "q/index.ts": "export class P { save() {} }",
  "src/a.ts":
    'import { P } from "p"; import { b } from "@/b"; export class A extends P { m() { b(); this.save(); x().save(); } }',
  "src/b.ts": 'export * from "./c"; export * from "./d"; import "./falta";',
  "src/c.ts": 'import { A } from "./a"; export function b() { new A(); }',
  "src/d.ts":
    'import { A } from "./a"; export function b() { A.f(); } export class D extends A { save() {} }',
};

const endpointOf = (
  path: string,
  startOffset: number,
  handler: ExtractedEndpoint["handler"],
): ExtractedEndpoint => ({
  method: "GET",
  path: "/x",
  rawPath: "/x",
  framework: "express",
  handlerId: null,
  confidence: "exact",
  at: { path, span: { ...span, startOffset, endOffset: startOffset + 1 } },
  router: null,
  handler,
});

describe("R26: el orden de los archivos no importa", () => {
  it("barajados, sale lo mismo, también en los endpoints", async () => {
    const input = await prepare(PROJECT);
    const none = { kind: "none" } as const;
    input.extractions = input.extractions.map((extraction) => {
      const { path } = extraction.module;
      const inside = (extraction.symbols.at(-1)?.span.startOffset ?? 0) + 1;
      const endpoints = [
        endpointOf(path, 0, { name: "b", receiver: none }),
        endpointOf(path, 0, { name: "f", receiver: { kind: "name", name: "A" } }),
        endpointOf(path, inside, { name: "save", receiver: { kind: "self" } }),
        endpointOf(path, 0, { name: "save", receiver: { kind: "expression" } }),
      ];
      return { ...extraction, endpoints };
    });
    const expected = linkProject(input);
    // Dos paquetes con `save`, dos `b`: solo es segura la de cada uno en su sitio.
    expect(expected.endpoints.filter(({ handlerId }) => handlerId !== null).length).toBeGreaterThan(
      3,
    );
    expect(expected.relations.length).toBeGreaterThan(8);
    const order = <T>(items: readonly T[]) =>
      fc.shuffledSubarray([...items], { minLength: items.length, maxLength: items.length });
    await fc.assert(
      fc.property(
        order(input.extractions),
        order(input.files),
        order([...input.configs]),
        order(input.adapters),
        (extractions, files, configs, adapters) => {
          const shuffled = { extractions, files, configs: new Map(configs), adapters };
          expect(linkProject(shuffled)).toEqual(expected);
        },
      ),
      { numRuns: 100 },
    );
  });
});

const FRAGMENTS = [
  "export * from './a';",
  "export * from './b';",
  "export * as n from './c';",
  "export { f, default as g } from './b';",
  "export { default } from './c';",
  "import d, { f, A, n } from './a';",
  "import * as all from './b';",
  "export { f, A, all };",
  "export function f() { g(); this.f(); }",
  "export class A extends all.A { m() { super.m(); this.f(); f(); } static f() {} }",
  "class B extends n.A implements B { m() { d.m(); all.n.f(); } }",
  "export default class extends A {}",
  "export default d;",
  "const c = require('./c'); module.exports = c;",
  "x().m(); A.f(); n.f(); all(); d();",
  "namespace N { export namespace n { f(); } }",
  "interface A extends B, A {}",
  "{",
  "}",
  "<<<<<<< HEAD",
];

describe("R27: código en círculo y roto", () => {
  it("nada lanza y todo lo enlazado se puede guardar", async () => {
    const file = fc.array(fc.constantFrom(...FRAGMENTS), { maxLength: 8 });
    await fc.assert(
      fc.asyncProperty(file, file, file, fc.nat(3), async (a, b, c, missing) => {
        const input = await prepare({
          "a.ts": a.join("\n"),
          "b.ts": b.join("\n"),
          "c.js": c.join("\n"),
        });
        const present = input.extractions.filter((_, at) => at !== missing);
        const partial = { ...input, extractions: present };
        expect(isStorable(partial, linkProject(partial))).toBe(true);
      }),
      { numRuns: 200 },
    );
  }, 60_000);

  it("sin el adaptador de un lenguaje, sus imports no se resuelven y nada lanza", async () => {
    const input = await prepare(PROJECT);
    expect(linkProject({ ...input, adapters: [] }).diagnostics).toEqual([]);
  });
});

/** Una extracción hecha a mano: a miles, analizarlas de verdad tardaría demasiado. */
function handmade(
  template: FileExtraction,
  path: string,
  change: {
    imports?: RawImport[];
    references?: RawReference[];
    symbols?: ExtractedSymbol[];
    exports?: FileExtraction["module"]["exports"];
    endpoints?: ExtractedEndpoint[];
  },
): FileExtraction {
  const symbols = change.symbols ?? [];
  return {
    ...template,
    ...change,
    symbols,
    module: {
      ...template.module,
      id: moduleId(path),
      path,
      symbolIds: symbols.filter(({ parentId }) => parentId === null).map(({ id }) => id),
      exports: change.exports ?? [],
    },
  };
}

const input = (extractions: FileExtraction[]): LinkInput => ({
  extractions,
  adapters: languageAdapters,
  files: extractions.map(({ module }) => module.path),
  configs: new Map(),
});

const limits = (result: { diagnostics: { params: object }[] }) =>
  result.diagnostics.map(({ params }) => params);

const symbolOf = (
  template: FileExtraction,
  path: string,
  name: string,
  change: Partial<ExtractedSymbol> = {},
): ExtractedSymbol => ({
  ...(template.symbols[0] as ExtractedSymbol),
  id: symbolId(path, name, 0),
  moduleId: moduleId(path),
  parentId: null,
  name,
  qualifiedName: name,
  ...change,
});

const starImport = (specifier: string): RawImport => ({
  specifier,
  kind: "reexport",
  typeOnly: false,
  names: [{ imported: "*", local: "*" }],
  span,
});

describe("R29: topes del proyecto", () => {
  it("300.000 relaciones caben y una más no, con un aviso", async () => {
    const template = await extract("function f() {}");
    const build = (extra: number) => {
      const names = Array.from({ length: 1_000 }, (_, i) => `f${i}`);
      const symbols = names.map((name) => symbolOf(template, "a.ts", name));
      // 300 archivos que llaman a las mismas 1.000 funciones, quitando el import de cada uno.
      const files = Array.from({ length: 300 }, (_, i) => {
        const count = i === 0 ? 999 + extra : 999;
        return handmade(template, `b${i}.ts`, {
          imports: [
            {
              specifier: "./a",
              kind: "static",
              typeOnly: false,
              names: names.map((name) => ({ imported: name, local: name })),
              span,
            },
          ],
          references: names.slice(0, count).map((name) => ({
            kind: "calls",
            from: moduleId(`b${i}.ts`),
            name,
            span,
            receiver: { kind: "none" },
            builtinName: false,
          })),
        });
      });
      const exports = symbols.map(({ id, name }) => ({ name, symbolId: id, from: null }));
      return input([handmade(template, "a.ts", { symbols, exports }), ...files]);
    };
    const fits = linkProject(build(0));
    expect([fits.relations.length, fits.diagnostics]).toEqual([300_000, []]);
    const over = linkProject(build(1));
    expect(over.relations).toHaveLength(300_000);
    expect(over.diagnostics).toEqual([
      { severity: "warning", code: "limit-reached", params: { limit: "relations" }, at: null },
    ]);
  }, 30_000);

  it("miles de `export *` cruzados y de nombres: corta en segundos y avisa", async () => {
    const template = await extract("function f() {}");
    const count = 500;
    const files = Array.from({ length: count }, (_, i) => {
      const path = `a${i}.ts`;
      const names = Array.from({ length: 200 }, (_, n) => ({ imported: `n${n}`, local: `l${n}` }));
      return handmade(template, path, {
        imports: [
          ...Array.from({ length: count }, (_, to) => starImport(`./a${to}`)),
          { specifier: `./a${i}`, kind: "static", typeOnly: false, names, span },
        ],
        references: names.map(({ local }) => ({
          kind: "calls",
          from: moduleId(path),
          name: local,
          span,
          receiver: { kind: "none" },
          builtinName: false,
        })),
        exports: Array.from({ length: count }, (_, to) => ({
          name: "*",
          symbolId: null,
          from: `./a${to}`,
        })),
      });
    });
    const start = performance.now();
    const result = linkProject(input(files));
    expect(performance.now() - start).toBeLessThan(20_000);
    expect(limits(result)).toEqual([{ limit: "link-steps" }]);
    // Los imports van antes, y salen.
    expect(result.relations).toHaveLength(250_000);
  }, 60_000);

  const imported = (specifier: string): RawImport => ({
    specifier,
    kind: "static",
    typeOnly: false,
    names: [],
    span,
  });

  it("10.000 imports sin encontrar caben y uno más no, con un aviso", async () => {
    const template = await extract("");
    const build = (count: number) =>
      input(
        [0, 1].map((file) =>
          handmade(template, `a${file}.ts`, {
            imports: Array.from({ length: file === 0 ? 5_000 : count - 5_000 }, (_, i) =>
              imported(`./falta${i}`),
            ),
          }),
        ),
      );
    const fits = linkProject(build(10_000)).diagnostics;
    expect([fits.length, fits.every(({ code }) => code === "unresolved-import")]).toEqual([
      10_000,
      true,
    ]);
    const over = linkProject(build(10_001)).diagnostics;
    expect(over).toHaveLength(10_001);
    expect(over.at(-1)).toEqual({
      severity: "warning",
      code: "limit-reached",
      params: { limit: "unresolved-imports" },
      at: null,
    });
  }, 30_000);

  it("si el adaptador agota su tope, un solo aviso y nada de no encontrado", async () => {
    const files = await prepare({
      "a.ts":
        'import { f } from "x"; import "y"; import { g } from "./b"; f(); g(); class A extends f {}',
      "b.ts": 'export function g() {} export * from "x"; export { h } from "x";',
    });
    const [adapter] = files.adapters.filter(({ id }) => id === "typescript");
    if (!adapter) throw new Error("sin adaptador");
    const adapters = [
      {
        id: adapter.id,
        resolveImport: (...args: Parameters<typeof adapter.resolveImport>) =>
          args[0].startsWith(".")
            ? adapter.resolveImport(...args)
            : ({ kind: "exhausted" } as const),
      },
    ];
    const result = linkProject({ ...files, adapters });
    expect(result.relations.map(relationLine)).toEqual(["a.ts imports b.ts", "a.ts calls b.ts#g"]);
    expect(result.diagnostics).toEqual([
      { severity: "warning", code: "limit-reached", params: { limit: "link-steps" }, at: null },
    ]);
  });

  it("agotados los pasos, no sigue preguntando al adaptador", async () => {
    const template = await extract("");
    const targets = Array.from({ length: 10_000 }, (_, i) => handmade(template, `b${i}.ts`, {}));
    const ids = targets.map(({ module }) => module.id);
    const files = ["a.ts", "c.ts"].map((path) =>
      handmade(template, path, {
        imports: Array.from({ length: 1_000 }, (_, i) => imported(`x${i}`)),
      }),
    );
    let asked = 0;
    const resolveImport = () => {
      asked += 1;
      return { kind: "modules", ids } as const;
    };
    const adapters = languageAdapters.map(({ id }) => ({
      id,
      resolveImport: () => ({ ...resolveImport(), ids }),
    }));
    const result = linkProject({ ...input([...files, ...targets]), adapters });
    expect(asked).toBeLessThan(500);
    expect(limits(result)).toEqual([{ limit: "link-steps" }]);
  }, 30_000);

  it("los pasos cuentan el largo de las rutas", async () => {
    const template = await extract("");
    const files = Array.from({ length: 30 }, (_, file) =>
      handmade(template, `${"a/".repeat(500)}${file}.ts`, {
        imports: Array.from({ length: 10_000 }, (_, i) => imported(`./${i}`)),
      }),
    );
    let asked = 0;
    const resolveImport = () => {
      asked += 1;
      return { kind: "external", packageName: "x" } as const;
    };
    const adapters = languageAdapters.map(({ id }) => ({ id, resolveImport }));
    const result = linkProject({ ...input(files), adapters });
    // Buscar cada uno son 26 rutas de 1.000 caracteres.
    expect(asked).toBeLessThan(75_000);
    expect(limits(result)).toEqual([{ limit: "link-steps" }]);
  }, 60_000);

  it("el doble de un proyecto grande, con rutas normales, no agota ningún tope", async () => {
    const template = await extract("");
    const folder = (i: number) => `packages/feature-${i % 100}/src/components/some-module-${i}`;
    const files = Array.from({ length: 10_000 }, (_, file) =>
      handmade(template, `${folder(file)}/component-${file}.ts`, {
        imports: [
          ...Array.from({ length: 10 }, (_, i) => {
            const to = (file + i) % 10_000;
            return imported(`@/${folder(to).slice(9)}/component-${to}`);
          }),
          ...Array.from({ length: 10 }, (_, i) => imported(`some-package-${file}-${i}/deep/path`)),
        ],
      }),
    );
    const paths = { "@/*": ["./packages/*"] };
    const configs = new Map([
      ["tsconfig.json", JSON.stringify({ compilerOptions: { baseUrl: ".", paths } })],
    ]);
    const result = linkProject({ ...input(files), configs });
    expect([result.relations.length, result.diagnostics]).toEqual([200_000, []]);
  }, 120_000);

  it("los endpoints van los últimos: no dejan a nadie sin sus llamadas", async () => {
    const template = await extract("function f() {}");
    const symbols = Array.from({ length: 10_000 }, (_, i) => symbolOf(template, "a.ts", `f${i}`));
    const endpoints = Array.from({ length: 5_100 }, () =>
      endpointOf("a.ts", 0, { name: "f1", receiver: { kind: "none" } }),
    );
    const references: RawReference[] = [
      {
        kind: "calls",
        from: moduleId("a.ts"),
        name: "f0",
        span,
        receiver: { kind: "none" },
        builtinName: false,
      },
    ];
    const result = linkProject(
      input([handmade(template, "a.ts", { symbols, endpoints, references })]),
    );
    expect(result.relations.map(relationLine)).toEqual(["a.ts calls a.ts#f0"]);
    expect(limits(result)).toEqual([{ limit: "link-steps" }]);
  }, 30_000);

  it("una cadena de herencia de 10.000 clases termina", async () => {
    const template = await extract("class A {}");
    const path = "a.ts";
    const names = Array.from({ length: 10_000 }, (_, i) => `C${i}`);
    const symbols = names.map((name) => symbolOf(template, path, name));
    const references: RawReference[] = names.slice(1).map((name, i) => ({
      kind: "extends",
      from: symbolId(path, `C${i}`, 0),
      name,
      span,
      receiver: { kind: "none" },
      builtinName: false,
    }));
    for (let i = 0; i < 100; i += 1) {
      const from = symbolId(path, "C0", 0);
      references.push({
        kind: "calls",
        from,
        name: `m${i}`,
        span,
        receiver: { kind: "self" },
        builtinName: false,
      });
    }
    const result = linkProject(input([handmade(template, path, { symbols, references })]));
    expect(result.relations).toHaveLength(9_999);
    expect(result.diagnostics).toEqual([]);
  }, 30_000);

  it("una cadena de 20.000 reexportaciones no desborda la pila", async () => {
    const template = await extract("function f() {}");
    const count = 20_000;
    const files = Array.from({ length: count }, (_, i) =>
      handmade(template, `a${i}.ts`, {
        imports: [starImport(`./a${i + 1}`)],
        exports: [{ name: "*", symbolId: null, from: `./a${i + 1}` }],
      }),
    );
    files.push(await extract("export function f() {}", `a${count}.ts`));
    files.push(await extract('import { f } from "./a0"; f();', "z.ts"));
    const result = linkProject(input(files));
    expect(result.relations.filter(({ kind }) => kind === "calls").map(relationLine)).toEqual([
      `z.ts calls a${count}.ts#f`,
    ]);
  }, 30_000);
});

describe("R27: formas de multiplicar el trabajo", () => {
  const seconds = async (run: () => unknown) => {
    const start = performance.now();
    await run();
    return (performance.now() - start) / 1_000;
  };

  it("miles de sobrecargas llamadas miles de veces", async () => {
    const template = await extract("function f() {}");
    const files = Array.from({ length: 20 }, (_, file) => {
      const path = `a${file}.ts`;
      const symbols = Array.from({ length: 10_000 }, (_, i) =>
        symbolOf(template, path, "f", { id: symbolId(path, "f", i), kind: "function" }),
      );
      const references: RawReference[] = symbols.map(({ id: from }) => ({
        kind: "calls",
        from,
        name: "f",
        span,
        receiver: { kind: "none" },
        builtinName: false,
      }));
      return handmade(template, path, { symbols, references });
    });
    expect(await seconds(() => linkProject(input(files)))).toBeLessThan(5);
  }, 60_000);

  it("miles de métodos que se llaman igual en la misma clase", async () => {
    const template = await extract("class A { f() {} }");
    const files = Array.from({ length: 20 }, (_, file) => {
      const path = `a${file}.ts`;
      const owner = symbolOf(template, path, "A");
      const methods = Array.from({ length: 9_999 }, (_, i) =>
        symbolOf(template, path, "f", {
          id: symbolId(path, "A.f", i),
          parentId: owner.id,
          kind: "method",
          modifiers: [],
        }),
      );
      const references: RawReference[] = methods.map(({ id: from }) => ({
        kind: "calls",
        from,
        name: "f",
        span,
        receiver: { kind: "self" },
        builtinName: false,
      }));
      return handmade(template, path, { symbols: [owner, ...methods], references });
    });
    expect(await seconds(() => linkProject(input(files)))).toBeLessThan(5);
  }, 60_000);

  it("un receptor con cientos de miles de tramos", async () => {
    const path = "b.".repeat(400_000);
    const files = await prepare({
      "a.ts": `import a from "ext"; class A extends a.${path}C {} a.${path}f();`,
    });
    expect(await seconds(() => linkProject(files))).toBeLessThan(5);
  }, 60_000);

  it("miles de reexportaciones del mismo nombre", async () => {
    const template = await extract("const a = 1;");
    const specifiers = Array.from({ length: 10_000 }, (_, i) => `ext${i}`);
    const file = handmade(template, "a.ts", {
      imports: specifiers.map((specifier) => ({
        specifier,
        kind: "reexport",
        typeOnly: false,
        names: [{ imported: "x", local: "x" }],
        span,
      })),
      exports: specifiers.map((from) => ({ name: "x", symbolId: null, from })),
    });
    const files = [
      file,
      ...Array.from({ length: 200 }, (_, i) => ({
        ...file,
        module: { ...file.module, id: moduleId(`b${i}.ts`), path: `b${i}.ts` },
      })),
    ];
    expect(await seconds(() => linkProject(input(files)))).toBeLessThan(20);
  }, 60_000);
});

describe("con un proyecto de verdad", () => {
  it("el de la prueba del orden, escrito a mano", async () => {
    expect((await link(PROJECT)).relations.map(relationLine)).toEqual([
      "src/a.ts imports p/index.ts|q/index.ts ambiguous",
      "src/a.ts imports src/b.ts",
      "src/b.ts imports src/c.ts",
      "src/b.ts imports src/d.ts",
      "src/c.ts imports src/a.ts",
      "src/d.ts imports src/a.ts",
      "src/a.ts#A extends p/index.ts#P|q/index.ts#P ambiguous",
      "src/a.ts#A.m calls src/c.ts#b|src/d.ts#b ambiguous",
      "src/a.ts#A.m calls p/index.ts#P.save|q/index.ts#P.save ambiguous",
      "src/a.ts#A.m calls p/index.ts#P.save|q/index.ts#P.save|src/d.ts#D.save ambiguous",
      "src/c.ts#b instantiates src/a.ts#A",
      "src/d.ts#b calls p/index.ts#P.f",
      "src/d.ts#D extends src/a.ts#A",
    ]);
  });
});
