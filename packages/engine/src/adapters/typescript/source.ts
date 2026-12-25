// Lo que se lee de un nodo de TypeScript o JavaScript. Lo común está en `shared/source.ts`.
import type { Span } from "../../model/project";
import { namedChildren, type SyntaxNode, spanOf } from "../shared/source";

export {
  firstIndex,
  isBroken,
  isSpace,
  namedChildren,
  oneLine,
  type Range,
  rangeOf,
  type SyntaxNode,
  spanOf,
  trimSignature,
  withoutHalfPair,
} from "../shared/source";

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
