// Una sola pasada por todo el árbol, con un cursor y sin recursión: comentarios, atributos, errores
// de sintaxis y, de cada método, su complejidad, sus `throw new` y si tiene `yield`.
import type { CancelSignal, SyntaxTree } from "../../parsing/code-parser";
import { CHECK_EVERY, MAX_THROWS } from "../shared/names";
import { namedChildren, type Range, type SyntaxNode } from "../shared/source";
import type { Directives } from "./prepare";

/** `doc`: documenta, con `///` (una línea) o `/** *\/` (un bloque). */
export interface Trivia extends Range {
  kind: "doc-line" | "doc-block" | "line" | "block" | "directive";
}

/** Lo que se suma a un método mientras se recorre su cuerpo, también lo de sus funciones locales. */
export interface FunctionFacts {
  complexity: number;
  /** Los `throw new` y el `yield` son solo los suyos, no los de lambdas y funciones de dentro. */
  throws: SyntaxNode[];
  isGenerator: boolean;
}

export interface Scan {
  /** Comentarios y directivas, en orden y sin solaparse. */
  trivia: readonly Trivia[];
  /** Lo anterior y los atributos: nada de eso sale en una firma. */
  cuts: readonly Range[];
  /** Los textos, en orden y sin solaparse: sus espacios son suyos. */
  strings: readonly Range[];
  errors: { count: number; first: Range | null };
  /** Los comentarios XML de las ramas que la gramática no lee: solo se quitan del hash. */
  unreadDocs: readonly Range[];
  /** Por el nodo del método o de la función local más externa. */
  functions: ReadonlyMap<number, FunctionFacts>;
}

const DECISIONS: ReadonlySet<string> = new Set([
  "if_statement",
  "for_statement",
  "foreach_statement",
  "while_statement",
  "do_statement",
  "catch_clause",
  "catch_filter_clause",
  "when_clause",
  "conditional_expression",
  "switch_expression_arm",
]);
/** Signos sin nombre que también bifurcan. */
const OPERATORS: ReadonlySet<string> = new Set(["&&", "||", "??"]);

export const CALLABLES: ReadonlySet<string> = new Set([
  "method_declaration",
  "constructor_declaration",
  "operator_declaration",
  "conversion_operator_declaration",
  "destructor_declaration",
  "local_function_statement",
]);
const INNER: ReadonlySet<string> = new Set([
  "lambda_expression",
  "anonymous_method_expression",
  "local_function_statement",
]);

const STRINGS: ReadonlySet<string> = new Set([
  "string_literal",
  "verbatim_string_literal",
  "raw_string_literal",
  "interpolated_string_expression",
  "character_literal",
]);

/** Las líneas de un nodo de comentarios `///`, cada una con lo que es. */
function docLines(source: string, from: number, to: number, out: Trivia[]): void {
  for (let start = from; start < to; ) {
    const newline = source.indexOf("\n", start);
    const stop = newline < 0 || newline >= to ? to : newline;
    let first = start;
    while (first < stop && (source[first] === " " || source[first] === "\t")) first += 1;
    let end = stop;
    while (end > first && " \t\r".includes(source[end - 1] as string)) end -= 1;
    if (end > first) {
      const isDoc = source.startsWith("///", first) && source[first + 3] !== "/";
      out.push({ start: first, end, kind: isDoc ? "doc-line" : "line" });
    }
    start = stop + 1;
  }
}

function commentOf(source: string, from: number, to: number): Trivia {
  let end = to;
  while (end > from && " \t\r\n".includes(source[end - 1] as string)) end -= 1;
  if (source.startsWith("//", from)) return { start: from, end, kind: "line" };
  const isDoc = source.startsWith("/**", from) && source[from + 3] !== "*" && end - from > 4;
  return { start: from, end, kind: isDoc ? "doc-block" : "block" };
}

/** Los comentarios XML que empiezan una línea de `[from, to)`. */
function unreadDocsOf(
  source: string,
  { start: from, end: to }: Range,
  closeAfter: (at: number) => number,
  out: Range[],
): void {
  const lines: Trivia[] = [];
  docLines(source, from, to, lines);
  let end = 0;
  for (const line of lines) {
    if (line.start < end) continue;
    if (line.kind === "doc-line") out.push(line);
    else if (source.startsWith("/**", line.start) && source[line.start + 3] !== "*") {
      const close = closeAfter(line.start + 3);
      if (close < 0 || close + 2 > to) continue;
      end = close + 2;
      out.push({ start: line.start, end });
    }
  }
}

/** En orden; lo que cae dentro de otro, como el comentario de una línea de directiva, sobra. */
function ordered(found: Trivia[]): Trivia[] {
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Trivia[] = [];
  for (const item of found) {
    if (item.start >= (kept.at(-1)?.end ?? 0)) kept.push(item);
  }
  return kept;
}

/** Los rangos de las dos listas, juntando los que se pisan. */
function merged(first: readonly Range[], second: readonly Range[]): Range[] {
  const all = [...first, ...second].sort((a, b) => a.start - b.start);
  const out: Range[] = [];
  for (const { start, end } of all) {
    const last = out.at(-1);
    if (last && start < last.end) last.end = Math.max(last.end, end);
    else out.push({ start, end });
  }
  return out;
}

