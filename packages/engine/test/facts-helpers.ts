// Analiza proyectos escritos en la prueba y resume sus hechos para compararlos de un vistazo.
import type { Fact, FactList, ProjectFacts, ProjectModel, SourceRef, StoredProject } from "../src";
import { analyze } from "./analyze-helpers";

/** Sin un archivo de código que analizar no hay análisis. */
export const CODE = { "src/a.ts": "export const a = 1;\n" };

export const factsOf = async (files: Record<string, string | Uint8Array>): Promise<ProjectModel> =>
  (await analyze({ ...CODE, ...files })).model;

/** `archivo:línea`, o solo el archivo si el trozo es el vacío del principio. */
export const where = ({ path, span }: SourceRef): string =>
  span.endOffset === 0 ? path : `${path}:${span.startLine}`;

export const single = (fact: Fact<string>): unknown => {
  if (fact.status === "found") return [fact.value, ...fact.sources.map(where)];
  if (fact.status === "missing") return { missing: fact.lookedIn };
  return { conflict: fact.options.map(({ value, source }) => [value, where(source)]) };
};

export const values = <T>(fact: FactList<T>): T[] =>
  fact.status === "found" ? fact.items.map((item) => item.value) : [];

/** Cada elemento con sus orígenes, y `"conflict"` al final si lo está. */
export const listed = <T>(fact: FactList<T>): unknown[] =>
  fact.status === "found"
    ? fact.items.map(({ value, sources, conflict }) => [
        value,
        ...sources.map(where),
        ...(conflict ? ["conflict"] : []),
      ])
    : [];

export const lookedIn = (fact: FactList<unknown>): string[] | null =>
  fact.status === "missing" ? fact.lookedIn : null;

export function describeFacts(facts: ProjectFacts): Record<string, unknown> {
  const { name, description, license, existingReadme, ...lists } = facts;
  return {
    name: single(name),
    description: single(description),
    license: single(license),
    existingReadme: single(existingReadme),
    ...Object.fromEntries(
      Object.entries(lists).map(([key, fact]: [string, FactList<unknown>]) => [
        key,
        fact.status === "found" ? listed(fact) : { missing: fact.lookedIn },
      ]),
    ),
  };
}

/** El texto del archivo que cita un origen. */
export function cited(project: StoredProject, { path, span }: SourceRef): string {
  const text = new Map(project.sources).get(path) ?? "";
  return text.slice(span.startOffset, span.endOffset);
}

export const diagnosticsOf = (model: ProjectModel, code: string) =>
  model.diagnostics.filter((diagnostic) => diagnostic.code === code);
