// R12 y R13 de la 3.5: los generadores no tienen condiciones por lenguaje y el enlazador no nombra
// ningún lenguaje, extensión ni marco web.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { languageAdapters } from "../src";
import {
  conditionsByLanguage,
  FRAMEWORK_WORDS,
  type Language,
  languageWords,
  type Named,
  namedIn,
} from "./architecture-names";

const SOURCE_DIR = fileURLToPath(new URL("../src", import.meta.url));
const LINKING_WORDS = new Set([...languageWords(languageAdapters), ...FRAMEWORK_WORDS]);

const sources = (folder: string) =>
  readdirSync(`${SOURCE_DIR}/${folder}`, { recursive: true, encoding: "utf8" })
    .map((file) => `${folder}/${file.replaceAll("\\", "/")}`)
    .filter((file) => /\.[cm]?[jt]sx?$/.test(file))
    .map((file) => [file, readFileSync(`${SOURCE_DIR}/${file}`, "utf8")] as const);

const lines = (file: string, found: Named[]) =>
  found.map(({ name, line }) => `${file}:${line} ${name}`);

it("los lenguajes y las extensiones salen del registro", () => {
  for (const word of ["typescript", "javascript", "python", "csharp", "c#", "tsx", "pyi", "cs"]) {
    expect(languageWords(languageAdapters)).toContain(word);
  }
  for (const word of ["express", "fastapi", "flask", "django", "nestjs", "next", "aspnet"]) {
    expect(FRAMEWORK_WORDS).toContain(word);
  }
});

describe("R12: los generadores", () => {
  it("no tienen condiciones por lenguaje", () => {
    const files = sources("generators");
    expect(files.length).toBeGreaterThan(10);
    const found = files.flatMap(([file, source]) =>
      lines(file, conditionsByLanguage(file, source, languageAdapters)),
    );
    expect(found).toEqual([]);
  });

  const check = (source: string, file = "generators/a.ts") =>
    conditionsByLanguage(file, source, languageAdapters).map(({ name }) => name);

  it.each([
    'if (language === "python") return;',
    'if (module.language !== "csharp") return;',
    'switch (language) { case "typescript": break; }',
    'const isPython = path.endsWith(".py");',
    'const found = ["javascript", "other"].includes(language);',
    "const found = /\\.tsx?$/.test(path);",
    'const found = label === "C#";',
    "const found = /\\.[jt]sx?$/.test(path);",
    "const found = /\\.(?:c|m)?js$/.test(path);",
    "const fence = { python: 1 }[language];",
    "const fence = FENCES.csharp;",
    "const name = `$" + "{stem}.cs`; const other = `.py$" + "{end}`;",
  ])("detecta %j", (source) => {
    expect(check(source).length).toBeGreaterThan(0);
  });

  it.each([
    '// if (language === "python")\n/* case "cs": */',
    'const text = "Proyecto de Python o de C#.";',
    "const fence = fenceInfo(module.language);",
    'const info = "sh";',
    "const found = /\\p{Cs}|^licen[cs]e/.test(name);",
  ])("no toma por condición %j", (source) => {
    expect(check(source)).toEqual([]);
  });

  it("deja pasar la pareja para enseñar, solo en un archivo de textos", () => {
    const table = 'const NAMES = new Map([["node", "Node.js"], ["python", "Python"]]);';
    expect(check(table, "generators/readme/texts.ts")).toEqual([]);
    expect(check(table, "generators/readme/build.ts")).toEqual(["Node.js", "python", "Python"]);
    const other = 'const RUN = new Map([["python", "pytest"]]);';
    expect(check(other, "generators/readme/texts.ts")).toEqual(["python"]);
  });

  it("«Node.js» es un producto, solo en un archivo de textos", () => {
    const table = 'const NAMES = new Map([["node", "Node.js"]]);';
    expect(check(table, "generators/readme/texts.ts")).toEqual([]);
    expect(check(table, "generators/readme/build.ts")).toEqual(["Node.js"]);
  });

  it("deja pasar la lista de etiquetas de una valla, solo esa", () => {
    const list = "const INFO =\n  /^(?:ts|py|sh)$/i;";
    expect(check(list, "generators/markdown.ts")).toEqual([]);
    expect(check(list, "generators/readme/draft.ts")).toHaveLength(1);
    expect(check("const OTHER = /py/;", "generators/markdown.ts")).toHaveLength(1);
  });

  it.each([
    'const bare = name.startsWith("node:") ? name.slice(5) : name;',
    'if (name === "bun:test") return;',
    "const found = /^node:/.test(name);",
    "const full = `deno:$" + "{name}`;",
  ])("fallo 34: detecta una regla de un entorno de ejecución (%j)", (source) => {
    expect(check(source).length).toBeGreaterThan(0);
  });

  it("vale para un lenguaje que aún no existe", () => {
    const go: Language = { id: "go", label: "Go", extensions: ["go"] };
    const source = 'if (path.endsWith(".go")) return;';
    expect(conditionsByLanguage("generators/a.ts", source, [go])).toHaveLength(1);
    expect(conditionsByLanguage("generators/a.ts", source, languageAdapters)).toEqual([]);
  });
});

describe("R13: el enlazador", () => {
  it("no nombra ningún lenguaje, extensión ni marco web", () => {
    const files = sources("linking");
    expect(files.length).toBeGreaterThan(5);
    const found = files.flatMap(([file, source]) => lines(file, namedIn(source, LINKING_WORDS)));
    expect(found).toEqual([]);
  });

  it.each([
    'if (language === "python") return;',
    'const isTsx = path.endsWith(".tsx");',
    "const found = /\\.(?:c|m)?js$/.test(path);",
    "const pythonRoutes = [];",
    "const isTypeScript = true;",
    "const CSHARP_ROOT = 1;",
    'if (framework === "django") return;',
    'const prefix = "next";',
    "const fastApiRouter = null;",
    'const name = "ASP.NET";',
    "const x = `express:$" + "{name}`;",
  ])("detecta %j", (source) => {
    expect(namedIn(source, LINKING_WORDS).length).toBeGreaterThan(0);
  });

  it.each([
    "// TypeScript y Django se llaman así\n/* 'python' */",
    'const next = pending.pop(); const x = receiver.kind === "expression";',
    'const kind = "type-alias"; const text = "default";',
  ])("no toma por un nombre %j", (source) => {
    expect(namedIn(source, LINKING_WORDS)).toEqual([]);
  });
});
