// Lo que se quita del texto que caduca las explicaciones: los `/** */`.
import { hashPieces } from "../shared/hash";
import type { Comment } from "./comments";
import type { Draft } from "./context";
import { firstIndex, isSpace, type Range } from "./source";

export function hashTexts(
  source: string,
  comments: readonly Comment[],
  drafts: readonly Draft[],
): (draft: Draft) => string {
  const docs = comments.filter((comment) => comment.doc);

  const blankOnLine = (at: number) => isSpace(source, at) && source.charAt(at) !== "\n";

  /**
   * Lo que se quita con un `/** *\/`. Si ocupa sus líneas, se van enteras, con su sangría; si tiene
   * código detrás, se va él y el espacio que deja; si acaba la línea de un código, él y el de delante.
   */
  const removal = ({ start, end }: Range, from: number, to: number): Range => {
    let lineStart = start;
    while (lineStart > from && blankOnLine(lineStart - 1)) lineStart -= 1;
    const ownLine = lineStart === 0 || source.charAt(lineStart - 1) === "\n";
    let after = end;
    while (after < to && blankOnLine(after)) after += 1;
    if (ownLine && after < to && source.charAt(after) === "\n") {
      return { start: lineStart, end: after + 1 };
    }
    if (!ownLine && after < to && source.charAt(after) === "\n") {
      return { start: lineStart, end: source.charAt(after - 1) === "\r" ? after - 1 : after };
    }
    return { start, end: after };
  };

  /** Sin los `/** *\/`: ponerle uno a algo, con la sangría que sea, no cambia nada. */
  const strip = (start: number, end: number): string => {
    let text = "";
    let from = start;
    for (let at = firstIndex(docs, (doc) => doc.start >= start); at < docs.length; at += 1) {
      const doc = docs[at] as Comment;
      if (doc.start >= end) break;
      const cut = removal(doc, from, end);
      text += source.slice(from, cut.start);
      from = cut.end;
    }
    return text + source.slice(from, end);
  };

  return hashPieces(drafts, strip);
}
