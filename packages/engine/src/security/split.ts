// Las claves de formato conocido partidas en trozos seguidos, sumados o pegados, se llamen como se
// llamen (R2 de la 3.6). Los textos de cada suma se ponen juntos en uno, se miran los formatos una
// sola vez y lo hallado se reparte entre sus trozos.
import { type Finding, newGroup } from "./finding";
import { knownFormats } from "./formats";
import { closingOf, finder, skipBlank } from "./literals";

/** Lo que puede ir pegado a la comilla que abre un trozo. */
const PREFIX = /(?:[rRbBuUfF]{1,2}|[@$]{1,4})?(?=["'`])/y;
/** Un trozo más largo no es parte de una clave. */
const MAX_PIECE = 2_000;

type Finder = (from: number) => number;
interface Finders {
  commentEnd: Finder;
  lineEnd: Finder;
}

interface Segment {
  /** Dónde empieza en el texto juntado y en el original. */
  joined: number;
  start: number;
  length: number;
}

/**
 * La comilla que abre el trozo siguiente al que se cierra en `at`, o `-1`. En medio puede haber
 * blancos, comentarios, `\` con salto y un `+`.
 */
function seam(text: string, at: number, finders: Finders): number {
  const blank = { lines: true, stop: Math.min(text.length, at + MAX_PIECE), ...finders };
  let next = skipBlank(text, at + 1, blank);
  const isSum = text.charAt(next) === "+";
  if (isSum) next = skipBlank(text, next + 1, blank);
  PREFIX.lastIndex = next;
  if (!PREFIX.test(text)) return -1;
  const quote = PREFIX.lastIndex;
  // Sin `+`, solo se pegan comillas: un acento grave cierra lo que envuelve a la clave.
  return isSum || (text.charAt(at) !== "`" && text.charAt(quote) !== "`") ? quote : -1;
}

/** Los trozos de la suma cuyo primer trozo va de `open` a `close`. */
function piecesFrom(text: string, open: number, close: number, finders: Finders) {
  const pieces: [number, number][] = [[open + 1, close]];
  for (let at = close, next = seam(text, at, finders); next >= 0; next = seam(text, at, finders)) {
    const end = closingOf(
      text,
      next + 1,
      text.charAt(next),
      false,
      Math.min(text.length, next + MAX_PIECE),
    );
    if (end < 0) break;
    pieces.push([next + 1, end]);
    at = end;
  }
  return pieces;
}

function chains(text: string): { joined: string; segments: Segment[] } {
  const parts: string[] = [];
  const segments: Segment[] = [];
  const finders = { commentEnd: finder(text, "*/"), lineEnd: finder(text, "\n") };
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
    const pieces = piecesFrom(text, open, at, finders);
    done = (pieces.at(-1) as [number, number])[1];
    if (pieces.length < 2) continue;
    // Entre comillas, como estaba: hay formatos que las miran.
    parts.push('"');
    length += 1;
    for (const [start, end] of pieces) {
      parts.push(text.slice(start, end));
      segments.push({ joined: length, start, length: end - start });
      length += end - start;
    }
    parts.push('"\n');
    length += 2;
  }
  return { joined: parts.join(""), segments };
}

/** El primer trozo que acaba después de `at`. */
function firstAfter(segments: readonly Segment[], at: number): number {
  let low = 0;
  let high = segments.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const segment = segments[middle] as Segment;
    if (segment.joined + segment.length <= at) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function splitKeys(text: string, found: Finding[], extended: boolean): void {
  const { joined, segments } = chains(text);
  if (segments.length === 0) return;
  const keys: Finding[] = [];
  knownFormats(joined, keys, extended);
  for (const key of keys) {
    const taken: Finding[] = [];
    for (let at = firstAfter(segments, key.start); at < segments.length; at += 1) {
      const { joined: from, start, length } = segments[at] as Segment;
      if (from >= key.end) break;
      const first = Math.max(0, key.start - from);
      const end = Math.min(length, key.end - from);
      if (end > first) {
        taken.push({ start: start + first, end: start + end, group: null, added: key.added });
      }
    }
    const group = taken.length > 1 ? newGroup() : null;
    for (const finding of taken) found.push({ ...finding, group });
  }
}
