// Lo que se lee de un nodo y del texto, igual para todos los lenguajes. Ningún recorrido es recursivo.
import type { Span } from "../../model/project";
import type { SyntaxTree } from "../../parsing/code-parser";

export type SyntaxNode = SyntaxTree["rootNode"];

export interface Range {
  start: number;
  end: number;
}

export function spanOf(node: SyntaxNode): Span {
  const { startPosition: from, endPosition: to } = node;
  return {
    startLine: from.row + 1,
    startColumn: from.column,
    endLine: to.row + 1,
    endColumn: to.column,
    startOffset: node.startIndex,
    endOffset: node.endIndex,
  };
}

export const rangeOf = (node: SyntaxNode): Range => ({
  start: node.startIndex,
  end: node.endIndex,
});

export const isBroken = (node: SyntaxNode): boolean =>
  node.isError || node.isMissing || node.hasError;

/** Lo que tree-sitter cuelga de cualquier sitio: comentarios y, en Python, la `\` de fin de línea. */
const EXTRAS: ReadonlySet<string> = new Set(["comment", "line_continuation"]);

export const namedChildren = (node: SyntaxNode): SyntaxNode[] =>
  node.namedChildren.filter((child) => !EXTRAS.has(child.type));

/** El primero que no es un comentario ni una `\`. */
export const firstChildOf = (node: SyntaxNode): SyntaxNode | null => namedChildren(node)[0] ?? null;

/** El índice del primer elemento que cumple `after`, en una lista donde los que cumplen van al final. */
export function firstIndex<T>(items: readonly T[], after: (item: T) => boolean): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (after(items[middle] as T)) high = middle;
    else low = middle + 1;
  }
  return low;
}

export function isSpace(source: string, at: number): boolean {
  const code = source.charCodeAt(at);
  // Los de control también: en una línea no pintan nada y en JSON ocupan seis veces más.
  return code <= 32 || code === 127 || (code > 127 && /\s/.test(source.charAt(at)));
}

const MAX_SIGNATURE = 1000;
const WORD = /[\p{L}\p{N}_$]/u;

/**
 * El texto de `[start, end)` en una línea y sin los trozos de `cuts`, ordenados por `start`.
 * Recortado a 1.000 caracteres: no se lee más de lo que hace falta.
 */
export function oneLine(
  source: string,
  start: number,
  end: number,
  cuts: readonly Range[],
  /** Trozos cuyos espacios son suyos, como los textos: se copian tal cual. En orden. */
  kept: readonly Range[] = [],
): string {
  let out = "";
  let space = false;
  let afterCut = false;
  let next = firstIndex(cuts, (cut) => cut.end > start);
  let keeping = firstIndex(kept, (range) => range.end > start);
  let at = start;
  while (at < end && out.length <= MAX_SIGNATURE) {
    const cut = cuts[next];
    if (cut && cut.start <= at) {
      if (cut.end > at) {
        at = cut.end;
        afterCut = true;
      }
      next += 1;
      continue;
    }
    while ((kept[keeping]?.end ?? Number.POSITIVE_INFINITY) <= at) keeping += 1;
    const isKept = (kept[keeping]?.start ?? Number.POSITIVE_INFINITY) <= at;
    if (!isKept && isSpace(source, at)) {
      // El hueco que deja un corte se va con él: `(@a x)` queda `(x)`.
      space ||= !afterCut;
    } else {
      const char = source.charAt(at);
      const glued = afterCut && WORD.test(out.slice(-1)) && WORD.test(char);
      if (out !== "" && (space || glued)) out += " ";
      out += char;
      space = false;
      afterCut = false;
    }
    at += 1;
  }
  return capped(out);
}

/** Una firma, o un trozo de ella, con su tope. */
export const capped = (text: string): string =>
  text.length <= MAX_SIGNATURE ? text : `${withoutHalfPair(text.slice(0, MAX_SIGNATURE - 1))}…`;

/** Cortar puede partir un emoji por la mitad. */
export function withoutHalfPair(text: string): string {
  const last = text.charCodeAt(text.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? text.slice(0, -1) : text;
}

/** Quita el `=`, `;` o `,` que queda al cortar antes del valor. */
export function trimSignature(text: string): string {
  let end = text.length;
  while (end > 0 && "=;, ".includes(text.charAt(end - 1))) end -= 1;
  return text.slice(0, end);
}

export function lineStartsOf(source: string): number[] {
  const starts = [0];
  for (let at = source.indexOf("\n"); at >= 0; at = source.indexOf("\n", at + 1)) {
    starts.push(at + 1);
  }
  return starts;
}

export function lineAt(starts: readonly number[], position: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((starts[middle] ?? 0) <= position) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** El span de `[start, end)`. `starts`, los de `lineStartsOf`. */
export function spanBetween(starts: readonly number[], { start, end }: Range): Span {
  const from = lineAt(starts, start);
  const to = lineAt(starts, end);
  return {
    startLine: from + 1,
    startColumn: start - (starts[from] ?? 0),
    endLine: to + 1,
    endColumn: end - (starts[to] ?? 0),
    startOffset: start,
    endOffset: end,
  };
}
