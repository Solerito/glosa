// La batería de contrato de los adaptadores (R2, R12, R19). Se aplica sola a todo el registro, sobre
// los archivos de `fixtures/projects` y `fixtures/broken` que tengan sus extensiones.
import { readFileSync } from "node:fs";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type FileExtraction,
  languageAdapters,
  moduleId,
  readStoredProject,
  type Span,
  type SymbolAdapter,
} from "../src";
import { extract } from "./adapter-helpers";
import { FIXTURES, readFolder } from "./fixture-files";
import { describeProject } from "./linking-helpers";
import { sampleProject } from "./sample-project";

const files = [
  "projects/ts-basic",
  "projects/js-basic",
  "projects/ts-workspace",
  "projects/ts-api",
  "projects/py-basic",
  "projects/py-workspace",
  "projects/py-api",
  "projects/cs-basic",
  "broken",
].flatMap((folder) =>
  Object.entries(readFolder(folder)).map(([path, source]) => ({ path, source })),
);

const filesOf = (adapter: SymbolAdapter) =>
  files.filter(({ path }) => adapter.extensions.some((ext) => path.endsWith(`.${ext}`)));

/** Un anónimo apunta a la palabra que lo exporta. */
const ANONYMOUS = new Set(["default", "=", "module.exports"]);

function checkSpan(source: string, lines: readonly number[], span: Span) {
  expect(span.startOffset).toBeGreaterThanOrEqual(0);
  expect(span.endOffset).toBeGreaterThanOrEqual(span.startOffset);
  expect(span.endOffset).toBeLessThanOrEqual(source.length);
  expect((lines[span.startLine - 1] ?? -1) + span.startColumn).toBe(span.startOffset);
  expect((lines[span.endLine - 1] ?? -1) + span.endColumn).toBe(span.endOffset);
}

function check(path: string, source: string, result: FileExtraction) {
  const lines = [0];
  for (let at = 0; at < source.length; at += 1) if (source[at] === "\n") lines.push(at + 1);
  const { module, symbols } = result;
  const byId = new Map<string, (typeof symbols)[number]>();

  for (const symbol of symbols) {
    checkSpan(source, lines, symbol.span);
    checkSpan(source, lines, symbol.nameSpan);
    if (symbol.doc) checkSpan(source, lines, symbol.doc.span);
    const slice = source.slice(symbol.nameSpan.startOffset, symbol.nameSpan.endOffset);
    // En C#, `@class` se llama `class` y `nameSpan` es lo escrito (3.3). Un operador puede venir
    // partido en líneas, y en el nombre los blancos van unidos.
    const written =
      symbol.language === "csharp" ? slice.replace(/(^|\.)@/g, "$1").replace(/\s+/g, " ") : slice;
    if (symbol.name === "default") expect(ANONYMOUS).toContain(written);
    else expect(written).toBe(symbol.name);
    expect(byId.has(symbol.id)).toBe(false);
    expect(symbol.moduleId).toBe(module.id);
    // El padre va antes que sus hijos.
    if (symbol.parentId !== null) expect(byId.has(symbol.parentId)).toBe(true);
    expect(symbol.signature).not.toContain("\n");
    expect(symbol.signature.length).toBeLessThanOrEqual(1000);
    byId.set(symbol.id, symbol);
  }
  expect(module.id).toBe(moduleId(path));
  expect(module.symbolIds).toEqual(
    symbols.filter((symbol) => symbol.parentId === null).map((symbol) => symbol.id),
  );
  for (const { symbolId } of module.exports) {
    if (symbolId !== null) expect(byId.has(symbolId)).toBe(true);
  }
  if (module.doc) checkSpan(source, lines, module.doc.span);
  for (const { span } of result.imports) checkSpan(source, lines, span);
  for (const { from, span } of result.references) {
    checkSpan(source, lines, span);
    if (from !== module.id) expect(byId.has(from)).toBe(true);
  }
  for (const { at } of result.diagnostics) if (at?.span) checkSpan(source, lines, at.span);

  // El lector de proyectos guardados es más estricto que los tipos.
  const base = sampleProject().model;
  const stored = readStoredProject({
    model: {
      ...base,
      files: [
        {
          path,
          size: source.length,
          hash: null,
          role: "source",
          language: module.language,
          isTest: false,
          status: { kind: "analyzed" },
        },
      ],
      modules: [module],
      symbols: symbols.map(({ hashText, ...symbol }) => ({ ...symbol, bodyHash: hashText })),
      relations: [],
      endpoints: [],
      entities: [],
      facts: Object.fromEntries(
        Object.keys(base.facts).map((key) => [key, { status: "missing", lookedIn: [] }]),
      ),
      coverage: { documented: 0, total: 0, byModule: [], missing: [] },
      diagnostics: result.diagnostics,
    },
    sources: [[path, source]],
  });
  expect(stored.ok).toBe(true);
}

