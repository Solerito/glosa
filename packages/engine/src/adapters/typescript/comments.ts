// Los comentarios salen del árbol: un `/**` dentro de una cadena o una expresión regular no lo es.
import type { SyntaxTree } from "../../parsing/code-parser";
import { firstIndex, isSpace, type Range } from "./source";

export interface Comment extends Range {
  /** `/** … *\/`, el único que documenta. */
  doc: boolean;
}

/** Recorre solo las ramas donde hay un `//` o un `/*`: entrar en todas cuesta demasiado. */
export function collectComments(source: string, tree: SyntaxTree): Comment[] {
  const marks: number[] = [];
  for (let at = source.indexOf("/"); at >= 0; at = source.indexOf("/", at + 1)) {
    const next = source.charAt(at + 1);
    if (next === "/" || next === "*") marks.push(at);
  }
  const comments: Comment[] = [];
  if (marks.length === 0) return comments;

  const cursor = tree.walk();
  try {
    let mark = 0;
    for (;;) {
      const start = cursor.startIndex;
      // En preorden los inicios no retroceden, así que el puntero solo avanza.
      while ((marks[mark] ?? Infinity) < start) mark += 1;
      if (mark >= marks.length) return comments;
      if ((marks[mark] ?? Infinity) < cursor.endIndex) {
        if (cursor.nodeType === "comment") {
          const end = cursor.endIndex;
          const doc = source.startsWith("/**", start) && !source.startsWith("/**/", start);
          comments.push({ start, end, doc });
        } else if (cursor.gotoFirstChild()) continue;
      }
      while (!cursor.gotoNextSibling()) {
        if (!cursor.gotoParent()) return comments;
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

/** El `/** *\/` que precede a `position` con solo espacios en medio. */
export function docBefore(
  gaps: Gaps,
  comments: readonly Comment[],
  position: number,
): Comment | null {
  const comment = comments[firstIndex(comments, (item) => item.end > position) - 1];
  return comment?.doc && gaps.after(comment) >= position ? comment : null;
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
