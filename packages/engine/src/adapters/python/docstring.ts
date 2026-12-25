// Qué es un docstring y su texto, sin comillas ni sangría (R12).
import { firstChildOf, namedChildren, type SyntaxNode } from "../shared/source";

/** `r` o `u`: ni `f` ni `b`. */
const PREFIX = /^[rRuU]?$/;

/** Una cadena o varias pegadas. `null` si la sentencia no es solo eso. */
function stringsOf(source: string, statement: SyntaxNode): SyntaxNode[] | null {
  if (statement.type !== "expression_statement" || namedChildren(statement).length !== 1)
    return null;
  const value = firstChildOf(statement);
  if (!value) return null;
  let strings: SyntaxNode[];
  if (value.type === "string") strings = [value];
  else if (value.type === "concatenated_string") strings = namedChildren(value);
  else return null;
  return strings.every((string) => isPlain(source, string)) ? strings : null;
}

function isPlain(source: string, string: SyntaxNode): boolean {
  const start = string.firstChild;
  if (string.hasError || start?.type !== "string_start") return false;
  const written = source.slice(start.startIndex, start.endIndex);
  let quote = 0;
  while (quote < written.length && written[quote] !== '"' && written[quote] !== "'") quote += 1;
  return PREFIX.test(written.slice(0, quote));
}

export const isDocstring = (source: string, statement: SyntaxNode): boolean =>
  stringsOf(source, statement) !== null;

/** Lo que hay entre las comillas. Sin `r`, se quitan los escapes de comillas, `\` y fin de línea. */
function contentOf(source: string, string: SyntaxNode): string {
  const start = string.firstChild as SyntaxNode;
  const end = string.lastChild as SyntaxNode;
  const content = source.slice(start.endIndex, end.startIndex);
  if (/^[^"']*[rR]/.test(source.slice(start.startIndex, start.endIndex))) return content;
  return content.replace(/\\(\r\n|\n|[\\"'])/g, (_, escaped: string) =>
    escaped.endsWith("\n") ? "" : escaped,
  );
}

/** Lo que dice una cadena sola, o `null` si no lo es o hay que calcularlo. */
export function literalValue(source: string, node: SyntaxNode): string | null {
  if (node.type !== "string" || !isPlain(source, node)) return null;
  if (node.namedChildren.some((child) => child.type === "interpolation")) return null;
  return contentOf(source, node);
}

const indentOf = (line: string) => line.length - line.trimStart().length;

/** Los tabuladores de la sangría, a 8. */
function expand(line: string): string {
  const indent = indentOf(line);
  const head = line.slice(0, indent);
  if (!head.includes("\t")) return line;
  let width = 0;
  for (const char of head) width += char === "\t" ? 8 - (width % 8) : 1;
  return " ".repeat(width) + line.slice(indent);
}

/** Como dice PEP 257. */
function trimIndent(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/).map(expand);
  let margin = Number.POSITIVE_INFINITY;
  for (let at = 1; at < lines.length; at += 1) {
    const line = lines[at] as string;
    if (line.trim() !== "") margin = Math.min(margin, indentOf(line));
  }
  const trimmed = lines.map((line, at) =>
    (at === 0 ? line.trimStart() : line.slice(margin)).trimEnd(),
  );
  let first = 0;
  let last = trimmed.length;
  while (first < last && trimmed[first] === "") first += 1;
  while (last > first && trimmed[last - 1] === "") last -= 1;
  return trimmed.slice(first, last);
}

export interface Docstring {
  /** Sin sangría y sin líneas en blanco delante ni detrás. */
  lines: string[];
  node: SyntaxNode;
}

export function docstringOf(source: string, statement: SyntaxNode | undefined): Docstring | null {
  const strings = statement && stringsOf(source, statement);
  const node = statement && firstChildOf(statement);
  if (!strings || !node) return null;
  const text = strings.map((string) => contentOf(source, string)).join("");
  return { lines: trimIndent(text), node };
}