describe.each(languageAdapters)("contrato del adaptador $id", (adapter) => {
  const own = filesOf(adapter);

  it("tiene archivos con los que probarse", () => {
    expect(own.length).toBeGreaterThan(0);
  });

  it.each(own)("$path: posiciones, identificadores y forma", async ({ path, source }) => {
    const result = await extract(source, path);
    check(path, source, result);
    expect(await extract(source, path)).toEqual(result);
  });

  const source = fc.constantFrom(...own);
  const noise = fc.constantFrom("", "{", "}", "(", ")", "`", '"', "/*", "/**", "@", "<", "\r\n");
  const mutated = fc.asyncProperty(
    source,
    fc.nat(),
    fc.nat(),
    noise,
    async (file, from, to, extra) => {
      const length = file.source.length + 1;
      const [start, end] = [from % length, to % length];
      // Quita un trozo si `start < end` y lo repite si no.
      const text = file.source.slice(0, start) + extra + file.source.slice(end);
      check(file.path, text, await extract(text, file.path));
    },
  );

  it("sigue cumpliendo con los archivos cortados, pegados y a medias", async () => {
    await fc.assert(mutated, { numRuns: 300 });
  }, 60_000);

  it.runIf(adapter.id === "csharp")("fallo 35: un operador partido en dos líneas", async () => {
    for (const eol of ["\n", "\r\n"]) {
      const text = `class A {${eol}  public static A operator${eol}    +(A a, A b) => a;${eol}}${eol}`;
      check("A.cs", text, await extract(text, "A.cs"));
    }
  });

  it.runIf(adapter.id === "csharp")(
    "fallo 35: la semilla que fallaba a veces",
    async () => {
      await fc.assert(mutated, { seed: 1333095210, path: "111532:30:31", endOnFailure: true });
    },
    60_000,
  );
});

const expectedOf = (project: string) =>
  JSON.parse(readFileSync(new URL(`projects/${project}/expected.json`, FIXTURES), "utf8"));

describe.each(["ts-basic", "js-basic", "py-basic", "cs-basic"])(
  "expected.json de %s",
  (project) => {
    const sources = readFolder(`projects/${project}`);
    const expected: Record<string, unknown> = expectedOf(project);

    it("cubre todos los archivos del proyecto", () => {
      expect(Object.keys(expected).sort()).toEqual(Object.keys(sources).sort());
    });

    it.each(Object.entries(sources))("%s", async (file, source) => {
      // Python mira a los vecinos para saber de qué paquete es un archivo.
      const found = await extract(source, file, { aborted: false }, (other) => other in sources);
      expect(JSON.parse(JSON.stringify(found))).toEqual(expected[file]);
    });
  },
);

it.each(["ts-workspace", "ts-api", "py-workspace", "py-api", "cs-workspace", "cs-api"])(
  "expected.json de %s, enlazado",
  async (project) => {
    const described = await describeProject(readFolder(`projects/${project}`));
    expect(JSON.parse(JSON.stringify(described))).toEqual(expectedOf(project));
  },
);
