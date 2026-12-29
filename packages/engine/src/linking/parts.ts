// Un tipo escrito en varias partes tiene una sola visibilidad: la de las que la escriben. No conoce
// ningún lenguaje: el adaptador dice qué partes no la escriben y vuelve a decir qué se exporta.

import type { ExtractedSymbol, FileExtraction, HasParts, LinkHints } from "../adapters/types";
import type { LanguageId, SymbolId, Visibility } from "../model/project";
import { type Group, isType, type Tables } from "./tables";

/** De menos a más visible. */
const VISIBILITY: readonly Visibility[] = ["private", "internal", "protected", "public"];

/** Lo que ha cambiado de un símbolo. */
export type Revised = Pick<ExtractedSymbol, "id" | "visibility" | "exported">;

/** Las partes de cada tipo: las de un mismo grupo con los mismos genéricos. */
function partsOf(tables: Tables): ExtractedSymbol[][] {
  const found = new Map<Group, Map<number, ExtractedSymbol[]>>();
  for (const { extraction } of tables.modules) {
    for (const symbol of extraction.symbols) {
      if (!isType(symbol) || !symbol.modifiers.includes("partial")) continue;
      const group = tables.groupOf(symbol.id) as Group;
      const byArity = found.get(group) ?? new Map<number, ExtractedSymbol[]>();
      found.set(group, byArity);
      const arity = symbol.typeParameters.length;
      const parts = byArity.get(arity);
      if (parts) parts.push(symbol);
      else byArity.set(arity, [symbol]);
    }
  }
  return [...found.values()].flatMap((byArity) => [...byArity.values()]);
}

/**
 * La que le toca a cada parte que no la tiene ya. Sin ninguna escrita, la de por defecto se queda;
 * si dos se contradicen, que no compila, la menos visible.
 */
function visibilitiesOf(tables: Tables): Map<SymbolId, Visibility> {
  const found = new Map<SymbolId, Visibility>();
  const unwritten = new Set<SymbolId>();
  for (const { extraction } of tables.modules) {
    const hinted: FileExtraction & LinkHints = extraction;
    for (const id of hinted.unwritten ?? []) unwritten.add(id);
  }
  for (const parts of partsOf(tables)) {
    let least = VISIBILITY.length;
    for (const { id, visibility } of parts) {
      if (!unwritten.has(id)) least = Math.min(least, VISIBILITY.indexOf(visibility));
    }
    const target = VISIBILITY[least];
    if (!target) continue;
    for (const { id, visibility } of parts) if (visibility !== target) found.set(id, target);
  }
  return found;
}

/**
 * Las extracciones con la visibilidad de cada parte, y lo que ha cambiado; `null` si nada. No
 * modifica lo que recibe.
 */
export function completeParts(
  tables: Tables,
  adapters: readonly ({ id: LanguageId } & HasParts)[],
): { extractions: FileExtraction[]; revised: Revised[] } | null {
  const visibilities = visibilitiesOf(tables);
  if (visibilities.size === 0) return null;
  const revised: Revised[] = [];
  const extractions = tables.modules.map(({ extraction }) => {
    if (!extraction.symbols.some(({ id }) => visibilities.has(id))) return extraction;
    const symbols = extraction.symbols.map((symbol) => {
      const visibility = visibilities.get(symbol.id);
      return visibility ? { ...symbol, visibility } : symbol;
    });
    const adapter = adapters.find(({ id }) => id === extraction.module.language);
    const changed = { ...extraction, symbols };
    const done = adapter?.republish?.(changed) ?? changed;
    for (const [at, { id, visibility, exported }] of done.symbols.entries()) {
      const before = extraction.symbols[at] as ExtractedSymbol;
      if (before.visibility !== visibility || before.exported !== exported) {
        revised.push({ id, visibility, exported });
      }
    }
    return done;
  });
  return { extractions, revised };
}
