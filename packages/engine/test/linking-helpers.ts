// Extrae y enlaza un proyecto escrito en la prueba, y lo cuenta en líneas que se leen.
import {
  type FileExtraction,
  type LinkInput,
  type LinkResult,
  languageAdapters,
  linkProject,
  type Relation,
  readStoredProject,
} from "../src";
import { extract, importLines, referenceLines } from "./adapter-helpers";
import { endpointLine } from "./endpoints-format";
import { sampleProject } from "./sample-project";

const isCode = (path: string) =>
  languageAdapters.some(({ extensions }) => extensions.some((ext) => path.endsWith(`.${ext}`)));

/** Lo que no es código va como configuración si es JSON; lo demás solo cuenta como archivo. */
export async function prepare(files: Record<string, string>): Promise<LinkInput> {
  const extractions: FileExtraction[] = [];
  for (const [path, source] of Object.entries(files)) {
    if (isCode(path)) extractions.push(await extract(source, path));
  }
  const configs = Object.entries(files).filter(
    ([path]) =>
      path.endsWith(".json") ||
      path.endsWith("pyproject.toml") ||
      path.toLowerCase().endsWith(".csproj") ||
      path.endsWith("Directory.Build.props"),
  );
  return {
    extractions,
    adapters: languageAdapters,
    files: Object.keys(files),
    configs: new Map(configs),
  };
}

/** `a.ts#A.m`, y con `~1` la segunda que se llama así. */
const short = (id: string) => id.slice(2).replace(/~0$/, "");

export const relationLine = ({ from, kind, targets, confidence }: Relation) =>
  [
    short(from),
    kind,
    targets
      .map((target) =>
        target.kind === "external" ? `<${target.name} ${target.packageName}>` : short(target.id),
      )
      .join("|"),
    ...(confidence === "exact" ? [] : [confidence]),
  ].join(" ");

/** Lo enlazado tiene que poder guardarse: nada apunta a lo que no existe. */
export function isStorable({ extractions, files }: LinkInput, result: LinkResult): boolean {
  const base = sampleProject().model;
  const analyzed = new Set(result.modules.map((module) => module.path));
  const stored = readStoredProject({
    model: {
      ...base,
      files: [...new Set([...files, ...analyzed])].map((path) => ({
        path,
        size: 0,
        hash: null,
        role: "source",
        language: null,
        isTest: false,
        status: { kind: "analyzed" },
      })),
      modules: result.modules,
      symbols: extractions.flatMap(({ symbols }) =>
        symbols.map(({ hashText, ...symbol }) => ({ ...symbol, bodyHash: hashText })),
      ),
      relations: result.relations,
      endpoints: result.endpoints,
      entities: [],
      facts: Object.fromEntries(
        Object.keys(base.facts).map((key) => [key, { status: "missing", lookedIn: [] }]),
      ),
      coverage: { documented: 0, total: 0, byModule: [], missing: [] },
      diagnostics: result.diagnostics,
    },
    sources: [],
  });
  return stored.ok;
}

export async function link(files: Record<string, string>): Promise<LinkResult> {
  const input = await prepare(files);
  const before = JSON.stringify(input.extractions);
  const result = linkProject(input);
  if (JSON.stringify(input.extractions) !== before) throw new Error("ha cambiado lo que recibe");
  if (!isStorable(input, result)) throw new Error("no se puede guardar");
  return result;
}

/** Las relaciones que no son imports. */
export async function relations(files: Record<string, string>): Promise<string[]> {
  const result = await link(files);
  return result.relations.filter(({ kind }) => kind !== "imports").map(relationLine);
}

const position = ({ startLine, startColumn }: Relation["at"]["span"]) =>
  `${startLine}:${startColumn}`;

/** Un proyecto entero para `expected.json`: lo que da cada archivo y lo enlazado, con su posición. */
export async function describeProject(files: Record<string, string>) {
  const { extractions } = await prepare(files);
  const { relations, modules, endpoints, diagnostics } = await link(files);
  return {
    files: Object.fromEntries(
      extractions.map((extraction) => [
        extraction.module.path,
        {
          imports: importLines(extraction),
          references: referenceLines(extraction),
          functions: extraction.symbols.flatMap(({ qualifiedName, callable }) =>
            callable
              ? [
                  [
                    `${qualifiedName} ${callable.complexity}`,
                    ...callable.throws.map(({ type }) => `throws ${type}`),
                  ].join(" "),
                ]
              : [],
          ),
        },
      ]),
    ),
    exports: Object.fromEntries(
      modules.map(({ path, exports }) => [
        path,
        exports.map(
          ({ name, symbolId }) => `${name} = ${symbolId === null ? null : short(symbolId)}`,
        ),
      ]),
    ),
    relations: relations.map(
      (relation) => `${relationLine(relation)} (${position(relation.at.span)})`,
    ),
    // Solo en los proyectos que tienen alguno.
    ...(endpoints.length > 0 && {
      endpoints: endpoints.map(
        (endpoint) =>
          `${endpointLine(endpoint)} [${endpoint.framework}] (${endpoint.at.path}:${endpoint.at.span.startLine})`,
      ),
    }),
    diagnostics,
  };
}
