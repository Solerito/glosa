// Lo que se lee de un nodo de TypeScript o JavaScript. Lo común está en `shared/source.ts`.
import type { Span } from "../../model/project";
import { firstIndex, namedChildren, type Range, type SyntaxNode, spanOf } from "../shared/source";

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

/** Lo que la gramática mete dentro de la función en `await f<T>()`, `!f<T>()` o `` f<T[]>`x` ``. */
const AROUND = new Set([
  "await_expression",
  "unary_expression",
  "update_expression",
  "assignment_expression",
  "instantiation_expression",
]);
/** Más capas no las escribe nadie. */
const MAX_AROUND = 32;

/** Las expresiones que son una función. */
export const FUNCTION_VALUES: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "generator_function",
  "function",
]);

/**
 * A quién se llama, visto desde el nodo `function` de una llamada. Con tipos, la gramática agrupa
 * mal: en `n + await f<T>()` lo llamado es `n + await f`, y sin paréntesis no puede serlo.
 */
export function calledNode(written: SyntaxNode): SyntaxNode {
  let node = written;
  for (let level = 0; level < MAX_AROUND; level += 1) {
    // Entre paréntesis está escrito así: `(await f)()` no llama a `f`.
    if (node.type === "parenthesized_expression") break;
    const isAround = AROUND.has(node.type) || WRAPPERS.has(node.type);
    if (!isAround && node.type !== "binary_expression") break;
    const children = namedChildren(node);
    let inner: SyntaxNode | null | undefined = children[0];
    const onRight = node.type === "assignment_expression" || node.type === "binary_expression";
    if (onRight) inner = node.childForFieldName("right");
    else if (node.type === "type_assertion") inner = children.at(-1);
    if (!inner) break;
    node = inner;
  }
  return unwrap(node);
}

const WORD_END = /[\p{L}\p{N}_$]$/u;
const WORD_START = /^[\p{L}\p{N}_$]/u;
const SIGN_END = /[+\-*/%<>=!&|^?.~]$/;
const SIGN_START = /^[+\-*/%<>=!&|^?.~]/;

/** ¿Pegados se leerían como otra cosa? `a b`, y `- -1`, que daría `--1`. */
const fuses = (before: string, after: string) =>
  (WORD_END.test(before) && WORD_START.test(after)) ||
  (SIGN_END.test(before) && SIGN_START.test(after));

const isBlank = (char: string) => char === " " || char === "\t" || char === "\r";

/** Sin los espacios del final. A mano: una expresión regular retrocedería. */
function trimmedEnd(text: string): string {
  let end = text.length;
  while (end > 0 && isBlank(text.charAt(end - 1))) end -= 1;
  return text.slice(0, end);
}

/**
 * El texto de un nodo sin los comentarios que lleva dentro. La línea que solo tenía uno se va con
 * él, y lo demás queda como está escrito. `comments`, en orden.
 */
export function uncommented(source: string, node: SyntaxNode, comments: readonly Range[]): string {
  const { startIndex, endIndex } = node;
  let at = startIndex;
  let next = firstIndex(comments, (comment) => comment.end > startIndex);
  let comment = comments[next];
  if (!comment || comment.start >= endIndex) return source.slice(startIndex, endIndex);
  // Por trozos: leer el texto acumulado en cada comentario costaría el cuadrado.
  const parts: string[] = [];
  let space = "";
  const keep = (to: number) => {
    const chunk = trimmedEnd(source.slice(at, Math.max(at, to)));
    if (!chunk) return;
    parts.push(space + chunk);
    space = "";
  };
  for (; comment && comment.start < endIndex; comment = comments[next]) {
    keep(comment.start);
    at = comment.end;
    next += 1;
    let after = at;
    while (isBlank(source.charAt(after))) after += 1;
    const before = parts.at(-1) ?? "";
    // Solo en su línea: se va la línea entera.
    if (before.endsWith("\n") && source.charAt(after) === "\n") at = after + 1;
    else if (fuses(before.slice(-2), source.slice(at, at + 2))) space = " ";
  }
  keep(endIndex);
  return trimmedEnd(parts.join(""));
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
