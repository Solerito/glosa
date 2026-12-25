// Un `.prisma` en piezas, sus bloques y sus líneas. Una sola pasada y sin recursión. Los valores
// (la `url`, los `@default`) son cadenas, y de ellas solo se usa el nombre de `@relation`.
import { MAX_NAME, type Report } from "./report";

export interface Piece {
  kind: "word" | "string" | "punct";
  /** Sin las comillas. */
  text: string;
  start: number;
  end: number;
  /** Es lo primero de su línea. */
  lineStart: boolean;
  /** Una cadena que no se cierra. */
  open: boolean;
}

export interface Field {
  name: string;
  type: string;
  list: boolean;
  optional: boolean;
  id: boolean;
  unique: boolean;
  relation: { name: string; fields: string[]; references: string[] } | null;
  start: number;
  end: number;
}

export interface Block {
  kind: string;
  name: string;
  body: Piece[];
  report: Report;
  start: number;
  end: number;
}

export interface Model {
  name: string;
  fields: Field[];
  /** Los de `@@id` y `@@unique`. */
  id: string[];
  uniques: string[][];
  report: Report;
  start: number;
  end: number;
}

const KINDS = new Set(["model", "enum", "datasource", "generator", "type", "view"]);

const isSpace = (code: number): boolean =>
  code === 32 || (code >= 9 && code <= 13) || code === 0xa0 || code === 0xfeff;

const isWordPart = (code: number): boolean =>
  (code >= 48 && code <= 57) ||
  (code >= 65 && code <= 90) ||
  (code >= 97 && code <= 122) ||
  code === 95 ||
  (code >= 128 && !isSpace(code));

function pieces(text: string): Piece[] {
  const found: Piece[] = [];
  let lineStart = true;
  let at = 0;
  const push = (kind: Piece["kind"], content: string, end: number, open = false) => {
    found.push({ kind, text: content, start: at, end, lineStart, open });
    lineStart = false;
    at = end;
  };
  while (at < text.length) {
    const code = text.charCodeAt(at);
    const char = text.charAt(at);
    if (code === 10) {
      lineStart = true;
      at += 1;
    } else if (isSpace(code)) at += 1;
    else if (char === "/" && text.charAt(at + 1) === "/") {
      const end = text.indexOf("\n", at);
      at = end < 0 ? text.length : end;
    } else if (char === '"') {
      // Las cadenas no pasan de línea.
      let end = at + 1;
      while (end < text.length && text[end] !== '"' && text[end] !== "\n") {
        end += text[end] === "\\" && text[end + 1] !== "\n" ? 2 : 1;
      }
      const open = text[end] !== '"';
      const content = text.slice(at + 1, end);
      push("string", content, Math.min(open ? end : end + 1, text.length), open);
    } else if (isWordPart(code)) {
      let end = at + 1;
      while (end < text.length && isWordPart(text.charCodeAt(end))) end += 1;
      push("word", text.slice(at, end), end);
    } else {
      const end = char === "@" && text.charAt(at + 1) === "@" ? at + 2 : at + 1;
      push("punct", text.slice(at, end), end);
    }
  }
  return found;
}

const is = (piece: Piece | undefined, sign: string): boolean =>
  piece?.kind === "punct" && piece.text === sign;

function isHeader(all: readonly Piece[], at: number): boolean {
  const kind = all[at];
  return (
    kind?.kind === "word" &&
    KINDS.has(kind.text) &&
    all[at + 1]?.kind === "word" &&
    is(all[at + 2], "{")
  );
}

/** Los bloques de un archivo. Lo que no lo es, o lo que no se cierra, se dice. */
export function blocksOf(text: string, report: Report): Block[] {
  const all = pieces(text);
  for (const { open, start } of all) if (open) report.add("unclosed", start, start + 1);
  const startsBlock = (at: number) => all[at]?.lineStart === true && isHeader(all, at);
  const blocks: Block[] = [];
  let at = 0;
  while (at < all.length) {
    const first = all[at] as Piece;
    let end = at + 1;
    if (!isHeader(all, at)) {
      while (end < all.length && !startsBlock(end)) end += 1;
      report.add("block", first.start, first.end);
      at = end;
      continue;
    }
    end = at + 3;
    while (end < all.length && !is(all[end], "}") && !startsBlock(end)) end += 1;
    const closed = is(all[end], "}");
    const last = (closed ? all[end] : all[end - 1]) as Piece;
    const name = (all[at + 1] as Piece).text;
    const block = { kind: first.text, name, body: all.slice(at + 3, end), report };
    blocks.push({ ...block, start: first.start, end: last.end });
    if (!closed) {
      report.add("block", first.start, last.end, name.slice(0, MAX_NAME));
    }
    at = closed ? end + 1 : end;
  }
  return blocks;
}

