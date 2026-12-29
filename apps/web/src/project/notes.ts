/**
 * Lo que el modelo sabe de líneas concretas de un símbolo: a qué llama (la primera vez) y qué lanza. Son las notas al
 * margen de su código; nada se inventa.
 */
import type { SymbolNode } from "@glosa/engine";
import type { ReferenceData, SymbolEntry } from "./reference";

export const MAX_NOTES = 24;
/** Una llamada que ocupa más se señala solo en su primera línea. */
const MAX_NOTE_LINES = 8;

export interface LineNote {
  startLine: number;
  endLine: number;
  calls: { id: string; name: string; certain: boolean }[];
  throws: string[];
}

export function lineNotes(
  data: ReferenceData,
  declarations: readonly SymbolNode[],
): { notes: LineNote[]; cut: boolean } {
  const byRange = new Map<string, LineNote>();
  const at = (startLine: number, last: number) => {
    const endLine = last - startLine < MAX_NOTE_LINES ? last : startLine;
    const key = `${startLine}-${endLine}`;
    let note = byRange.get(key);
    if (!note) {
      note = { startLine, endLine, calls: [], throws: [] };
      byRange.set(key, note);
    }
    return note;
  };

  for (const declaration of declarations) {
    for (const { at: where, targets, confidence } of data.relations.get(declaration.id) ?? []) {
      for (const target of targets) {
        if (target.kind !== "symbol") continue;
        const entry: SymbolEntry | undefined = data.symbols.get(target.id);
        const name = entry?.symbol.title ?? entry?.symbol.declarations[0]?.qualifiedName;
        if (name === undefined) continue;
        const { calls } = at(where.span.startLine, where.span.endLine);
        if (calls.some((call) => call.name === name)) continue;
        calls.push({ id: target.id, name, certain: confidence === "exact" });
      }
    }
    for (const { type, span } of declaration.callable?.throws ?? []) {
      at(span.startLine, span.endLine).throws.push(type ?? "");
    }
  }

  const notes = [...byRange.values()].sort(
    (a, b) => a.startLine - b.startLine || a.endLine - b.endLine,
  );
  return { notes: notes.slice(0, MAX_NOTES), cut: notes.length > MAX_NOTES };
}
