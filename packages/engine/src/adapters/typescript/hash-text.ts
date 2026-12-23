// El texto que caduca las explicaciones. Cada símbolo lleva lo suyo, y de lo que contiene solo un
// resumen: así el total crece con el tamaño del archivo y no con su cuadrado.
import type { Comment } from "./comments";
import type { Draft } from "./context";
import { firstIndex, isSpace, type Range } from "./source";

interface Piece extends Range {
  children: Piece[];
  text: string;
}

/** Un resumen a medias, para seguirlo con más texto sin volver a leer el de antes. */
export type HashState = readonly [number, number];

export const EMPTY_HASH: HashState = [0x811c9dc5, 0x9747b28c];

/** FNV-1a por duplicado: no es criptografía, solo tiene que cambiar cuando cambia el texto. */
export function extendHash([first, second]: HashState, text: string): HashState {
  let a = first;
  let b = second;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x5bd1e995);
  }
  return [a, b];
}

export function hashHex([a, b]: HashState): string {
  const hex = (value: number) => (value >>> 0).toString(16).padStart(8, "0");
  return hex(a) + hex(b);
}

export const digest = (text: string): string => hashHex(extendHash(EMPTY_HASH, text));

/** Cada trozo con los que tiene justo dentro. Vienen de un árbol: o se contienen o no se tocan. */
function nest(drafts: readonly Draft[]): { pieces: Piece[]; of: Map<Draft, Piece> } {
  const byRange = new Map<string, Piece>();
  const of = new Map<Draft, Piece>();
  for (const draft of drafts) {
    const { start, end } = draft.hash.range;
    const key = `${start}:${end}`;
    let piece = byRange.get(key);
    if (!piece) {
      piece = { start, end, children: [], text: "" };
      byRange.set(key, piece);
    }
    of.set(draft, piece);
  }
  const pieces = [...byRange.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  const open: Piece[] = [];
  for (const piece of pieces) {
    while ((open.at(-1)?.end ?? Infinity) <= piece.start) open.pop();
    open.at(-1)?.children.push(piece);
    open.push(piece);
  }
  return { pieces, of };
}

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

  const { pieces, of } = nest(drafts);
  // De dentro afuera: al llegar a un trozo, los suyos ya están hechos.
  for (let at = pieces.length - 1; at >= 0; at -= 1) {
    const piece = pieces[at] as Piece;
    let text = "";
    let from = piece.start;
    for (const child of piece.children) {
      text += `${strip(from, child.start)}\u0001${digest(child.text)}\u0001`;
      from = child.end;
    }
    piece.text = text + strip(from, piece.end);
  }

  const shared = new Map<Piece, string>();
  return (draft) => {
    const piece = of.get(draft) as Piece;
    const { prefix } = draft.hash;
    if (!draft.hash.shared) return prefix + piece.text;
    // Miles de nombres de un mismo patrón: cada uno lleva el resumen y no el texto.
    let summary = shared.get(piece);
    if (summary === undefined) {
      summary = digest(piece.text);
      shared.set(piece, summary);
    }
    return `${prefix}${draft.name}\u0001${summary}`;
  };
}
