// Una sola pasada por todo el árbol, con un cursor y sin recursión: comentarios, errores de sintaxis,
// sangrías que no casan, lo que no cuenta para el `hashText` y, de cada función, su complejidad, sus
// `raise` y si tiene `yield`.
import type { CancelSignal, SyntaxTree } from "../../parsing/code-parser";
import { CHECK_EVERY, MAX_THROWS } from "../shared/names";
import {
  firstChildOf,
  firstIndex,
  isSpace,
  lineAt,
  namedChildren,
  type Range,
  type SyntaxNode,
} from "../shared/source";
import { isDocstring } from "./docstring";

/** Lo que se suma a una función mientras se recorre su cuerpo, también lo de sus funciones locales. */
export interface FunctionFacts {
  complexity: number;
  /** Los `raise` y el `yield` son solo los suyos, no los de las funciones de dentro (R9). */
  raises: SyntaxNode[];
  isGenerator: boolean;
}

export interface Scan {
  /** Comentarios y `\` de fin de línea, en orden: no salen en las firmas ni alargan un `span`. */
  cuts: Range[];
  /** Lo que no cambia el `hashText`: los docstrings y el blanco tras el `:` de una cabecera (R16). */
  hashCuts: Range[];
  errors: { count: number; first: SyntaxNode | null };
  /** Sentencias sangradas donde no toca: la gramática las pone en otro sitio y no se declaran. */
  misplaced: ReadonlySet<number>;
  /** Por el nodo de la función o la lambda más externa. */
  functions: ReadonlyMap<number, FunctionFacts>;
  /** Dónde está cada `__all__` del código, también los de dentro de una función o un bucle. */
  allUses: readonly number[];
}

const DECISIONS: ReadonlySet<string> = new Set([
  "if_statement",
  "elif_clause",
  "for_statement",
  "while_statement",
  "except_clause",
  "case_clause",
  "boolean_operator",
  "conditional_expression",
  "for_in_clause",
  "if_clause",
]);
/** Lo que es de Python 2 y la gramática admite sin quejarse (R17). */
const PYTHON_2: ReadonlySet<string> = new Set(["print_statement", "exec_statement"]);

const isPython2 = (node: SyntaxNode): boolean =>
  node.type === "raise_statement"
    ? node.namedChildren.some((child) => child.type === "expression_list")
    : node.children.some((child) => child.type === "<>");

/**
 * Para Python un `\r` solo acaba la línea y para la gramática no: lo que sigue en el comentario es
 * código que no se ha leído.
 */
function hidesLines(comment: string): boolean {
  const at = comment.indexOf("\r");
  return at >= 0 && comment.slice(at).trim() !== "";
}

/** La sangría de una línea, con el tabulador a 8 y a 1: Python exige que las dos cuentas casen. */
interface Indent {
  wide: number;
  narrow: number;
  /** Dónde acaba. */
  end: number;
}

function indentAt(source: string, lineStart: number): Indent {
  let wide = 0;
  let narrow = 0;
  let at = lineStart;
  for (; at < source.length; at += 1) {
    const char = source.charAt(at);
    if (char === " ") {
      wide += 1;
      narrow += 1;
    } else if (char === "\t") {
      wide += 8 - (wide % 8);
      narrow += 1;
    } else if (char === "\f") {
      wide = 0;
      narrow = 0;
    } else if (char !== "\uFEFF") break;
  }
  return { wide, narrow, end: at };
}

interface Outer {
  /** Profundidad de su cuerpo. */
  depth: number;
  facts: FunctionFacts;
}

class Walk {
  readonly cuts: Range[] = [];
  readonly hashCuts: Range[] = [];
  readonly misplaced = new Set<number>();
  readonly functions = new Map<number, FunctionFacts>();
  readonly allUses: number[] = [];
  count = 0;
  first: SyntaxNode | null = null;
  private readonly indents = new Map<number, Indent>();
  private readonly source: string;
  private readonly lineStarts: readonly number[];

  constructor(source: string, lineStarts: readonly number[]) {
    this.source = source;
    this.lineStarts = lineStarts;
  }

  fail(node: SyntaxNode): void {
    this.count += 1;
    if (!this.first || node.startIndex < this.first.startIndex) this.first = node;
  }

  private indentOf(position: number): Indent {
    const line = lineAt(this.lineStarts, position);
    let indent = this.indents.get(line);
    if (!indent) {
      indent = indentAt(this.source, this.lineStarts[line] ?? 0);
      this.indents.set(line, indent);
    }
    return indent;
  }

  /** La primera posición desde `at` que no es blanco ni `;`. */
  private after(at: number): number {
    let next = at;
    while (next < this.source.length && (isSpace(this.source, next) || this.source[next] === ";")) {
      next += 1;
    }
    return next;
  }

  private before(at: number): number {
    let previous = at;
    while (
      previous > 0 &&
      (isSpace(this.source, previous - 1) || this.source[previous - 1] === ";")
    ) {
      previous -= 1;
    }
    return previous;
  }

  /** Las sentencias del módulo o de un bloque. `header` es de quién es el bloque. */
  block(node: SyntaxNode, header: SyntaxNode | null): void {
    const statements = namedChildren(node);
    // Un bloque vacío no existe: es una sangría que no casa.
    if (header && statements.length === 0) this.fail(node);
    this.indentation(statements, header);

    const isDefinition =
      header?.type === "function_definition" || header?.type === "class_definition";
    if (header && isDefinition) {
      const colon = header.children.find((child) => child.type === ":");
      if (colon) {
        let end = colon.endIndex;
        while (end < this.source.length && isSpace(this.source, end)) end += 1;
        this.hashCuts.push({ start: colon.endIndex, end });
      }
    }

    let previous: SyntaxNode | null = null;
    for (const statement of statements) {
      if (isDocstring(this.source, statement)) {
        if (!previous && isDefinition) {
          this.hashCuts.push({ start: statement.startIndex, end: this.after(statement.endIndex) });
        } else if (previous && declaresAttribute(previous)) {
          this.hashCuts.push({ start: this.before(statement.startIndex), end: statement.endIndex });
        }
      }
      previous = statement;
    }
  }

