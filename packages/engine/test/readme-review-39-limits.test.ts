// Límites de los fallos 30, 62 y 72 de la 3.9: el README no afirma nada falso de un archivo.
import { describe, expect, it } from "vitest";
import type { ReadmeSectionId } from "../src";
import { analyze } from "./analyze-helpers";
import { sectionOf } from "./readme-helpers";

const CODE = { "src/a.ts": "export const a = 1;\n" };
const pendingOf = async (files: Record<string, string>, id: ReadmeSectionId) =>
  sectionOf((await analyze({ ...CODE, ...files })).model, id).pending.join("\n");

describe("fallo 30: no se dice que se ha mirado en lo que no se ha mirado", () => {
  it.each(["src/license.ts", "docs/LICENSE"])("fallo 30: solo hay `%s`", async (path) => {
    const text = await pendingOf({ [path]: "x\n" }, "license");
    expect(text).not.toContain("Se ha mirado en LICENSE*");
  });
});

describe("fallo 72: un manifiesto sin leer no sale como mirado", () => {
  const manifest = JSON.stringify({ scripts: { test: "jest" }, devDependencies: { jest: "1" } });
  it("fallo 72: en `dist/`, que no se lee", async () => {
    const text = await pendingOf({ "dist/package.json": manifest }, "tests");
    expect(text).not.toContain("Se ha mirado en package.json");
  });

  it("fallo 72: de 300 KB, por encima del tope de los manifiestos", async () => {
    const big = `${manifest}${" ".repeat(300_000)}`;
    const text = await pendingOf({ "package.json": big }, "tests");
    expect(text).not.toContain("Se ha mirado en package.json");
  });
});

describe("fallo 30: lo que está en una carpeta de ejemplos está", () => {
  it("fallo 30: no se dice que no hay ningún Compose entre lo analizado", async () => {
    const files = { "examples/docker-compose.yml": "services:\n  db:\n    image: x\n" };
    expect(await pendingOf(files, "docker")).not.toContain("no está ninguno");
  });
});

describe("fallo 62: hay pruebas aunque no se hayan leído", () => {
  it("fallo 62: un archivo de pruebas de más de 1 MB", async () => {
    const files = { "package.json": "{}", "src/a.test.ts": "// x\n".repeat(230_000) };
    expect(await pendingOf(files, "tests")).not.toContain("No se han encontrado pruebas");
  });

  it("fallo 62: el `test` que pone quien no tiene pruebas, con `;` dentro del texto", async () => {
    const scripts = { test: 'echo "Error: no test specified; add one" && exit 1' };
    const text = await pendingOf({ "package.json": JSON.stringify({ scripts }) }, "tests");
    expect(text).toContain("No se han encontrado pruebas");
  });
});
