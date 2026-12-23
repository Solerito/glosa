// Lo que se lee de un nodo y del texto. Ningún recorrido es recursivo.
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

/** Sin comentarios: tree-sitter los cuelga de cualquier sitio. */
export const namedChildren = (node: SyntaxNode): SyntaxNode[] =>
  node.namedChildren.filter((child) => child.type !== "comment");

export const hasToken = (node: SyntaxNode, token: string): boolean =>
  node.children.some((child) => child.type === token);

/** Un nombre entre comillas va sin ellas; los demás, como están escritos. */
export function nameSpanOf(node: SyntaxNode): Span {
  const span = spanOf(node);
  if (node.type !== "string" || span.endOffset - span.startOffset < 2) return span;
  return {
    ...span,
    startColumn: span.startColumn + 1,
    endColumn: span.endColumn - 1,
    startOffset: span.startOffset + 1,
    endOffset: span.endOffset - 1,
  };
}

/** Envoltorios que no cambian el valor: `(f) as Fn` sigue siendo una función. */
const WRAPPERS = new Set([
  "parenthesized_expression",
  "as_expression",
  "satisfies_expression",
  "non_null_expression",
  "type_assertion",
]);

export function unwrap(node: SyntaxNode): SyntaxNode {
  let current = node;
  while (WRAPPERS.has(current.type)) {
    const inner = namedChildren(current);
    const next = current.type === "type_assertion" ? inner.at(-1) : inner[0];
    if (!next) break;
    current = next;
  }
  return current;
}

/** El texto de una cadena, o de una plantilla sin nada que calcular. `null` si no es fijo. */
export function literalText(source: string, node: SyntaxNode): string | null {
  const isTemplate = node.type === "template_string";
  if (!isTemplate && node.type !== "string") return null;
  if (isTemplate && node.namedChildren.some((child) => child.type === "template_substitution")) {
    return null;
  }
  return source.slice(node.startIndex + 1, node.endIndex - 1);
}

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
): string {
  let out = "";
  let space = false;
  let afterCut = false;
  let next = firstIndex(cuts, (cut) => cut.end > start);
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
    if (isSpace(source, at)) {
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
  if (out.length <= MAX_SIGNATURE) return out;
  return `${withoutHalfPair(out.slice(0, MAX_SIGNATURE - 1))}…`;
}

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
