// Intentos de romper la 1.4: relaciones inventadas, resolución y configuración hostil.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { link, relations } from "./linking-helpers";
import { indexOf, resolved } from "./resolve-helpers";

const OWN = "export class Own { map() {} find() {} has() {} }";

const calls = async (files: Record<string, string>) =>
  (await relations(files)).filter((line) => line.includes(" calls "));

describe("R8: un método de tipo integrado no sale cuando no se sabe de quién es", () => {
  it("R8: de una constante importada", async () => {
    const found = await calls({
      "own.ts": OWN,
      "c.ts": "export const ITEMS = [1];\nexport const SEEN = new Set<number>();",
      "a.ts":
        'import { ITEMS, SEEN } from "./c";\nexport function f() { ITEMS.map((x) => x); ITEMS.find(Boolean); SEEN.has(1); }',
    });
    expect(found).toEqual([]);
  });

  it("R8: de un campo estático o de algo dentro de una constante importada", async () => {
    const found = await calls({
      "own.ts": OWN,
      "c.ts": "export const cfg = { list: [] };",
      "a.ts":
        'import { cfg } from "./c";\nexport class S { static items: number[] = []; static f() { S.items.map((x) => x); cfg.list.find(Boolean); } }',
    });
    expect(found).toEqual([]);
  });
});

describe("R14: la carpeta de salida que no está se busca en src", () => {
  const manifest = (target: string) => ({
    "p/package.json": { name: "u", exports: { "./x": target } },
  });

  it("R14: propiedad, cada salida lleva a su fuente y no al index", async () => {
    const name = fc.constantFrom("util", "server", "a-b", "ñ");
    const extension = fc.constantFrom("js", "mjs", "cjs");
    await fc.assert(
      fc.property(name, extension, (file, compiled) => {
        const index = indexOf(
          ["p/src/index.ts", `p/src/${file}.ts`],
          manifest(`./dist/${file}.${compiled}`),
        );
        expect(resolved("u/x", "a.ts", index)).toBe(`p/src/${file}.ts`);
      }),
    );
  });

  it("R14: si la fuente tampoco está, no se da por buena el index de src", () => {
    const index = indexOf(["p/src/index.ts"], manifest("./dist/no-existe.js"));
    expect(resolved("u/x", "a.ts", index)).toBe("no");
  });
});

describe("R21: this.f() es exact", () => {
  it("R21: aunque antes la misma función llame al mismo método de otra forma", async () => {
    const found = await calls({
      "a.ts": "export class C { load() {} m(other: C) { other.load(); this.load(); } }",
    });
    expect(found).toEqual(["a.ts#C.m calls a.ts#C.load"]);
  });
});

describe("R6: this como parámetro de TypeScript", () => {
  it("R6: un método que declara otro `this` no llama con seguridad a su clase", async () => {
    const found = await calls({
      "a.ts":
        "export interface Other { run(): void }\nexport class C { run() {} m(this: Other) { this.run(); } }",
    });
    expect(found).not.toContain("a.ts#C.m calls a.ts#C.run");
  });
});

describe("R29: agotar el tope de la resolución", () => {
  it("R29: no da por no encontrado, en silencio, un archivo que está", async () => {
    // 10.000 destinos que se salen del proyecto: cada import de fuera gasta un millón de pasos.
    const paths = { "*": Array.from({ length: 10_000 }, () => "../x"), "@/*": ["./src/*"] };
    const imports = Array.from({ length: 101 }, (_, i) => `import "p${i}";`).join("\n");
    const result = await link({
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths } }),
      "a.ts": imports,
      "src/l.ts": "export const l = 1;",
      "z.ts": 'import "@/l";',
    });
    const warned = result.diagnostics.some(({ code }) => code === "limit-reached");
    const lost = result.diagnostics.some(({ params }) => params.specifier === "@/l");
    expect({ lost, warned }).not.toEqual({ lost: true, warned: false });
  });
});

// Los márgenes son amplios: hoy tardan varias veces más, y bien hechos, unos milisegundos.
describe("R27: configuración enorme que no puede colgar", () => {
  const elapsed = (action: () => void) => {
    const start = performance.now();
    action();
    return performance.now() - start;
  };

  it("R27: un `exports` de 1 MB de condiciones no se recorre en cada import", {
    timeout: 60_000,
  }, () => {
    const conditions = Object.fromEntries(
      Array.from({ length: 100_000 }, (_, i) => [`k${i}`, null]),
    );
    const index = indexOf(["p/src/index.ts"], {
      "p/package.json": { name: "u", exports: { "./*": conditions } },
    });
    // Un archivo puede llevar 10.000.
    const time = elapsed(() => {
      for (let i = 0; i < 60; i += 1) resolved(`u/a${i}`, "a.ts", index);
    });
    expect(time).toBeLessThan(2500);
  });

  it("R27: un alias con 90.000 destinos no se recorre entero en cada import", {
    timeout: 60_000,
  }, () => {
    const targets = Array.from({ length: 90_000 }, () => "aaaaaaaa");
    const index = indexOf(["x.ts"], {
      "tsconfig.json": { compilerOptions: { paths: { "*": targets } } },
    });
    const time = elapsed(() => {
      for (let i = 0; i < 400; i += 1) resolved(`z${i}`, "a.ts", index);
    });
    expect(time).toBeLessThan(2500);
  });
});

describe("código corriente que sí se enlaza", () => {
  it("R7: los parámetros de JavaScript con patrones y valores por defecto tapan el import", async () => {
    const found = await calls({
      "lib.js": "export function save() {}",
      "a.js": [
        'import { save } from "./lib";',
        "export function f(...save) { save(); }",
        "export function g(save = 1) { save(); }",
        "export function h({ x: save = 2, ...rest }) { save(); }",
        "export const i = async save => save();",
      ].join("\n"),
    });
    expect(found).toEqual([]);
  });

  it("R7: una etiqueta no tapa la función que se llama igual", async () => {
    const found = await calls({
      "lib.ts": "export function save() {}",
      "a.ts":
        'import { save } from "./lib";\nexport function f() { save: for (;;) break save; save(); }',
    });
    expect(found).toEqual(["a.ts#f calls lib.ts#save"]);
  });

  it("R18: un barril con `export { default as X }`, `export * as` y `export { x as default }`", async () => {
    const found = await calls({
      "c/Card.ts": "export default function Card() {}\nexport function util() {}",
      "c/index.ts": [
        'export { default as Card } from "./Card";',
        'export * as tools from "./Card";',
        'import { util } from "./Card";',
        "export { util as default };",
      ].join("\n"),
      "a.ts":
        'import run, { Card, tools } from "./c";\nexport function f() { Card(); }\nexport function g() { tools.util(); }\nexport function h() { run(); }',
    });
    expect(found).toEqual([
      "a.ts#f calls c/Card.ts#Card",
      "a.ts#g calls c/Card.ts#util",
      "a.ts#h calls c/Card.ts#util",
    ]);
  });
});
