/** La diferencia por líneas entre tu sección y la generada. Solo para verla: no toca el resultado. */
import type { diffLines } from "diff";

/** Líneas cambiadas que se buscan como mucho, y tiempo que se le da. */
export const MAX_EDITS = 600;
export const MAX_DIFF_MS = 15;
/** Entre las dos. Con más, ni se intenta. */
export const MAX_LINES = 20_000;
/** De cada una, cuando son demasiado grandes para compararlas. */
export const MAX_SHOWN = 2000;

export type Side = "mine" | "generated" | "both";
export interface DiffLine {
  side: Side;
  text: string;
}

export type Comparison =
  | { kind: "equal" }
  /** Solo cambian los espacios finales o los saltos de línea. */
  | { kind: "spacing" }
  | { kind: "lines"; lines: DiffLine[] }
  /** `hidden`: cuántas líneas no van en `lines`. */
  | { kind: "too-big"; lines: DiffLine[]; hidden: number };

/** Con un bucle: una expresión anclada al final es cuadrática con muchos espacios. */
function trimEnd(text: string, blank: string): string {
  let end = text.length;
  while (end > 0 && blank.includes(text.charAt(end - 1))) end -= 1;
  return text.slice(0, end);
}

/** Sin la marca de orden ni los saltos de los bordes, que son de la separación. */
function body(text: string): string {
  let start = text.startsWith("\uFEFF") ? 1 : 0;
  while (start < text.length && "\r\n".includes(text.charAt(start))) start += 1;
  return trimEnd(text.slice(start), "\r\n");
}

/** Sin lo que no se ve en los bordes: líneas en blanco y espacio final. La sangría se queda. */
function visible(text: string): string {
  const trimmed = trimEnd(body(text), " \t\r\n");
  let first = 0;
  while (first < trimmed.length && " \t\r\n".includes(trimmed.charAt(first))) first += 1;
  const start = Math.max(trimmed.lastIndexOf("\n", first), trimmed.lastIndexOf("\r", first)) + 1;
  return trimmed.slice(start);
}

const BREAK = /\r\n|\r|\n/;

/** Se cuentan sin partir: un megabyte de líneas cortas son cientos de miles de trozos. */
function countLines(text: string): number {
  if (text === "") return 0;
  let count = 1;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    // Un `\r\n` es un solo salto: cuenta por su `\n`.
    if (code === 10 || (code === 13 && text.charCodeAt(at + 1) !== 10)) count += 1;
  }
  return count;
}

/** Las primeras `limit` líneas, sin el espacio final. */
const linesOf = (text: string, limit?: number): string[] =>
  text === "" ? [] : text.split(BREAK, limit).map((line) => trimEnd(line, " \t"));

function* eachLine(text: string) {
  const breaks = new RegExp(BREAK, "g");
  let from = 0;
  for (let found = breaks.exec(text); found; found = breaks.exec(text)) {
    yield trimEnd(text.slice(from, found.index), " \t");
    from = breaks.lastIndex;
  }
  yield trimEnd(text.slice(from), " \t");
}

/** Línea a línea y sin partirlas antes: sale en la primera que cambia. */
function sameLines(mine: string, generated: string): boolean {
  const others = eachLine(generated);
  for (const line of eachLine(mine)) if (others.next().value !== line) return false;
  return others.next().done === true;
}

export function compareTexts(mine: string, generated: string, diff: typeof diffLines): Comparison {
  if (body(mine) === body(generated)) return { kind: "equal" };
  const own = visible(mine);
  const other = visible(generated);
  const ownCount = countLines(own);
  const otherCount = countLines(other);
  if (ownCount === otherCount && sameLines(own, other)) return { kind: "spacing" };
  const joined = (lines: string[]) => lines.map((line) => `${line}\n`).join("");
  // Con tanta diferencia de tamaño, el tope de cambios se pasaría seguro.
  const changes =
    Math.abs(ownCount - otherCount) > MAX_EDITS || ownCount + otherCount > MAX_LINES
      ? undefined
      : diff(joined(linesOf(own)), joined(linesOf(other)), {
          maxEditLength: MAX_EDITS,
          timeout: MAX_DIFF_MS,
        });
  if (!changes) {
    const lines: DiffLine[] = linesOf(own, MAX_SHOWN).map((text) => ({ side: "mine", text }));
    for (const text of linesOf(other, MAX_SHOWN)) lines.push({ side: "generated", text });
    return { kind: "too-big", lines, hidden: ownCount + otherCount - lines.length };
  }
  const lines: DiffLine[] = [];
  for (const { added, removed, value } of changes) {
    const side: Side = added ? "generated" : removed ? "mine" : "both";
    const parts = value.split("\n");
    parts.pop();
    for (const text of parts) lines.push({ side, text });
  }
  return { kind: "lines", lines };
}

/** Desde cuántas líneas iguales seguidas se pliega, y cuántas quedan a la vista a cada lado. */
export const FOLD_FROM = 8;
const CONTEXT = 2;

export type Row =
  { kind: "line"; at: number; line: DiffLine } | { kind: "fold"; at: number; count: number };

/** `open`: los pliegues abiertos, por la línea en la que empiezan. */
export function foldLines(lines: readonly DiffLine[], open: ReadonlySet<number>): Row[] {
  const rows: Row[] = [];
  let start = 0;
  const push = (from: number, to: number) => {
    for (let at = from; at < to; at += 1) {
      rows.push({ kind: "line", at, line: lines[at] as DiffLine });
    }
  };
  while (start < lines.length) {
    let end = start;
    while (lines[end]?.side === "both") end += 1;
    if (end === start) {
      push(start, start + 1);
      start += 1;
      continue;
    }
    // Al principio y al final no hay cambio al que acompañar.
    const from = start + (start === 0 ? 0 : CONTEXT);
    const to = end - (end === lines.length ? 0 : CONTEXT);
    if (end - start >= FOLD_FROM && !open.has(from)) {
      push(start, from);
      rows.push({ kind: "fold", at: from, count: to - from });
      push(to, end);
    } else push(start, end);
    start = end;
  }
  return rows;
}
