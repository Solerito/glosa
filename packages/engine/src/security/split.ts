// Las claves de formato conocido partidas en trozos seguidos, sumados o pegados, se llamen como se
// llamen (R2 de la 3.6). Los textos de cada suma se ponen juntos en uno, se miran los formatos una
// sola vez y lo hallado se reparte entre sus trozos.
import { type Finding, newGroup } from "./finding";
import { knownFormats } from "./formats";
import { closingOf, finder, isQuote, newWalk, skipBlank, type Walk } from "./literals";

/** Lo que puede ir pegado a la comilla que abre un trozo. */
const PREFIX = /(?:[rRbBuUfF]{1,2}|[@$]{1,4})?(?=["'`])/y;
/** Un trozo más largo no es parte de una clave. */
const MAX_PIECE = 2_000;
/** Lo que se salta tras una comilla, el `+` y las letras de `PREFIX`. */
const MAY_JOIN = /[ \t\r\n\\/#+rRbBuUfF@$]/;

type Finder = (from: number) => number;
interface Finders {
  commentEnd: Finder;
  lineEnd: Finder;
  walk: Walk;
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

/** Lo que sigue a `from` tras los blancos, los comentarios y las líneas. */
const afterBlank = (text: string, from: number, stop: number, finders: Finders): number =>
  skipBlank(text, from, { lines: true, stop, ...finders });

/**
 * La comilla que abre el trozo siguiente al que se cierra en `at`, o `-1`. En medio puede haber
 * blancos, comentarios, `\` con salto y un `+`.
 */
function seam(text: string, at: number, finders: Finders): number {
  // Pegadas, lo más corriente, sin mirar nada más: un texto enorme puede tener cientos de miles.
  const adjacent = text.charAt(at + 1);
  if (isQuote(adjacent)) return text.charAt(at) !== "`" && adjacent !== "`" ? at + 1 : -1;
  // Con otra cosa no se salta nada y no hay ni `+` ni comilla: no puede haber otro trozo.
  if (!MAY_JOIN.test(adjacent)) return -1;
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
    walk: newWalk(),
  };
  let length = 0;
  /** La última comilla de cada clase, que es la que abre lo que la siguiente cierra. */
  const last = new Map<string, number>();
  let done = -1;
  // Con `test`, que no crea nada: de un texto enorme salen cientos de miles de comillas.
  const quotes = /["'`]/g;
  while (quotes.test(text)) {
    const at = quotes.lastIndex - 1;
    if (text.charAt(at - 1) === "\\") continue;
    const quote = text.charAt(at);
    const open = last.get(quote);
    last.set(quote, at);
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