  private indentation(statements: readonly SyntaxNode[], header: SyntaxNode | null): void {
    const outer = header ? this.indentOf(header.startIndex) : null;
    let expected: { wide: number; narrow: number } | null = header ? null : { wide: 0, narrow: 0 };
    for (const statement of statements) {
      if (statement.isError) continue;
      const indent = this.indentOf(statement.startIndex);
      // Detrás de `;` o de `:` no hay sangría que mirar.
      if (indent.end !== statement.startIndex) continue;
      if (!expected) {
        expected = indent;
        if (outer && !(indent.wide > outer.wide && indent.narrow > outer.narrow)) {
          this.fail(statement);
        }
      } else if (indent.wide !== expected.wide) {
        this.misplaced.add(statement.id);
        this.fail(statement);
      } else if (indent.narrow !== expected.narrow) this.fail(statement);
    }
  }

  decide(outer: Outer): void {
    outer.facts.complexity += 1;
  }

  raise(outer: Outer, node: SyntaxNode): void {
    if (outer.facts.raises.length < MAX_THROWS) outer.facts.raises.push(node);
  }
}

/** ¿Lo que va debajo de esta sentencia puede documentarla? */
export function declaresAttribute(statement: SyntaxNode): boolean {
  if (statement.type === "type_alias_statement") return true;
  return statement.type === "expression_statement"
    ? firstChildOf(statement)?.type === "assignment"
    : false;
}

export function scanTree(
  source: string,
  lineStarts: readonly number[],
  tree: SyntaxTree,
  signal: CancelSignal,
): Scan {
  const walk = new Walk(source, lineStarts);
  const cursor = tree.walk();
  /** Para no mirar cada identificador de un archivo que no lo nombra. */
  const namesAll = source.includes("__all__");
  /** El tipo y el nodo de cada antepasado que puede tener bloques. */
  const ancestors: (SyntaxNode | null)[] = [];
  let outer: Outer | null = null;
  /** Las profundidades de las funciones, lambdas y clases abiertas dentro de `outer`. */
  const inner: number[] = [];
  let errorDepth: number | null = null;
  let depth = 0;
  let visited = 0;

  const enter = (): boolean => {
    const type = cursor.nodeType;
    ancestors[depth] = null;
    if (type === "comment" || type === "line_continuation") {
      walk.cuts.push({ start: cursor.startIndex, end: cursor.endIndex });
      if (type === "comment" && hidesLines(source.slice(cursor.startIndex, cursor.endIndex))) {
        walk.fail(cursor.currentNode);
      }
      return false;
    }
    if (errorDepth === null && (type === "ERROR" || cursor.nodeIsMissing)) {
      walk.fail(cursor.currentNode);
      errorDepth = depth;
    }
    if (!cursor.nodeIsNamed) return true;
    if (namesAll && type === "identifier") {
      const start = cursor.startIndex;
      const isAll = source.startsWith("__all__", start) && cursor.endIndex - start === 7;
      if (isAll) walk.allUses.push(start);
    }
    if (PYTHON_2.has(type)) walk.fail(cursor.currentNode);
    else if (type === "raise_statement" || type === "comparison_operator") {
      const node = cursor.currentNode;
      if (isPython2(node)) walk.fail(node);
    }

    const parent = depth > 0 ? (ancestors[depth - 1] ?? null) : null;
    const isBody = parent !== null && cursor.currentFieldName === "body";
    if (isBody && parent.type !== "class_definition") {
      if (parent.type === "function_definition" || parent.type === "lambda") {
        if (!outer) {
          const facts = { complexity: 1, raises: [], isGenerator: false };
          walk.functions.set(parent.id, facts);
          outer = { depth, facts };
        } else inner.push(depth);
      }
    } else if (isBody && outer) inner.push(depth);

    if (outer) {
      if (DECISIONS.has(type)) walk.decide(outer);
      else if (inner.length === 0) {
        if (type === "raise_statement") walk.raise(outer, cursor.currentNode);
        else if (type === "yield") outer.facts.isGenerator = true;
      }
    }

    if (type === "module") walk.block(cursor.currentNode, null);
    else if (type === "block") walk.block(cursor.currentNode, parent);
    // Solo los que pueden ser padres de un cuerpo: pedir cada nodo costaría varias veces más.
    if (
      type === "function_definition" ||
      type === "class_definition" ||
      type === "lambda" ||
      type.endsWith("_clause") ||
      type.endsWith("_statement")
    ) {
      ancestors[depth] = cursor.currentNode;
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

  walk.hashCuts.sort((a, b) => a.start - b.start);
  return {
    cuts: walk.cuts,
    hashCuts: walk.hashCuts,
    errors: { count: walk.count, first: walk.first },
    misplaced: walk.misplaced,
    functions: walk.functions,
    allUses: walk.allUses,
  };
}

/** El índice del primer trozo que acaba después de `position`. */
export const cutAfter = (cuts: readonly Range[], position: number): number =>
  firstIndex(cuts, (cut) => cut.end > position);
