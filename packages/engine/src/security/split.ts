// Las claves de formato conocido partidas en trozos seguidos, sumados o pegados, se llamen como se
// llamen (R2 de la 3.6). Los textos de cada suma se ponen juntos en uno, se miran los formatos una
// sola vez y lo hallado se reparte entre sus trozos.
import { type Finding, newGroup } from "./finding";
import { knownFormats } from "./formats";
import { closingOf, finder, isLineComment, isQuote, skipBlank } from "./literals";

/** Lo que puede ir pegado a la comilla que abre un trozo. */
const PREFIX = /(?:[rRbBuUfF]{1,2}|[@$]{1,4})?(?=["'`])/y;
/** Un trozo más largo no es parte de una clave. */
const MAX_PIECE = 2_000;

type Finder = (from: number) => number;
interface Finders {
  commentEnd: Finder;
  lineEnd: Finder;
  /** Los saltos de línea de blancos y comentarios por los que ya se ha pasado, y el último. */
  seen: Set<number>;
  last: number;
}

/**
 * Los trozos, en listas de números y no de objetos: de un texto enorme salen cientos de miles. De
 * cada uno, dónde empieza en el texto juntado y en el original, y cuánto mide.
 */
interface Segments {
  joined: number[];
  starts: number[];
  lengths: number[];
}

/**
 * Lo que sigue a `from` tras los blancos y comentarios. Se recuerda por dónde se ha pasado: ante un
 * bloque de comentarios, cada comilla de dentro lo volvería a recorrer entero.
 */
function afterBlank(text: string, from: number, stop: number, finders: Finders): number {
  const blank = { lines: false, stop, commentEnd: finders.commentEnd, lineEnd: finders.lineEnd };
  const walked: number[] = [];
  let isKnown = false;
  let at = from;
  while (true) {
    at = skipBlank(text, at, blank);
    if (at < stop && isLineComment(text, at)) {
      const end = finders.lineEnd(at);
      at = end < 0 || end > stop ? stop : end;
    }
    if (at >= stop || text.charAt(at) !== "\n") break;
    if (finders.seen.has(at) && finders.last > at && finders.last < stop) {
      isKnown = true;
      at = finders.last;
    } else walked.push(at);
    at += 1;
  }
  const last = walked.at(-1);
  if (last !== undefined) {
    if (!isKnown && !finders.seen.has(walked[0] as number)) finders.seen.clear();
    for (const line of walked) finders.seen.add(line);
    finders.last = isKnown ? Math.max(finders.last, last) : last;
  }
  return at;
}

/**
 * La comilla que abre el trozo siguiente al que se cierra en `at`, o `-1`. En medio puede haber
 * blancos, comentarios, `\` con salto y un `+`.
 */
function seam(text: string, at: number, finders: Finders): number {
  // Pegadas, lo más corriente, sin mirar nada más: un texto enorme puede tener cientos de miles.
  const adjacent = text.charAt(at + 1);
  if (isQuote(adjacent)) return text.charAt(at) !== "`" && adjacent !== "`" ? at + 1 : -1;
  const stop = Math.min(text.length, at + MAX_PIECE);
  let next = afterBlank(text, at + 1, stop, finders);
  const isSum = text.charAt(next) === "+";
  if (isSum) next = afterBlank(text, next + 1, stop, finders);
  PREFIX.lastIndex = next;
  if (!PREFIX.test(text)) return -1;
  const quote = PREFIX.lastIndex;
  // Sin `+`, solo se pegan comillas: un acento grave cierra lo que envuelve a la clave.
  return isSum || (text.charAt(at) !== "`" && text.charAt(quote) !== "`") ? quote : -1;
}

/** Dónde empieza y acaba cada trozo de la suma cuyo primer trozo va de `open` a `close`. */
function piecesFrom(text: string, open: number, close: number, finders: Finders): number[] {
  const bounds = [open + 1, close];
  for (let at = close, next = seam(text, at, finders); next >= 0; next = seam(text, at, finders)) {
    const end = closingOf(
      text,
      next + 1,
      text.charAt(next),
      false,
      Math.min(text.length, next + MAX_PIECE),
    );
    if (end < 0) break;
    bounds.push(next + 1, end);
    at = end;
  }
  return bounds;
}

function chains(text: string): { joined: string; segments: Segments } {
  const parts: string[] = [];
  const segments: Segments = { joined: [], starts: [], lengths: [] };
  const finders: Finders = {
    commentEnd: finder(text, "*/"),
    lineEnd: finder(text, "\n"),
    seen: new Set(),
    last: -1,
  };
  let length = 0;
  /** La última comilla de cada clase, que es la que abre lo que la siguiente cierra. */
  const last = new Map<string, number>();
  let done = -1;
  for (const match of text.matchAll(/["'`]/g)) {
    const at = match.index;
    if (text.charAt(at - 1) === "\\") continue;
    const open = last.get(match[0]);
    last.set(match[0], at);
    if (at <= done || open === undefined || at - open > MAX_PIECE) continue;
    if (seam(text, at, finders) < 0 || text.slice(open, at).includes("\n")) continue;
    const bounds = piecesFrom(text, open, at, finders);
    done = bounds.at(-1) as number;
    if (bounds.length < 4) continue;
    // Entre comillas, como estaba: hay formatos que las miran.
    parts.push('"');
    length += 1;
    for (let index = 0; index < bounds.length; index += 2) {
      const start = bounds[index] as number;
      const end = bounds[index + 1] as number;
      parts.push(text.slice(start, end));
      segments.joined.push(length);
      segments.starts.push(start);
      segments.lengths.push(end - start);
      length += end - start;
    }
    parts.push('"\n');
    length += 2;
  }
  return { joined: parts.join(""), segments };
}

/** El primer trozo que acaba después de `at`. */
function firstAfter({ joined, lengths }: Segments, at: number): number {
  let low = 0;
  let high = joined.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((joined[middle] as number) + (lengths[middle] as number) <= at) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function splitKeys(text: string, found: Finding[], extended: boolean): void {
  const { joined, segments } = chains(text);
  if (joined === "") return;
  const keys: Finding[] = [];
  knownFormats(joined, keys, extended);
  for (const key of keys) {
    const taken: Finding[] = [];
    for (let at = firstAfter(segments, key.start); at < segments.joined.length; at += 1) {
      const from = segments.joined[at] as number;
      if (from >= key.end) break;
      const start = segments.starts[at] as number;
      const first = Math.max(0, key.start - from);
      const end = Math.min(segments.lengths[at] as number, key.end - from);
      if (end > first) {
        taken.push({ start: start + first, end: start + end, group: null, added: key.added });
      }
    }
    const group = taken.length > 1 ? newGroup() : null;
    for (const finding of taken) found.push({ ...finding, group });
  }
}
