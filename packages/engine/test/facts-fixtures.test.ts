// Los hechos de los proyectos de `fixtures/`: R1, R2, R8 y el resultado esperado de `facts`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  analyzeProject,
  type FactList,
  readStoredProject,
  type SourceRef,
  type StoredProject,
} from "../src";
import {
  analyze,
  fixtureFiles,
  fixtureProjects,
  open,
  projectOf,
  request,
} from "./analyze-helpers";
import { cited, describeFacts } from "./facts-helpers";
import { FIXTURES } from "./fixture-files";

/** `cs-basic` y `py-basic` no tienen código que hoy se analice. */
const ANALYZABLE = fixtureProjects().filter((name) => !["cs-basic", "py-basic"].includes(name));

/** De cada origen, lo que su trozo tiene que contener. */
function evidence({ model }: StoredProject): [SourceRef, string][] {
  const { name, description, license, existingReadme, ...lists } = model.facts;
  const found: [SourceRef, string][] = [];
  for (const [fact, token] of [
    [name, (value: string) => value],
    [description, (value: string) => value],
    // Del texto de `LICENSE` se cita su título, no el identificador.
    [license, () => "license"],
    [existingReadme, () => ""],
  ] as const) {
    if (fact.status === "found") {
      for (const source of fact.sources) found.push([source, token(fact.value)]);
    } else if (fact.status === "conflict") {
      for (const { value, source } of fact.options) found.push([source, token(value)]);
    }
  }
  const tokens: Record<string, (value: never) => string> = {
    stack: (value: { version: string | null }) => value.version ?? "",
    requirements: (value: { range: string }) => value.range,
    packageManager: (value: { name: string }) => value.name,
    install: (value: string) => value.split(" ")[0] ?? "",
    // Los valores van tapados: se busca lo escrito antes de la primera marca.
    scripts: (value: { command: string }) => value.command.split("***")[0] ?? "",
    environment: (value: { name: string }) => value.name,
    docker: (value: { name: string }) => value.name,
    tests: (value: { framework: string }) => value.framework,
    structure: () => "",
  };
  for (const [key, fact] of Object.entries(lists) as [string, FactList<never>][]) {
    if (fact.status !== "found") continue;
    for (const { value, sources } of fact.items) {
      for (const source of sources) found.push([source, tokens[key]?.(value) ?? "?"]);
    }
  }
  return found;
}

describe.each(ANALYZABLE)("%s", (project) => {
  it("R1: se guarda y se vuelve a abrir", async () => {
    const stored = await analyze(fixtureFiles(project));
    const copy = JSON.parse(JSON.stringify(stored)) as unknown;
    expect(readStoredProject(copy)).toEqual({ ok: true, project: stored });
  });

  it("R2: cada dato está en el trozo que cita, o el trozo es el vacío del principio", async () => {
    const stored = await analyze(fixtureFiles(project));
    for (const [source, token] of evidence(stored)) {
      const { span } = source;
      if (span.endOffset === 0) {
        expect(span).toEqual({
          startLine: 1,
          startColumn: 0,
          endLine: 1,
          endColumn: 0,
          startOffset: 0,
          endOffset: 0,
        });
      } else {
        // En JSON las comillas de dentro van escapadas.
        const chunk = cited(stored, source).replaceAll('\\"', '"');
        expect(chunk.toLowerCase()).toContain(token.toLowerCase());
      }
    }
  });

  it("R8: la misma entrada en otro orden da los mismos hechos", async () => {
    const files = fixtureFiles(project);
    const reversed = Object.fromEntries(Object.entries(files).reverse());
    const run = async (input: Record<string, string>) =>
      projectOf(await analyzeProject(request(await open(input)))).model;
    const [first, second] = [await run(files), await run(reversed)];
    expect(JSON.stringify(second.facts)).toBe(JSON.stringify(first.facts));
  });
});

describe("fixtures/projects/facts", () => {
  it("R3 a R21: da el resultado revisado a mano", async () => {
    const { model } = await analyze(fixtureFiles("facts"));
    const written = readFileSync(new URL("projects/facts/expected.json", FIXTURES), "utf8");
    const result = { facts: describeFacts(model.facts), diagnostics: model.diagnostics };
    expect(JSON.parse(JSON.stringify(result))).toEqual(JSON.parse(written));
  });

  it("R6: ninguno de sus valores de entorno sale", async () => {
    const { model } = await analyze(fixtureFiles("facts"));
    const published = JSON.stringify([model.facts, model.diagnostics]);
    expect(published).not.toMatch(/valor-?falso|ValorFalso/i);
  });
});
