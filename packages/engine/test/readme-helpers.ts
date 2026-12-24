// Modelos con los hechos que pida cada prueba del README, sin analizar nada.
import {
  buildReadme,
  type Endpoint,
  type Fact,
  type FactList,
  MODEL_VERSION,
  type ProjectFacts,
  type ProjectModel,
  type ReadmeSection,
  type ReadmeSectionId,
  type ReadmeTemplate,
  type SourceRef,
} from "../src";

const EMPTY = {
  startLine: 1,
  startColumn: 0,
  endLine: 1,
  endColumn: 0,
  startOffset: 0,
  endOffset: 0,
};

export const at = (path: string): SourceRef => ({ path, span: { ...EMPTY } });

export const found = <T>(value: T, ...paths: string[]): Fact<T> => ({
  status: "found",
  value,
  sources: paths.map(at),
});

export const conflict = <T>(...options: [T, string][]): Fact<T> => ({
  status: "conflict",
  options: options.map(([value, path]) => ({ value, source: at(path) })),
});

export const missing = (...lookedIn: string[]) => ({ status: "missing" as const, lookedIn });

/** Cada elemento: el valor, sus archivos y, al final, `true` si choca. */
export const list = <T>(...items: [T, string | string[], boolean?][]): FactList<T> => ({
  status: "found",
  items: items.map(([value, paths, isConflict = false]) => ({
    value,
    sources: [paths].flat().map(at),
    conflict: isConflict,
  })),
});

export const NO_FACTS: ProjectFacts = {
  name: missing("package.json"),
  description: missing("package.json"),
  license: missing("package.json", "LICENSE*"),
  existingReadme: missing("README.md"),
  stack: missing("package.json"),
  requirements: missing("package.json"),
  packageManager: missing("package.json"),
  install: missing("package.json"),
  scripts: missing("package.json"),
  environment: missing(".env.example"),
  docker: missing("compose.yaml"),
  tests: missing("package.json"),
  structure: missing(),
};

export const endpoint = (
  method: Endpoint["method"],
  path: string,
  file: string,
  confidence: Endpoint["confidence"] = "exact",
): Endpoint => ({
  method,
  path,
  rawPath: path,
  framework: "express",
  handlerId: null,
  confidence,
  at: at(file),
});

export function modelOf(
  facts: Partial<ProjectFacts> = {},
  rest: Partial<ProjectModel> = {},
): ProjectModel {
  return {
    modelVersion: MODEL_VERSION,
    name: "carpeta",
    origin: { kind: "folder", folderName: "carpeta" },
    files: [],
    modules: [],
    symbols: [],
    relations: [],
    endpoints: [],
    entities: [],
    facts: { ...NO_FACTS, ...facts },
    coverage: { documented: 0, total: 0, byModule: [], missing: [] },
    diagnostics: [],
    ...rest,
  };
}

export function sectionOf(
  model: ProjectModel,
  id: ReadmeSectionId,
  template: ReadmeTemplate = "complete",
): ReadmeSection {
  const section = buildReadme(model, template).sections.find((one) => one.id === id);
  if (!section) throw new Error(id);
  return section;
}

export const texts = (section: ReadmeSection): string[] => section.data.map(({ text }) => text);

/**
 * R25 pide 1 s en el portátil. Las máquinas de la CI son más lentas y desiguales: con el triple, un
 * coste cuadrático con 1 MB sigue saltando.
 */
export const ONE_SECOND = process.env.CI ? 3000 : 1000;
