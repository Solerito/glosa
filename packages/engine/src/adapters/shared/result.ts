// Lo común al montar el resultado de un archivo: cuánto cabe y sus avisos.
import type { Diagnostic, ExportEntry, FilePath, Span, SymbolId } from "../../model/project";
import type { ExtractedSymbol, FileExtraction } from "../types";
import { jsonBytes, whatFits } from "./size";
import { lineStartsOf } from "./source";

/**
 * Lo más que puede medir el resultado, en bytes UTF-8 de su JSON. Los topes de símbolos y de niveles
 * no bastan: miles de símbolos con firmas largas, o de `export` de un mismo texto, pasan de 50 MB.
 */
const MAX_RESULT_BYTES = 50 * 1024 * 1024;

export const limitWarning = (path: FilePath, limit: string): Diagnostic => ({
  severity: "warning",
  code: "limit-reached",
  params: { limit },
  at: { path, span: null },
});

/** El aviso de que un archivo tiene errores de sintaxis: cuántos y dónde el primero. */
export const syntaxWarning = (path: FilePath, count: number, span: Span): Diagnostic => ({
  severity: "warning",
  code: "syntax-error",
  params: { count },
  at: { path, span },
});

export function lineCount(source: string): number {
  const bom = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (source.length === bom) return 0;
  return lineStartsOf(source).length - (source.endsWith("\n") ? 1 : 0);
}

/**
 * Mete en `result`, que llega sin símbolos ni exportaciones, los que caben. Las exportaciones tienen
 * reservada hasta la mitad del sitio: unos símbolos enormes no las dejan fuera. Devuelve lo que
 * queda libre.
 */
export function fillSymbols(
  result: FileExtraction,
  symbols: ExtractedSymbol[],
  resolved: readonly ExportEntry[],
): { complete: boolean; free: number } {
  const { path } = result.module;
  const warnings = ["symbols", "references"].map((limit) => limitWarning(path, limit));
  const room = MAX_RESULT_BYTES - jsonBytes(result) - jsonBytes(warnings);
  const reserved = whatFits(resolved, Math.floor(room / 2)).bytes;
  // Los de primer nivel salen además en `module.symbolIds`.
  const fitted = whatFits(symbols, room - reserved, ({ id, parentId }) =>
    parentId === null ? jsonBytes(id) + 1 : 0,
  );
  const kept = new Set<SymbolId>(fitted.kept.map((symbol) => symbol.id));
  const entries = resolved.map((entry) =>
    entry.symbolId && !kept.has(entry.symbolId) ? { ...entry, symbolId: null } : entry,
  );
  result.symbols = fitted.kept;
  result.module.symbolIds = fitted.kept
    .filter((symbol) => symbol.parentId === null)
    .map((symbol) => symbol.id);
  const exported = whatFits(entries, room - fitted.bytes);
  result.module.exports = exported.kept;
  return {
    complete: fitted.kept.length === symbols.length && exported.kept.length === entries.length,
    free: room - fitted.bytes - exported.bytes,
  };
}
