// Qué comentario es de cada símbolo (R13) y el mensaje de `[Obsolete]` (R17).
import { firstIndex, isSpace, namedChildren, type SyntaxNode } from "../shared/source";
import type { Trivia } from "./scan";

/** El que acaba en `end`, o ninguno. */
function endingAt(trivia: readonly Trivia[], end: number): Trivia | undefined {
  const found = trivia[firstIndex(trivia, (item) => item.end >= end)];
  return found?.end === end ? found : undefined;
}

/** Las líneas `///`, o el `/** *\/`, que documentan lo que empieza en `start`. */
export function docBefore(source: string, trivia: readonly Trivia[], start: number): Trivia[] {
  const found: Trivia[] = [];
  let position = start;
  for (;;) {
    let end = position;
    let newlines = 0;
    while (end > 0 && isSpace(source, end - 1)) {
      end -= 1;
      if (source[end] === "\n") newlines += 1;
    }
    const item = endingAt(trivia, end);
    if (!item) break;
    if (item.kind === "doc-line") {
      // Las líneas van seguidas: con una en blanco en medio, la de arriba es de otra cosa.
      if (found.length > 0 && newlines > 1) break;
      found.push(item);
    } else if (found.length > 0) {
      if (item.kind !== "directive") break;
    } else if (item.kind === "doc-block") {
      found.push(item);
      break;
    } else if (item.kind === "block") break;
    position = item.start;
  }
  found.reverse();
  // Detrás de código en su línea, no es de lo que empieza en otra.
  const first = found[0];
  if (
    first &&
    isAfterCode(source, first.start) &&
    source.slice(first.start, start).includes("\n")
  ) {
    found.shift();
  }
  return found;
}

function isAfterCode(source: string, at: number): boolean {
  let before = at - 1;
  while (before >= 0 && source[before] !== "\n" && isSpace(source, before)) before -= 1;
  return before >= 0 && source[before] !== "\n";
}

/** El texto de los comentarios sin sus marcas. */
export function docText(source: string, comments: readonly Trivia[]): string {
  const lines: string[] = [];
  for (const { start, end, kind } of comments) {
    if (kind === "doc-line") {
      const from = start + (source[start + 3] === " " ? 4 : 3);
      lines.push(source.slice(from, end));
      continue;
    }
    const isClosed = source.startsWith("*/", end - 2);
    const body = source.slice(start + 3, isClosed ? end - 2 : end);
    for (const [at, written] of body.split("\n").entries()) {
      const line = written.trimEnd();
      let first = 0;
      while (line[first] === " " || line[first] === "\t") first += 1;
      // En la primera, un `*` que no va pegado a `/**` es texto: `/** **Nota:** */`.
      if (line[first] !== "*" || (at === 0 && first > 0)) lines.push(line);
      else lines.push(line.slice(first + (line[first + 1] === " " ? 2 : 1)));
    }
  }
  return lines.join("\n");
}

const ESCAPES: ReadonlyMap<string, string> = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["0", "\0"],
]);

function escaped(written: string): string {
  const letter = written.charAt(1);
  if (letter === "u" || letter === "U" || letter === "x") {
    const code = Number.parseInt(written.slice(2), 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : written;
  }
  return ESCAPES.get(letter) ?? letter;
}

/** El texto de una cadena, o de varias sumadas; `null` si hay algo que no es una. */
function literalText(source: string, node: SyntaxNode): string | null {
  let text = "";
  const stack = [node];
  for (let next = stack.pop(); next; next = stack.pop()) {
    const slice = (part: SyntaxNode) => source.slice(part.startIndex, part.endIndex);
    if (next.type === "binary_expression") {
      const left = next.childForFieldName("left");
      const right = next.childForFieldName("right");
      if (!left || !right || !next.children.some((child) => child.type === "+")) return null;
      stack.push(right, left);
    } else if (next.type === "string_literal") {
      for (const part of namedChildren(next)) {
        text += part.type === "escape_sequence" ? escaped(slice(part)) : slice(part);
      }
    } else if (next.type === "verbatim_string_literal") {
      text += slice(next).slice(2, -1).replaceAll('""', '"');
    } else if (next.type === "raw_string_literal") {
      const content = namedChildren(next).find((part) => part.type === "raw_string_content");
      if (content) text += slice(content).trim();
    } else return null;
  }
  return text;
}

/** Lo que dice el primer argumento, o el `message`, de un `[Obsolete(…)]`; `""` si no se sabe. */
function messageOf(source: string, attribute: SyntaxNode): string {
  const list = attribute.namedChildren.find((child) => child.type === "attribute_argument_list");
  if (!list) return "";
  for (const argument of namedChildren(list)) {
    const name = argument.childForFieldName("name");
    if (name && source.slice(name.startIndex, name.endIndex) !== "message") continue;
    const value = namedChildren(argument).at(-1);
    if (value && value.type !== "assignment_expression")
      return literalText(source, value)?.trim() ?? "";
  }
  return "";
}

const OBSOLETE = /(?:^|[.:])Obsolete(?:Attribute)?$/;

/** El primer `[Obsolete]` de las listas, sin destino: su mensaje y dónde está. */
export function obsoleteOf(
  source: string,
  lists: readonly SyntaxNode[],
): { message: string; node: SyntaxNode } | null {
  for (const list of lists) {
    const inside = namedChildren(list);
    if (inside.some((child) => child.type === "attribute_target_specifier")) continue;
    for (const attribute of inside) {
      const name = attribute.childForFieldName("name");
      if (name && OBSOLETE.test(source.slice(name.startIndex, name.endIndex))) {
        return { message: messageOf(source, attribute), node: attribute };
      }
    }
  }
  return null;
}
