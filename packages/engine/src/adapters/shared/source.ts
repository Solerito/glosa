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

const QUOTES: ReadonlySet<string> = new Set(['"', "'", "`"]);

/**
 * Dónde acaba el texto entre comillas que empieza en `at`, si se cierra en su línea, o hasta dónde
 * se ha mirado si no: desde ahí no vale la pena buscar otra vez.
 */
function quoted(source: string, at: number): { end: number; isClosed: boolean } {
  const quote = source.charAt(at);
  const mark = source.startsWith(quote.repeat(3), at) ? quote.repeat(3) : quote;
  // En una `@"…"` de C# la barra no escapa.
  const before = source.slice(Math.max(at - 2, 0), at);
  const isVerbatim = before.endsWith("@") || before === "@$";
  const limit = Math.min(source.length, at + 2 * MAX_SIGNATURE);
  let next = at + mark.length;
  for (; next < limit; next += 1) {
    const char = source.charAt(next);
    if (char === "\n" || char === "\r") break;
    if (char === "\\" && !isVerbatim) {
      // Con la barra al final, el texto sigue en otra línea: aquí no se cierra.
      const after = source.charAt(next + 1);
      if (after === "\n" || after === "\r") break;
      next += 1;
    } else if (source.startsWith(mark, next)) return { end: next + mark.length, isClosed: true };
  }
  return { end: next, isClosed: false };
}

/**
 * El texto de `[start, end)` en una línea y sin los trozos de `cuts`, ordenados por `start`. Los
 * espacios de dentro de un texto entre comillas son suyos y no se juntan.
 * Recortado a 1.000 caracteres: no se lee más de lo que hace falta. Sin `isCapped`, entero, para un
 * tipo o un valor, que no se recortan.
 */
export function oneLine(
  source: string,
  start: number,
  end: number,
  cuts: readonly Range[],
  /** Trozos cuyos espacios son suyos, como los textos: se copian tal cual. En orden. */
  kept: readonly Range[] = [],
  isCapped = true,
): string {
  const max = isCapped ? MAX_SIGNATURE : Number.POSITIVE_INFINITY;
  let out = "";
  let space = false;
  let afterCut = false;
  let next = firstIndex(cuts, (cut) => cut.end > start);
  let keeping = firstIndex(kept, (range) => range.end > start);
  let at = start;
  let quotedUntil = start;
  const unclosed = new Map<string, number>();
  while (at < end && out.length <= max) {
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
    const mark = source.charAt(at);
    const isGiven = (kept[keeping]?.start ?? Number.POSITIVE_INFINITY) <= at;
    if (!isGiven && at >= quotedUntil && QUOTES.has(mark) && at >= (unclosed.get(mark) ?? 0)) {
      const found = quoted(source, at);
      if (found.isClosed) quotedUntil = found.end;
      else unclosed.set(mark, found.end);
    }
    const isKept = isGiven || at < quotedUntil;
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
  return isCapped ? capped(out) : out;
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
