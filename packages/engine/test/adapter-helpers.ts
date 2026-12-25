// Analiza un texto con la gramática real y se lo pasa a su adaptador.
import {
  createCodeParser,
  type ExtractedSymbol,
  type FileExtraction,
  type FilePath,
  languageAdapters,
  type SymbolAdapter,
} from "../src";
import { nodeHost } from "./node-host";

const parser = createCodeParser(nodeHost);

export function adapterFor(path: FilePath): SymbolAdapter {
  const lower = path.toLowerCase();
  const adapter = languageAdapters.find((candidate) =>
    candidate.extensions.some((extension) => lower.endsWith(`.${extension}`)),
  );
  if (!adapter) throw new Error(`sin adaptador: ${path}`);
  return adapter;
}

export async function extract(
  source: string,
  path: FilePath = "a.ts",
  signal: { aborted: boolean } = { aborted: false },
  /** Qué más hay en el proyecto. */
  has?: (path: FilePath) => boolean,
): Promise<FileExtraction> {
  const adapter = adapterFor(path);
  const result = await parser.parse(
    {
      source: adapter.prepare?.(source) ?? source,
      grammar: adapter.grammarFor(path),
      timeLimitMs: 60_000,
      signal: { aborted: false },
      now: () => 0,
    },
    (tree) => adapter.extract({ path, source, tree, signal, ...(has && { has }) }),
  );
  if (result.status !== "parsed") throw new Error(result.status);
  return result.value;
}

export const names = (result: FileExtraction) =>
  result.symbols.map((symbol) => symbol.qualifiedName);

export function find(result: FileExtraction, qualifiedName: string, n = 0): ExtractedSymbol {
  const found = result.symbols.filter((symbol) => symbol.qualifiedName === qualifiedName)[n];
  if (!found) throw new Error(`no está ${qualifiedName}: ${names(result).join(", ")}`);
  return found;
}

/** Un resumen que se puede escribir a mano: `clase nombre`. */
export const kinds = (result: FileExtraction) =>
  result.symbols.map((symbol) => `${symbol.kind} ${symbol.qualifiedName}`);

export const textAt = (source: string, span: { startOffset: number; endOffset: number }) =>
  source.slice(span.startOffset, span.endOffset);

/** Un import en una línea: `static ./x a>b type`. */
export const importLines = (result: FileExtraction) =>
  result.imports.map(({ kind, specifier, names, typeOnly }) =>
    [
      kind,
      specifier,
      ...names.map(({ imported, local }) => `${imported}>${local}`),
      ...(typeOnly ? ["type"] : []),
    ].join(" "),
  );

const RECEIVERS = { none: "", self: "this.", super: "super.", expression: "?." };

/** Una referencia en una línea: `A.m calls this.f`. El módulo es `-` y una expresión, `?`. */
export const referenceLines = (result: FileExtraction) => {
  const owners = new Map(result.symbols.map((symbol) => [symbol.id, symbol.qualifiedName]));
  owners.set(result.module.id, "-");
  return result.references.map(({ from, kind, name, receiver }) => {
    let before: string;
    if (receiver.kind === "name") before = `${receiver.name}.`;
    // `(Repo).save`: se llama a algo cuyo tipo está escrito.
    else if (receiver.kind === "type") before = `(${receiver.name}).`;
    else before = RECEIVERS[receiver.kind];
    return `${owners.get(from) ?? `¿${from}?`} ${kind} ${before}${name}`;
  });
};