/** Parte en líneas, sin cortar dentro de un paréntesis o un corchete. */
function linesOf(body: readonly Piece[]): Piece[][] {
  const lines: Piece[][] = [];
  let line: Piece[] = [];
  let depth = 0;
  /** La cadena sin cerrar se ha llevado el paréntesis: la línea acaba con ella. */
  let broken = false;
  for (const piece of body) {
    if (piece.lineStart && (depth <= 0 || broken) && line.length > 0) {
      lines.push(line);
      line = [];
      depth = 0;
      broken = false;
    }
    broken ||= piece.open;
    if (is(piece, "(") || is(piece, "[")) depth += 1;
    else if (is(piece, ")") || is(piece, "]")) depth -= 1;
    line.push(piece);
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

/** Desde un `(`, la posición de su `)` o el final. */
function closeOf(line: readonly Piece[], open: number): number {
  let depth = 0;
  for (let at = open; at < line.length; at += 1) {
    if (is(line[at], "(")) depth += 1;
    else if (is(line[at], ")")) {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  return line.length;
}

/** Los nombres de la primera lista `[a, b(sort: Desc)]`. */
function names(tokens: readonly Piece[]): string[] {
  const found: string[] = [];
  let at = tokens.findIndex((piece) => is(piece, "["));
  if (at < 0) return found;
  let depth = 0;
  for (at += 1; at < tokens.length; at += 1) {
    const piece = tokens[at] as Piece;
    if (is(piece, "(")) depth += 1;
    else if (is(piece, ")")) depth -= 1;
    else if (depth === 0 && is(piece, "]")) break;
    else if (depth === 0 && piece.kind === "word") found.push(piece.text);
  }
  return found;
}

function relationOf(args: readonly Piece[]): NonNullable<Field["relation"]> {
  const relation = { name: "", fields: [] as string[], references: [] as string[] };
  let depth = 0;
  let start = 0;
  for (let at = 0; at <= args.length; at += 1) {
    const piece = args[at];
    if (is(piece, "[") || is(piece, "(")) depth += 1;
    else if (is(piece, "]") || is(piece, ")")) depth -= 1;
    if (at < args.length && !(depth === 0 && is(piece, ","))) continue;
    const arg = args.slice(start, at);
    start = at + 1;
    const key = is(arg[1], ":") ? arg[0]?.text : "name";
    const value = is(arg[1], ":") ? arg.slice(2) : arg;
    if (key === "fields") relation.fields = names(value);
    else if (key === "references") relation.references = names(value);
    else if (key === "name" && value[0]?.kind === "string") relation.name = value[0].text;
  }
  return relation;
}

/** `nombre Tipo[]? @atributos`, o `null` si no lo es. */
function fieldOf(line: readonly Piece[]): Field | null {
  const [name, type] = line;
  if (name?.kind !== "word" || type?.kind !== "word") return null;
  if (name.text.length > MAX_NAME || type.text.length > MAX_NAME) return null;
  const field: Field = {
    ...{ name: name.text, type: type.text, list: false, optional: false },
    ...{ id: false, unique: false, relation: null },
    ...{ start: name.start, end: (line.at(-1) as Piece).end },
  };
  let at = 2;
  // `Unsupported("…")`.
  if (is(line[at], "(")) at = closeOf(line, at) + 1;
  if (is(line[at], "[") && is(line[at + 1], "]")) {
    field.list = true;
    at += 2;
  }
  if (is(line[at], "?")) {
    field.optional = true;
    at += 1;
  }
  if (at < line.length && !is(line[at], "@")) return null;
  for (; at < line.length; at += 1) {
    // Tras los atributos no va nada más: sería otro campo en la misma línea.
    if (!is(line[at], "@")) return null;
    const attribute = line[at + 1]?.text;
    let after = at + 2;
    while (is(line[after], ".")) after += 2;
    const open = is(line[after], "(");
    const close = open ? closeOf(line, after) : after - 1;
    if (attribute === "id") field.id = true;
    else if (attribute === "unique") field.unique = true;
    else if (attribute === "relation") {
      field.relation = relationOf(open ? line.slice(after + 1, close) : []);
    }
    at = close;
  }
  return field;
}

export function modelOf({ name, body, report, start, end }: Block): Model {
  const model: Model = { name, fields: [], id: [], uniques: [], report, start, end };
  const seen = new Set<string>();
  for (const line of linesOf(body)) {
    const first = line[0] as Piece;
    if (is(first, "@@")) {
      const attribute = line[1]?.text;
      if (attribute === "id") model.id = names(line);
      else if (attribute === "unique") model.uniques.push(names(line));
      continue;
    }
    const field = fieldOf(line);
    if (field && !seen.has(field.name)) {
      seen.add(field.name);
      model.fields.push(field);
    } else report.add("line", first.start, (line.at(-1) as Piece).end, name);
  }
  return model;
}
