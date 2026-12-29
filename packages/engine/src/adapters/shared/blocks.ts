// Qué es código y dónde acaba un párrafo dentro de un comentario, con las reglas con las que luego se
// pinta (R21 de la 1.6). Todo en pasadas lineales: el comentario puede medir 1 MB.

import { firstIndex } from "./source";

/** Tres o más acentos graves sin ninguno detrás en la línea, o tres o más `~`. */
const OPENING = /^(?:(`{3,})[^`]*|(~{3,})[\s\S]*)$/;

const isRun = (line: string, sign: string) => line !== "" && line === sign.repeat(line.length);

/** La línea, sin sangría ni espacios, abre un bloque entre vallas. */
export const opensFence = (line: string): boolean => OPENING.test(line);
/** Puede cerrarlo. */
export const closesFence = (line: string): boolean =>
  line.length >= 3 && (isRun(line, "`") || isRun(line, "~"));

/** Las columnas de la sangría, con el tabulador hasta el siguiente múltiplo de 4. */
export function indentOf(line: string): number {
  let columns = 0;
  for (const char of line) {
    if (char === " ") columns += 1;
    else if (char === "\t") columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}

/** Cuánto pueden diferir las sangrías de la valla que abre y de la que cierra. */
const MAX_SHIFT = 3;

interface Closers {
  at: number[];
  /** La más larga desde cada una: así no se busca la que no está. */
  longest: number[];
}

/** Las vallas de `[from, to)`. */
function pair(lines: readonly string[], from: number, to: number, found: Map<number, number>) {
  const trimmed = lines.slice(from, to).map((line) => line.trim());
  const indents = lines.slice(from, to).map(indentOf);
  /** Las que pueden cerrar, por signo y sangría. */
  const closers = new Map<string, Closers>();
  for (const [at, line] of trimmed.entries()) {
    if (!closesFence(line)) continue;
    const key = `${line.charAt(0)}${indents[at]}`;
    let bucket = closers.get(key);
    if (!bucket) {
      bucket = { at: [], longest: [] };
      closers.set(key, bucket);
    }
    bucket.at.push(at);
    bucket.longest.push(line.length);
  }
  for (const { longest } of closers.values()) {
    for (let at = longest.length - 2; at >= 0; at -= 1) {
      longest[at] = Math.max(longest[at] as number, longest[at + 1] as number);
    }
  }
  for (let at = 0; at < trimmed.length; at += 1) {
    const opening = OPENING.exec(trimmed[at] as string);
    const fence = opening?.[1] ?? opening?.[2];
    if (!fence) continue;
    const sign = fence.charAt(0);
    const indent = indents[at] as number;
    const closes = (line: number) =>
      isRun(trimmed[line] as string, sign) &&
      (trimmed[line] as string).length >= fence.length &&
      Math.abs((indents[line] as number) - indent) <= MAX_SHIFT;
    let isClosed = false;
    for (let shift = -MAX_SHIFT; shift <= MAX_SHIFT && !isClosed; shift += 1) {
      const bucket = closers.get(`${sign}${indent + shift}`);
      if (!bucket) continue;
      const next = firstIndex(bucket.at, (line) => line > at);
      isClosed = (bucket.longest[next] ?? 0) >= fence.length;
    }
    if (!isClosed) continue;
    let close = at + 1;
    while (!closes(close)) close += 1;
    found.set(from + at, from + close);
    at = close;
  }
}

/**
 * De cada línea que abre un bloque entre vallas, la que lo cierra. Uno sin cerrar no es un bloque:
 * lo que sigue se lee como cualquier otro texto. Ninguno cruza una línea de `isBarrier`.
 */
export function fences(
  lines: readonly string[],
  isBarrier: (at: number) => boolean = () => false,
): ReadonlyMap<number, number> {
  const found = new Map<number, number>();
  let from = 0;
  for (let at = 1; at <= lines.length; at += 1) {
    if (at < lines.length && !isBarrier(at)) continue;
    pair(lines, from, at, found);
    from = at;
  }
  return found;
}

/** Cuatro espacios o un tabulador: código sangrado. */
const INDENTED = /^(?: {4}| {0,3}\t)/;

/** Tras `::` o una directiva de reStructuredText, lo de debajo cuenta por su sangría. */
const ANNOUNCES = /(?:::|(?:^|\n)[ \t]*\.\.[ \t]+[a-z-]{1,30}::[^\n]*)$/;

/**
 * Las líneas de `[from, to)`, sin las que están en blanco en los extremos. La sangría de la primera
 * solo se quita si no llega a ser la de un bloque de código, ni la anuncia lo de delante.
 */
export function blockText(
  lines: readonly string[],
  from = 0,
  to = lines.length,
  isAnnounced = false,
): string {
  let start = from;
  while (start < to && (lines[start] as string).trim() === "") start += 1;
  const text = lines.slice(start, to).join("\n").trimEnd();
  return isAnnounced || INDENTED.test(text) ? text : text.trimStart();
}

/** El primer párrafo y lo demás. Una línea en blanco dentro de un bloque entre vallas no corta. */
export function paragraphs(lines: readonly string[]): { summary: string; description: string } {
  let start = 0;
  while (start < lines.length && (lines[start] as string).trim() === "") start += 1;
  const blocks = fences(lines);
  let end = start;
  while (end < lines.length && (lines[end] as string).trim() !== "") {
    end = (blocks.get(end) ?? end) + 1;
  }
  const summary = blockText(lines, start, end);
  return {
    summary,
    description: blockText(lines, end, lines.length, ANNOUNCES.test(summary)),
  };
}
