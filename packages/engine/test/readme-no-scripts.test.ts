// Sin ningún manifiesto que pueda declarar scripts, el README no dice que ha mirado en uno (R11 de
// la 3.5).
import { describe, expect, it } from "vitest";
import type { FileRecord, SkipReason } from "../src";
import { analyze } from "./analyze-helpers";
import { missing, modelOf, sectionOf } from "./readme-helpers";

const NONE =
  "No se han encontrado scripts para usar el proyecto: no hay ningún manifiesto del que se " +
  "sepan leer.";
const lookedIn = (path: string) =>
  `No se han encontrado scripts para usar el proyecto. Se ha mirado en ${path}.`;

const file = (path: string, rest: Partial<FileRecord> = {}): FileRecord => ({
  path,
  size: 1,
  hash: null,
  role: "manifest",
  language: null,
  isTest: false,
  status: { kind: "analyzed" },
  ...rest,
});
const skipped = (path: string, reason: SkipReason) =>
  file(path, { status: { kind: "skipped", reason } });

const pending = (files: FileRecord[], ...paths: string[]) =>
  sectionOf(modelOf({ scripts: missing(...paths) }, { files }), "usage").pending;

describe("R11: de dónde salen los scripts", () => {
  it.each([
    ["no hay ninguno", [file("pyproject.toml"), file("api/Api.csproj")]],
    ["no hay ningún archivo", []],
    ["está ignorado", [skipped("package.json", "gitignore")]],
    ["está excluido a mano", [skipped("package.json", "user-excluded")]],
    ["es de un ejemplo", [file("examples/package.json")]],
    ["es de una prueba", [file("test/package.json", { isTest: true })]],
  ])("si %s, se dice que no hay de dónde sacarlos", (_, files) => {
    expect(pending(files, "package.json")).toEqual([NONE]);
  });

  it.each([
    ["en la raíz", file("package.json"), "package.json"],
    ["en una carpeta", file("web/package.json"), "web/package.json"],
    ["demasiado grande para leerlo", skipped("package.json", "too-large"), "package.json"],
  ])("con uno %s, dónde se ha mirado", (_, manifest, path) => {
    expect(pending([manifest, file("app.py")], path)).toEqual([lookedIn(path)]);
  });

  it("depende de los archivos que hay, no del lenguaje", async () => {
    const usage = async (files: Record<string, string>) => {
      const { model } = await analyze(files);
      return sectionOf(model, "usage").pending;
    };
    const python = { "pyproject.toml": '[project]\nname = "a"\n', "a.py": "x = 1\n" };
    const typescript = { "a.ts": "export const x = 1;\n" };
    expect(await usage(python)).toEqual([NONE]);
    expect(await usage(typescript)).toEqual([NONE]);
    expect(await usage({ ...python, "package.json": "{}" })).toEqual([lookedIn("package.json")]);
  });
});
