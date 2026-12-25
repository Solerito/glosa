// El texto que caduca las explicaciones. Cada símbolo lleva lo suyo, y de lo que contiene solo un
// resumen: así el total crece con el tamaño del archivo y no con su cuadrado.
import type { Range } from "./source";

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

export interface HashSource {
  /** El trozo que se resume, lo que va delante y si ese trozo lo comparten varios nombres. */
  range: Range;
  prefix: string;
  shared: boolean;
  /** Otros trozos suyos, como el `setter` de una propiedad. */
  more?: Range[];
}

export interface Hashed {
  name: string;
  hash: HashSource;
}

/** Cada trozo con los que tiene justo dentro. Vienen de un árbol: o se contienen o no se tocan. */
function nest(drafts: readonly Hashed[]): { pieces: Piece[]; of: (range: Range) => Piece } {
  const byRange = new Map<string, Piece>();
  const keyOf = ({ start, end }: Range) => `${start}:${end}`;
  for (const { hash } of drafts) {
    for (const range of hash.more ? [hash.range, ...hash.more] : [hash.range]) {
      const key = keyOf(range);
      if (byRange.has(key)) continue;
      byRange.set(key, { start: range.start, end: range.end, children: [], text: "" });
    }
  }
  const pieces = [...byRange.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  const open: Piece[] = [];
  for (const piece of pieces) {
    while ((open.at(-1)?.end ?? Infinity) <= piece.start) open.pop();
    open.at(-1)?.children.push(piece);
    open.push(piece);
  }
  return { pieces, of: (range) => byRange.get(keyOf(range)) as Piece };
}

/** `strip` da el texto de `[start, end)` sin lo que documenta, que no caduca nada. */
export function hashPieces<D extends Hashed>(
  drafts: readonly D[],
  strip: (start: number, end: number) => string,
): (draft: D) => string {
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

  const summaries = new Map<Piece, string>();
  // Se guarda: miles de nombres pueden compartir un trozo.
  const summaryOf = (piece: Piece) => {
    let summary = summaries.get(piece);
    if (summary === undefined) {
      summary = digest(piece.text);
      summaries.set(piece, summary);
    }
    return summary;
  };
  return (draft) => {
    const piece = of(draft.hash.range);
    const { prefix, shared, more } = draft.hash;
    // Miles de nombres de un mismo patrón: cada uno lleva el resumen y no el texto.
    let text = shared ? `${prefix}${draft.name}\u0001${summaryOf(piece)}` : prefix + piece.text;
    // De los demás trozos, siempre el resumen: el mismo puede ser de miles de nombres.
    for (const range of more ?? []) text += `\u0001${summaryOf(of(range))}`;
    return text;
  };
}
