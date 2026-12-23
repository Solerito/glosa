// Los zips guardados en `fixtures/`: uno real de GitHub y uno con rutas hostiles.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ProjectOrigin } from "../src/model/project";
import { decisions, open, paths, source } from "./input-helpers";

const fixture = (name: string, origin: ProjectOrigin) => {
  const bytes = new Uint8Array(readFileSync(new URL(`../../../fixtures/${name}`, import.meta.url)));
  return open({ kind: "zip", origin, data: source(bytes) });
};

describe("R1 a R4: zip real de GitHub", () => {
  const origin: ProjectOrigin = {
    kind: "github",
    owner: "sindresorhus",
    repo: "slugify",
    ref: "main",
  };

  it("da el inventario del repositorio sin su carpeta raíz", async () => {
    const project = await fixture("github/slugify-main.zip", origin);
    expect(project.inventory.name).toBe("slugify");
    expect(project.inventory.diagnostics).toEqual([]);
    expect(decisions(project.inventory.files)).toEqual({
      ".editorconfig": "include",
      ".gitattributes": "include",
      ".github/security.md": "include",
      ".github/workflows/main.yml": "unsupported!",
      ".gitignore": "include",
      ".npmrc": "secret-file!",
      "index.d.ts": "include",
      "index.js": "include",
      license: "include",
      "overridable-replacements.js": "include",
      "package.json": "include",
      "readme.md": "include",
      "test.js": "include",
    });
  });

  it("lee todo lo incluido", async () => {
    const project = await fixture("github/slugify-main.zip", origin);
    for (const file of project.inventory.files) {
      if (file.decision.kind !== "include") continue;
      const result = await project.read(file.path);
      expect(result.kind === "text" && result.bytes.length).toBe(file.size);
    }
    const license = await project.read("license");
    expect(license.kind === "text" && license.text.startsWith("MIT License")).toBe(true);
  });
});

describe("R6 a R8: zip con rutas hostiles", () => {
  const hostile = () =>
    fixture("malicious/unsafe-paths.zip", { kind: "zip", fileName: "unsafe-paths.zip" });

  it("deja fuera lo inseguro y sigue con lo demás", async () => {
    const project = await hostile();
    expect(paths(project)).toEqual([
      "__proto__",
      "enlace.ts",
      "package.json",
      "src/constructor.ts",
      "src/index.ts",
    ]);
    expect(decisions(project.inventory.files)["enlace.ts"]).toBe("unsafe-path!");
    const codes = project.inventory.diagnostics.map((d) => d.code);
    expect(codes).toEqual(["read-error", ...Array<string>(7).fill("unsafe-path")]);
    expect(await project.read("src/index.ts")).toMatchObject({ text: "export const a = 1;\n" });
  });
});

describe("R21: zip de `Compress-Archive`, con `\\` como separador", () => {
  const windows = () =>
    fixture("windows/compress-archive.zip", { kind: "zip", fileName: "proyecto.zip" });

  it("se lee como cualquier otro zip", async () => {
    const project = await windows();
    expect(project.inventory.diagnostics).toEqual([]);
    expect(decisions(project.inventory.files)).toEqual({
      ".gitignore": "include",
      "package.json": "include",
      "src/index.ts": "include",
      "src/utiles/error.log": "gitignore!",
      "src/utiles/suma.ts": "include",
    });
    expect(await project.read("src/index.ts")).toMatchObject({ text: "export const a = 1;\n" });
  });
});
