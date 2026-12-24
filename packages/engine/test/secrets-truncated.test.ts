// Una clave a caballo de un tope de recorte no sale a medias (R10 de la 1.6).
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";

// Por trozos: así este archivo no lleva ninguna clave.
const KEY = ["ghp", "_", "a1B2c3D4e5".repeat(4)].join("");
const PASSWORD = ["S3cr", "etPassw0rd"].join("");
const URL_WITH_PASSWORD = `${"postgres"}://admin:${PASSWORD}@db`;
const x = (length: number) => "x".repeat(length);

/** Cada caso se repite moviendo el corte: cae dentro de la clave en varios sitios. */
const CASES: [string, (shift: number) => string][] = [
  ["firma de función", (n) => `export function f(a: "${x(930 + n)}", t = "${KEY}") {}`],
  ["firma de variable", (n) => `export const v: "${x(940 + n)}" | "${KEY}" = null;`],
  [
    "ruta de endpoint",
    (n) =>
      `import express from "express";\nconst app = express();\napp.get("/${x(470 + n)}/${KEY}", () => {});`,
  ],
  ["nombre completo", (n) => `export class C {\n  "${x(470 + n)} ${KEY}"() {}\n}`],
  ["import sin resolver", (n) => `import a from "./${x(170 + n)}/${KEY}";`],
  ["paquete externo", (n) => `import a from "${x(170 + n)}?${KEY}";`],
  [
    "contraseña de una URL, antes de la arroba",
    (n) => `export function g(a: "${x(950 + n)} ${URL_WITH_PASSWORD}") {}`,
  ],
];

describe("claves a caballo de un recorte", () => {
  it.each(CASES)("%s", async (_name, source) => {
    for (const shift of [0, 7, 14, 21]) {
      const project = await analyze({ "a.ts": source(shift) });
      const shown = [JSON.stringify(project.model), ...pages(project).values()].join("\n");
      expect(shown).not.toContain(KEY.slice(0, 7));
      expect(shown).not.toContain(KEY.slice(4, 10));
      expect(shown).not.toContain(PASSWORD.slice(0, 5));
      // Ni la marca interna ni los identificadores llegan a lo exportado.
      for (const page of pages(project).values()) expect(page).not.toMatch(/ꙮ|[sm]:a\.ts/);
    }
  });

  it("una clave privada sin cerrar no se lleva el resto del código", async () => {
    const begin = `${"-".repeat(5)}BEGIN ${"PRIVATE"} KEY${"-".repeat(5)}`;
    const source = [
      "/**",
      ` * ${begin}`,
      ` * ${"MIIEvQ1b".repeat(8)}`,
      " */",
      "export function f() {",
      "  return 1;",
      "}",
      "export const g = 2;",
    ].join("\n");
    const { model } = await analyze({ "a.ts": source });
    expect(model.symbols.map(({ name }) => name)).toEqual(["f", "g"]);
    expect(model.files[0]?.status).toEqual({ kind: "analyzed" });
    expect(JSON.stringify(model)).not.toContain("MIIEvQ1b");
  });

  it("una clave junto a una barra escapada no rompe la cadena", async () => {
    const source = `export const c = "Server=a;Password=abc123\\";";\nexport const d = 1;`;
    const { model } = await analyze({ "a.ts": source });
    expect(model.files[0]?.status).toEqual({ kind: "analyzed" });
    expect(model.symbols.map(({ name }) => name)).toEqual(["c", "d"]);
  });

  it("R11: las rutas de más de una prueba no dan aviso", async () => {
    const routes = Array.from({ length: 3000 }, (_, i) => `app.get("/r${i}", () => {});`);
    const source = [`import express from "express";`, "const app = express();", ...routes];
    const { model } = await analyze({ "a.test.ts": source.join("\n"), "b.ts": "export {};" });
    expect(model.diagnostics).toEqual([]);
    expect(model.files.find(({ path }) => path === "a.test.ts")?.status).toEqual({
      kind: "analyzed",
    });
  });
});
