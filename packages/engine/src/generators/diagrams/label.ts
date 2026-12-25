// El texto de una caja (R2 de la 2.7). El motor no mide letras: cuenta celdas de una monoespaciada,
// y por exceso, para que el texto no se salga.
import { flat } from "../markdown";

/** Celdas que caben en una caja. */
const MAX_CELLS = 48;
/** De una celda, en partes del tamaño de la letra: algo más que la monoespaciada más ancha. */
export const CELL_EM = 0.65;
/** De un texto larguísimo solo se miran el principio y el final. */
const WINDOW = 1024;

/** Latino, griego, cirílico, la puntuación común y las tildes sueltas: una celda. */
const NARROW = /[\u0020-\u024f\u0370-\u052f\u2010-\u2027\u2030-\u205e]|\p{Mn}/u;
/**
 * Las celdas de lo demás son dos, salvo lo que Chromium pinta más ancho, contado por exceso: `﷽`
 * mide 6,7 veces el tamaño de la letra; el cuneiforme y las rayas largas, hasta 4,6, y un emoji, 1,4.
 */
const WIDE: [RegExp, number][] = [
  [/\uFDFD/u, 11],
  [/[\u2E3A\u2E3B]|\p{Script=Cuneiform}/u, 8],
  [/\p{Extended_Pictographic}/u, 2.2],
];

const width = (char: string): number =>
  NARROW.test(char) ? 1 : (WIDE.find(([pattern]) => pattern.test(char))?.[1] ?? 2);

/** En una línea, sin caracteres de control ni los que XML prohíbe. */
export const plain = (text: string): string => flat(text.replace(/[\uFFFE\uFFFF]/g, ""));

/** Las celdas que ocupa un texto; deja de contar al pasar de `limit`. */
export function cells(text: string, limit = Number.POSITIVE_INFINITY): number {
  let total = 0;
  for (const char of text) {
    total += width(char);
    if (total > limit) break;
  }
  return total;
}

const segmenter = new Intl.Segmenter();

/** Los caracteres completos de `segments`, en ese orden, que caben en `room` celdas. */
function take(segments: Iterable<string>, room: number): string[] {
  const taken: string[] = [];
  let left = room;
  for (const segment of segments) {
    left -= cells(segment, left);
    if (left < 0) break;
    taken.push(segment);
  }
  return taken;
}

function* graphemes(text: string): Iterable<string> {
  for (const { segment } of segmenter.segment(text)) yield segment;
}

/**
 * `text` en una línea y, si no cabe en `max` celdas, cortado por en medio con `…`: así se ven el
 * nombre y el final de una ruta, de una firma o las claves de un campo.
 */
export function shorten(text: string, max: number): string {
  const line = plain(text);
  if (cells(line, max) <= max) return line;
  const room = max - 1;
  const head = take(graphemes(line.slice(0, WINDOW)), Math.floor(room / 2));
  const end = [...graphemes(line.slice(-WINDOW))].reverse();
  const tail = take(end, Math.ceil(room / 2)).reverse();
  return `${head.join("")}…${tail.join("")}`;
}

/** El texto que cabe en la caja, para que el lienzo y el SVG digan lo mismo. */
export const fitLabel = (text: string): string => shorten(text, MAX_CELLS);
