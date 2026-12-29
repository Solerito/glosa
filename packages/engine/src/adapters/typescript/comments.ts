// Los comentarios salen del árbol: un `/**` dentro de una cadena o una expresión regular no lo es.
import type { SyntaxTree } from "../../parsing/code-parser";
import { firstIndex, isSpace, type Range } from "./source";

export interface Comment extends Range {
  /** `/** … *\/`, el único que documenta. */
  doc: boolean;
  /** `// …`, el único que puede ir entre un `/** *\/` y lo que documenta. */
  line: boolean;
}

export interface Scanned {
  comments: Comment[];
  /** Las expresiones regulares con una comilla dentro, que no abre un texto. En orden. */
  regexes: Range[];
}

const QUOTE = /["'`]/g;

/**
 * Dónde hay que mirar: cada `//` y `/*`, y en las líneas con una comilla entre dos barras, todas
 * ellas, que pueden ser de una expresión regular.
 */
function marksOf(source: string): number[] {
  const marks: number[] = [];
  /** Las barras de la línea en la que se está, y la siguiente comilla tras la primera. */
  let slashes: number[] = [];
  let end = -1;
  let quote = -1;
  const flush = () => {
    const hasQuote = quote >= 0 && quote < (slashes.at(-1) ?? 0);
    for (const at of slashes) {
      const next = source.charAt(at + 1);
      if (hasQuote || next === "/" || next === "*") marks.push(at);
    }
    slashes = [];
  };
  for (let at = source.indexOf("/"); at >= 0; at = source.indexOf("/", at + 1)) {
    if (at > end) {
      flush();
      end = source.indexOf("\n", at);
      if (end < 0) end = source.length;
      // Solo se busca hacia delante: en una línea sin comillas, la siguiente vale para más.
      if (quote < at) {
        QUOTE.lastIndex = at;
        quote = QUOTE.exec(source)?.index ?? source.length;
      }
    }
    slashes.push(at);
  }
  flush();
  return marks;
}

/** Recorre solo las ramas donde hay algo que mirar: entrar en todas cuesta demasiado. */
export function scanComments(source: string, tree: SyntaxTree): Scanned {
  const marks = marksOf(source);
  const comments: Comment[] = [];
  const regexes: Range[] = [];
  const found = { comments, regexes };
  if (marks.length === 0) return found;

  const cursor = tree.walk();
  try {
    let mark = 0;
    for (;;) {
      const start = cursor.startIndex;
      // En preorden los inicios no retroceden, así que el puntero solo avanza.
      while ((marks[mark] ?? Infinity) < start) mark += 1;
      if (mark >= marks.length) return found;
      if ((marks[mark] ?? Infinity) < cursor.endIndex) {
        if (cursor.nodeType === "comment") {
          const end = cursor.endIndex;
          const doc = source.startsWith("/**", start) && !source.startsWith("/**/", start);
          comments.push({ start, end, doc, line: source.startsWith("//", start) });
        } else if (cursor.nodeType === "regex") {
          const end = cursor.endIndex;
          // Solo en ella: buscar desde aquí en el resto del archivo sería cuadrático.
          QUOTE.lastIndex = 0;
          if (QUOTE.test(source.slice(start, end))) regexes.push({ start, end });
        } else if (cursor.gotoFirstChild()) continue;
      }
      while (!cursor.gotoNextSibling()) {
        if (!cursor.gotoParent()) return found;
      }
    }
  } finally {
    cursor.delete();
  }
}

/**
 * Cuánto blanco hay a cada lado de un comentario. Se mira una sola vez por comentario: puede haber
 * 1 MB de saltos y preguntarlo miles de símbolos.
 */
export class Gaps {
  private readonly source: string;
  private readonly ends = new Map<Comment, number>();
  private readonly starts = new Map<Comment, number>();
  /** El `/** *\/` al que llevan los `//` que acaban en cada uno. */
  readonly docs = new Map<Comment, Comment | null>();

  constructor(source: string) {
    this.source = source;
  }

  /** La primera posición detrás del comentario que no es blanco. */
  after(comment: Comment): number {
    let at = this.ends.get(comment);
    if (at === undefined) {
      at = comment.end;
      while (at < this.source.length && isSpace(this.source, at)) at += 1;
      this.ends.set(comment, at);
    }
    return at;
  }

  /** Dónde empieza el blanco que tiene delante. */
  before(comment: Comment): number {
    let at = this.starts.get(comment);
    if (at === undefined) {
      at = comment.start;
      while (at > 0 && isSpace(this.source, at - 1)) at -= 1;
      this.starts.set(comment, at);
    }
    return at;
  }
}

/** El `/** *\/` que precede a `position` con solo espacios y `//` en medio. */
export function docBefore(
  gaps: Gaps,
  comments: readonly Comment[],
  position: number,
): Comment | null {
  let at = firstIndex(comments, (item) => item.end > position) - 1;
  const last = comments[at];
  if (!last || gaps.after(last) < position) return null;
  // Se guarda: puede haber miles de `//` y preguntarlo miles de nombres de un patrón.
  let found = gaps.docs.get(last);
  if (found === undefined) {
    let current = last;
    while (current.line) {
      const previous = comments[at - 1];
      if (!previous || gaps.after(previous) < current.start) break;
      current = previous;
      at -= 1;
    }
    found = current.doc ? current : null;
    gaps.docs.set(last, found);
  }
  return found;
}

/**
 * El último `/** *\/` dentro de `[start, end)` que no esté dentro de un decorador. Los decoradores
 * vienen en orden y pueden ser miles.
 */
export function docInside(
  comments: readonly Comment[],
  { start, end }: Range,
  decorators: readonly Range[],
): Comment | null {
  let at = firstIndex(comments, (item) => item.start >= end) - 1;
  for (; at >= 0; at -= 1) {
    const comment = comments[at] as Comment;
    if (comment.start < start) return null;
    const around = decorators[firstIndex(decorators, (item) => item.start > comment.start) - 1];
    if (comment.doc && !(around && comment.end <= around.end)) return comment;
  }
  return null;
}
