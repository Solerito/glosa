// De posiciones a `Span`, líneas de un texto y valores de un documento ya leído.
import type { Span } from "../../model/project";

export const emptySpan = (): Span => ({
  startLine: 1,
  startColumn: 0,
  endLine: 1,
  endColumn: 0,
  startOffset: 0,
  endOffset: 0,
});

/** Las posiciones son unidades UTF-16 del texto original, con su BOM y sus `\r`. */
export function spansOf(text: string): (start: number, end: number) => Span {
  const starts = [0];
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1);

  const locate = (offset: number) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((starts[middle] as number) <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: offset - (starts[low] as number) };
  };

  return (start, end) => {
    const from = locate(start);
    const to = locate(end);
    return {
      startLine: from.line,
      startColumn: from.column,
      endLine: to.line,
      endColumn: to.column,
      startOffset: start,
      endOffset: end,
    };
  };
}

export interface Line {
  /** Sin el salto, el `\r` ni el BOM del principio. */
  text: string;
  /** Dónde empieza en el texto original. */
  offset: number;
}

export function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  let offset = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (offset <= text.length) {
    const found = text.indexOf("\n", offset);
    const end = found < 0 ? text.length : found;
    const stop = end > offset && text.charAt(end - 1) === "\r" ? end - 1 : end;
    lines.push({ text: text.slice(offset, stop), offset });
    offset = end + 1;
  }
  return lines;
}

export const withoutBom = (text: string): string =>
  text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

export type Table = Readonly<Record<string, unknown>>;

/** `null` si no es un objeto con campos: ni una lista ni una fecha. */
export const asTable = (value: unknown): Table | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
    ? (value as Table)
    : null;

/** Solo lo escrito: `constructor` no es un campo aunque el objeto lo herede. */
export const field = (table: Table | null, name: string): unknown =>
  table && Object.hasOwn(table, name) ? table[name] : undefined;

export const tableField = (table: Table | null, name: string): Table | null =>
  asTable(field(table, name));

export const entriesOf = (table: Table | null): [string, unknown][] =>
  table ? Object.entries(table) : [];

/** El texto sin espacios alrededor; `null` si no es texto o está vacío. */
export const textValue = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

/** La versión tal como está escrita. Una dirección no es una versión y puede llevar una clave. */
export const versionValue = (value: unknown): string | null => {
  const version = textValue(value);
  return version === null || version.includes("://") ? null : version;
};