interface Outer {
  depth: number;
  facts: FunctionFacts;
}

/** ¿Es un `throw new X(…)`, quizá entre paréntesis? */
export function thrownValue(node: SyntaxNode): SyntaxNode | null {
  let value: SyntaxNode | undefined = namedChildren(node)[0];
  while (value?.type === "parenthesized_expression") value = namedChildren(value)[0];
  const isNew =
    value?.type === "object_creation_expression" ||
    value?.type === "implicit_object_creation_expression";
  return isNew ? (value ?? null) : null;
}

export function scanTree(
  source: string,
  tree: SyntaxTree,
  directives: Directives,
  signal: CancelSignal,
): Scan {
  const found: Trivia[] = directives.lines.map((range) => ({ ...range, kind: "directive" }));
  const attributes: Range[] = [];
  const strings: Range[] = [];
  const functions = new Map<number, FunctionFacts>();
  const errors: Scan["errors"] = {
    count: directives.conflicts.length,
    first: directives.conflicts[0] ?? null,
  };
  const unreadDocs: Range[] = [];
  let close = -2;
  // El primer cierre de comentario desde `at`. Se pide siempre hacia delante.
  const closeAfter = (at: number) => {
    if (close !== -1 && close < at) close = source.indexOf("*/", at);
    return close;
  };
  const cursor = tree.walk();
  /** Sin ninguno en todo el árbol, hay trozos que no hace falta recorrer. */
  const hasErrors = tree.rootNode.hasError;
  /** El tipo de cada antepasado. */
  const types: string[] = [];
  let outer: Outer | null = null;
  /** Las profundidades de las lambdas y funciones locales abiertas dentro de `outer`. */
  const inner: number[] = [];
  let errorDepth: number | null = null;
  let depth = 0;
  let visited = 0;

  const fail = () => {
    errors.count += 1;
    if (!errors.first || cursor.startIndex < errors.first.start) {
      errors.first = { start: cursor.startIndex, end: cursor.endIndex };
    }
  };

  const enter = (): boolean => {
    const type = cursor.nodeType;
    types[depth] = type;
    if (type === "documentation_comment") {
      docLines(source, cursor.startIndex, cursor.endIndex, found);
      return false;
    }
    if (type === "comment") {
      found.push(commentOf(source, cursor.startIndex, cursor.endIndex));
      return false;
    }
    if (type.startsWith("preproc_")) {
      // La rama `#else` que la gramática se traga entera.
      if (type === "preproc_else") {
        const range = { start: cursor.startIndex, end: cursor.endIndex };
        found.push({ ...range, kind: "directive" });
        unreadDocsOf(source, range, closeAfter, unreadDocs);
      }
      if (!cursor.nodeIsMissing) return false;
    }
    // Los de dentro de los huecos de otro ya van con él.
    if (STRINGS.has(type) && cursor.startIndex >= (strings.at(-1)?.end ?? 0)) {
      strings.push({ start: cursor.startIndex, end: cursor.endIndex });
    }
    if (errorDepth === null && (type === "ERROR" || cursor.nodeIsMissing)) {
      fail();
      errorDepth = depth;
    }
    if (type === "attribute_list") {
      attributes.push({ start: cursor.startIndex, end: cursor.endIndex });
      // Dentro no hay nada que mirar: un `||` de un atributo no es una bifurcación.
      if (!hasErrors) return false;
    }

    if (outer) {
      const isCase = type === "case" && types[depth - 1] === "switch_section";
      if (cursor.nodeIsNamed ? DECISIONS.has(type) : isCase || OPERATORS.has(type)) {
        outer.facts.complexity += 1;
      } else if (inner.length === 0) {
        if (type === "throw_statement" || type === "throw_expression") {
          const node = cursor.currentNode;
          if (outer.facts.throws.length < MAX_THROWS && thrownValue(node)) {
            outer.facts.throws.push(node);
          }
        } else if (type === "yield_statement") outer.facts.isGenerator = true;
      }
      if (INNER.has(type)) inner.push(depth);
    } else if (CALLABLES.has(type)) {
      const facts = { complexity: 1, throws: [], isGenerator: false };
      functions.set(cursor.nodeId, facts);
      outer = { depth, facts };
    }
    return true;
  };

  const leave = () => {
    if (errorDepth === depth) errorDepth = null;
    if (inner.at(-1) === depth) inner.pop();
    if (outer?.depth === depth) outer = null;
  };

  try {
    walking: for (;;) {
      visited += 1;
      if (visited % CHECK_EVERY === 0 && signal.aborted) break;
      if (enter() && cursor.gotoFirstChild()) {
        depth += 1;
        continue;
      }
      leave();
      while (!cursor.gotoNextSibling()) {
        if (!cursor.gotoParent()) break walking;
        depth -= 1;
        leave();
      }
    }
  } finally {
    cursor.delete();
  }

  const trivia = ordered(found);
  return { trivia, cuts: merged(trivia, attributes), strings, errors, functions, unreadDocs };
}
