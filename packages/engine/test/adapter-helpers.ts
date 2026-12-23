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
): Promise<FileExtraction> {
  const adapter = adapterFor(path);
  const result = await parser.parse(
    {
      source,
      grammar: adapter.grammarFor(path),
      timeLimitMs: 60_000,
      signal: { aborted: false },
      now: () => 0,
    },
    (tree) => adapter.extract({ path, source, tree, signal }),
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
