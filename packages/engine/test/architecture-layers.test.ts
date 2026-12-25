// R13: qué puede importar cada carpeta del motor.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findLayerViolations, findViolations } from "./architecture";

const SOURCE_DIR = fileURLToPath(new URL("../src", import.meta.url));

const broken = (file: string, source: string) =>
  findLayerViolations(file, source).map((violation) => violation.name);

describe("capas del motor", () => {
  it("src respeta la tabla", () => {
    const files = readdirSync(SOURCE_DIR, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => /\.[cm]?[jt]sx?$/.test(file));
    expect(files).toContain("model/project.ts");

    const found = files.flatMap((file) =>
      findLayerViolations(file, readFileSync(`${SOURCE_DIR}/${file}`, "utf8")).map(
        (violation) => `${file}:${violation.line} ${violation.name}`,
      ),
    );
    expect(found).toEqual([]);
  });

  // Una fila de la tabla de la especificación por línea, al menos.
  it.each([
    ["model/a.ts", "web-tree-sitter"],
    ["model/a.ts", "../parsing/code-parser"],
    ["parsing/a.ts", "zod"],
    ["parsing/a.ts", "../adapters/types"],
    ["input/a.ts", "../parsing/code-parser"],
    ["analysis/a.ts", "../linking/a"],
    ["analysis/a.ts", "zod"],
    ["analysis/a.ts", "fflate"],
    ["analysis/facts/a.ts", "../../security/redact"],
    ["analysis/facts/a.ts", "../../input/rules"],
    ["input/a.ts", "yaml"],
    ["model/a.ts", "smol-toml"],
    ["security/a.ts", "zod"],
    ["generators/a.ts", "web-tree-sitter"],
    ["generators/reference/a.ts", "../../adapters/types"],
    ["generators/reference/a.ts", "fflate"],
    ["generators/texts.ts", "fflate"],
    ["generators/a.ts", "markdown-it"],
    ["generators/reference/a.ts", "markdown-it"],
    ["generators/export/a.ts", "markdown-it"],
    ["analysis/a.ts", "markdown-it"],
    ["generators/readme/a.ts", "fflate"],
    ["generators/a.ts", "@dagrejs/dagre"],
    ["generators/diagrams/a.ts", "mermaid"],
    ["adapters/typescript/a.ts", "../../linking/a"],
    ["adapters/a.ts", "zod"],
    ["linking/a.ts", "../adapters/registry"],
    ["linking/a.ts", "../adapters/typescript/imports"],
    ["linking/a.ts", "../adapters"],
    ["linking/a.ts", "../parsing/code-parser"],
    ["explain/a.ts", "../generators/a"],
    ["explain/a.ts", "web-tree-sitter"],
    ["protocol.ts", "zod"],
    ["protocol.ts", "./adapters/types"],
    ["protocol.ts", "./index"],
  ])("%s no puede importar %s", (file, specifier) => {
    expect(broken(file, `import { x } from "${specifier}";`)).toEqual([specifier]);
  });

  it.each([
    ["model/a.ts", "zod"],
    ["model/a.ts", "zod/v4"],
    ["model/a.ts", "./project"],
    ["parsing/a.ts", "../model/project"],
    ["parsing/a.ts", "web-tree-sitter"],
    ["input/a.ts", "../model/project"],
    ["analysis/a.ts", "../model"],
    ["analysis/facts/a.ts", "smol-toml"],
    ["analysis/facts/a.ts", "yaml"],
    ["analysis/facts/a.ts", "../../model/project"],
    ["security/a.ts", "./b"],
    ["generators/readme/a.ts", "../../model/project"],
    ["generators/readme/a.ts", "../reference/b"],
    ["generators/export/a.ts", "fflate"],
    ["generators/export/a.ts", "../reference/build"],
    ["generators/diagrams/a.ts", "@dagrejs/dagre"],
    ["generators/readme/a.ts", "markdown-it"],
    ["adapters/typescript/a.ts", "../../parsing/code-parser"],
    ["adapters/typescript/a.ts", "../types"],
    ["linking/a.ts", "../adapters/types"],
    ["linking/a.ts", "../adapters/types.ts"],
    ["explain/a.ts", "../security/a"],
    ["explain/a.ts", "zod"],
    ["protocol.ts", "./model/project"],
    ["index.ts", "./adapters/types"],
    ["analyze.ts", "./linking/a"],
  ])("%s puede importar %s", (file, specifier) => {
    expect(broken(file, `import { x } from "${specifier}";`)).toEqual([]);
  });

  it.each([
    'import type { X } from "../parsing/a";',
    'import {\n  type X,\n} from "../parsing/a";',
    'export * from "../parsing/a";',
    'export type { X } from "../parsing/a";',
    'import "../parsing/a";',
    'const x = await import("../parsing/a");',
    "const x = await import(`../parsing/a`);",
    'type X = import("../parsing/a").X;',
    'import x = require("../parsing/a");',
  ])("cuenta como importar: %j", (source) => {
    expect(broken("model/a.ts", source)).toEqual(["../parsing/a"]);
  });

  // biome-ignore lint/suspicious/noTemplateCurlyInString: es código de ejemplo
  it.each(["await import(name);", 'await import("../" + name);', "await import(`../${name}`);"])(
    "no deja pasar un import con nombre calculado: %j",
    (source) => {
      expect(broken("model/a.ts", source)).toEqual(["import calculado"]);
    },
  );

  it.each(["../../test/a", "..", "../index", "@glosa/engine", "@scope/pkg/x"])(
    "una carpeta no puede importar %s",
    (specifier) => {
      expect(broken("model/a.ts", `import "${specifier}";`)).toEqual([specifier]);
    },
  );

  it.each(["utils/a.ts", "constructor/a.ts", "helpers.ts", "model.ts"])(
    "falla con %s, que no está en la tabla",
    (file) => {
      expect(broken(file, "export {};")).not.toEqual([]);
    },
  );

  it("no toma por importación un comentario ni un texto", () => {
    const source = '// import "../parsing/a"\nconst help = "import x from \'../parsing/a\'";';
    expect(broken("model/a.ts", source)).toEqual([]);
  });
});

describe("require?.() y escapes en el especificador", () => {
  it("lee el módulo de require?.() como el de require()", () => {
    expect(broken("model/a.ts", 'require?.("../parsing/a");')).toEqual(["../parsing/a"]);
    expect(broken("model/a.ts", 'require?.("zod");')).toEqual([]);
    expect(broken("model/a.ts", "require?.(name);")).toEqual(["import calculado"]);
  });

  it.each([
    String.raw`import "r\u0065act";`,
    String.raw`const x = require("\x72eact");`,
    String.raw`export * from "react\/jsx-runtime";`,
  ])("no deja esconder un paquete prohibido: %s", (source) => {
    expect(findViolations(source)).toHaveLength(1);
  });

  it("no admite escapes aunque el paquete esté permitido", () => {
    expect(broken("model/a.ts", String.raw`import "z\u006fd";`)).toHaveLength(1);
  });
});
