// La batería de contrato de los adaptadores (R2, R12, R19). Se aplica sola a todo el registro, sobre
// los archivos de `fixtures/projects` y `fixtures/broken` que tengan sus extensiones.
import { readdirSync, readFileSync } from "node:fs";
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
import { sampleProject } from "./sample-project";

const FIXTURES = new URL("../../../fixtures/", import.meta.url);

const files = [
  "projects/ts-basic/",
  "projects/js-basic/",
  "projects/py-basic/",
  "projects/cs-basic/",
  "broken/",
].flatMap((folder) =>
  readdirSync(new URL(folder, FIXTURES))
    .filter((name) => name !== "expected.json")
    .map((name) => ({
      path: name,
      source: readFileSync(new URL(folder + name, FIXTURES), "utf8"),
    })),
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
    const written = source.slice(symbol.nameSpan.startOffset, symbol.nameSpan.endOffset);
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

  it("sigue cumpliendo con los archivos cortados, pegados y a medias", async () => {
    const source = fc.constantFrom(...own);
    const noise = fc.constantFrom("", "{", "}", "(", ")", "`", '"', "/*", "/**", "@", "<", "\r\n");
    await fc.assert(
      fc.asyncProperty(source, fc.nat(), fc.nat(), noise, async (file, from, to, extra) => {
        const length = file.source.length + 1;
        const [start, end] = [from % length, to % length];
        // Quita un trozo si `start < end` y lo repite si no.
        const text = file.source.slice(0, start) + extra + file.source.slice(end);
        check(file.path, text, await extract(text, file.path));
      }),
      { numRuns: 300 },
    );
  }, 60_000);
});

describe.each(["ts-basic", "js-basic"])("expected.json de %s", (project) => {
  const folder = `projects/${project}/`;
  const expected: Record<string, unknown> = JSON.parse(
    readFileSync(new URL(`${folder}expected.json`, FIXTURES), "utf8"),
  );

  it("cubre todos los archivos del proyecto", () => {
    const listed = readdirSync(new URL(folder, FIXTURES)).filter(
      (name) => name !== "expected.json",
    );
    expect(Object.keys(expected).sort()).toEqual(listed.sort());
  });

  it.each(Object.keys(expected))("%s", async (file) => {
    const source = readFileSync(new URL(folder + file, FIXTURES), "utf8");
    expect(JSON.parse(JSON.stringify(await extract(source, file)))).toEqual(expected[file]);
  });
});
