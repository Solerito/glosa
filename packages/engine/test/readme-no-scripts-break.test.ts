// R11 de la 3.5 con proyectos analizados de verdad, no con modelos hechos a mano.
import { describe, expect, it } from "vitest";
import { buildReadme } from "../src";
import { analyze } from "./analyze-helpers";
import { sectionOf } from "./readme-helpers";

const NONE = "no hay ningún manifiesto del que se sepan leer";
const usage = async (files: Record<string, string>, rest = {}) => {
  const { model } = await analyze(files, rest);
  expect(buildReadme(model, "complete").sections.length).toBeGreaterThan(0);
  return sectionOf(model, "usage").pending.join("\n");
};

const code = { "a.ts": "export const a = 1;\n" };

describe("R11: manifiestos que no cuentan", () => {
  it.each([
    ["una carpeta ignorada", { ".gitignore": "web/\n", "web/package.json": "{}" }],
    ["un archivo ignorado", { ".gitignore": "package.json\n", "package.json": "{}" }],
    ["una carpeta de ejemplo", { "examples/demo/package.json": "{}" }],
    ["una carpeta de pruebas", { "test/package.json": "{}" }],
  ])("en %s", async (_, files) => {
    expect(await usage({ ...code, ...files })).toContain(NONE);
  });

  it("excluido por quien usa la web", async () => {
    const overrides = [{ path: "web/package.json", include: false }];
    expect(await usage({ ...code, "web/package.json": "{}" }, { overrides })).toContain(NONE);
  });
});

describe("R11: manifiestos que están aunque no den nada", () => {
  it.each([
    ["roto", "{"],
    ["vacío", ""],
  ])("%s", async (_, text) => {
    expect(await usage({ ...code, "package.json": text })).toContain("Se ha mirado en");
  });

  it("demasiado grande: está, pero no se ha mirado dentro", async () => {
    const text = `{"a":"${"x".repeat(3_000_000)}"}`;
    const found = await usage({ ...code, "package.json": text });
    expect(found).toContain("Ese dato se busca en package.json");
    expect(found).not.toContain(NONE);
  });
});
