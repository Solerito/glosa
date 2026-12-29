// Lee el texto de un `/** */`. Todo en pasadas lineales: el comentario puede medir 1 MB.
import type { DocComment, Span } from "../../model/project";
import { fences, indentOf, paragraphs } from "../shared/blocks";

export interface ParsedDoc {
  doc: DocComment;
  /** `@file`, `@module`…: es el comentario del archivo. */
  isModule: boolean;
  /** `@typedef` o `@callback`: describe un tipo, no lo que venga detrás. */
  isTypeBlock: boolean;
  /** Los tipos que escribe el autor, para JavaScript. */
  paramTypes: Map<string, string>;
  returnType: string | null;
  type: string | null;
}

interface Block {
  name: string;
  /** Lleva `(`, `.` o `/` detrás: puede ser otra cosa, como un paquete. */
  isCall: boolean;
  lines: string[];
  /** En qué columna empieza lo escrito tras la etiqueta. */
  column: number;
}

/**
 * Una etiqueta. Con el segundo grupo, si el nombre no es conocido o está en un ejemplo, es código:
 * `@Module(…)`, `@app.get`, `@nestjs/common`.
 */
const TAG = /^@([A-Za-z][A-Za-z0-9_-]*)(\(|\.[A-Za-z_$]|\/)?/;
const MODULE_TAGS = new Set(["file", "fileoverview", "module", "packageDocumentation"]);
const TYPE_TAGS = new Set(["typedef", "callback"]);
/** Las que son el resumen o la descripción escritos con etiqueta. `true`: el resumen. */
const PROSE_TAGS: ReadonlyMap<string, boolean> = new Map([
  ["summary", true],
  ["description", false],
  ["desc", false],
  ["classdesc", false],
]);
/** Con las que se dice de qué va un archivo. */
const OVERVIEW_TAGS = new Set(["file", "fileoverview", "overview", "packageDocumentation"]);
/** Las que se separan del texto: ninguna valla las cruza. */
const SPLIT_TAGS = new Set(
  "param arg argument returns return throws exception example deprecated".split(" "),
);
/** Las de JSDoc y TSDoc. Dentro de un ejemplo, lo demás que empiece por `@` es código. */
const KNOWN_TAGS = new Set(
  (
    "abstract access alias alpha arg argument async augments author beta borrows callback category class " +
    "classdesc const constant constructor constructs copyright default defaultValue defaultvalue " +
    "deprecated desc description emits enum event eventProperty example exception experimental " +
    "exports extends external file fileoverview fires func function generator global group hidden " +
    "hideconstructor host ignore implements inheritDoc inheritdoc inner instance interface " +
    "internal kind label lends license listens member memberof method mixes mixin module " +
    "modifies name namespace overload override overview package packageDocumentation param " +
    "private privateRemarks prop property protected public readonly remarks requires return " +
    "returns satisfies sealed see since static summary template this throws todo tutorial type " +
    "typeParam typedef var variation version virtual yield yields"
  ).split(" "),
);

/** Sin la sangría ni el `*` de cada línea. */
function cleanLines(comment: string): string[] {
  let body = comment.slice(3, -2);
  let end = body.length;
  while (end > 0 && body.charAt(end - 1) === "*") end -= 1;
  body = body.slice(0, end);
  const lines = body.split("\n").map((line, at) => {
    let text = line.trimStart();
    // En la primera, un `*` que no va pegado a `/**` es texto: `/** **Nota:** */`.
    const isGutter = text.startsWith("*") && (at > 0 || text === line);
    // El blanco que sigue al `*`, espacio o tabulador, es margen.
    if (isGutter) text = text.slice(text.charAt(1) === " " || text.charAt(1) === "\t" ? 2 : 1);
    return text.trimEnd();
  });
  return dedented(lines);
}

/**
 * La sangría de referencia es la del primer texto, no la del margen: se quita de todas las líneas, y
 * solo es código lo que tiene cuatro columnas más. Con texto junto a `/**`, es ninguna.
 */
function dedented(lines: string[]): string[] {
  const first = lines.find((line) => line !== "") ?? "";
  const margin = indentOf(first);
  if (margin === 0) return lines;
  const margins = exampleMargins(lines, margin);
  return lines.map((line, row) => line.slice(leading(line, margins.get(row) ?? margin)));
}

/**
 * Lo que se puede quitar en las líneas de cada `@example`: si el primer texto está más sangrado que
 * su código, quitarle lo mismo se llevaría la sangría del ejemplo.
 */
function exampleMargins(lines: readonly string[], margin: number): ReadonlyMap<number, number> {
  const found = new Map<number, number>();
  let rows: number[] | null = null;
  let least = margin;
  const close = () => {
    for (const row of rows ?? []) found.set(row, least);
    rows = null;
    least = margin;
  };
  for (const [row, line] of lines.entries()) {
    const tag = tagOf(line);
    if (tag && !tag.isCall && KNOWN_TAGS.has(tag.name)) {
      close();
      if (tag.name === "example") rows = [];
    } else if (rows && line !== "") {
      rows.push(row);
      least = Math.min(least, indentOf(line));
    }
  }
  close();
  return found;
}

/**
 * La etiqueta con la que empieza la línea, o `null` si no empieza por ninguna. `isCall`: lleva `(`,
 * `.` o `/` detrás, y solo vale si es conocida.
 */
function tagOf(line: string): { name: string; rest: string; isCall: boolean } | null {
  const trimmed = line.trimStart();
  const tag = TAG.exec(trimmed);
  if (!tag) return null;
  const name = tag[1] ?? "";
  const isCall = tag[2] !== undefined;
  if (isCall && !KNOWN_TAGS.has(name)) return null;
  return { name, rest: trimmed.slice(name.length + 1).trimStart(), isCall };
}

/** Puede ser una etiqueta que no se conoce: un decorador empieza por mayúscula. */
const isLower = (name: string) => /^[a-z]/.test(name);

/**
 * De cada línea, si lo que la sigue, saltando los blancos, son solo etiquetas o nada. Una que no se
 * conoce cuenta como tal si empieza en minúscula, va sola en su línea y lo de detrás también.
 */
function onlyTagsAfter(lines: readonly string[]): boolean[] {
  const found = new Array<boolean>(lines.length);
  let onlyTags = true;
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    found[at] = onlyTags;
    const line = lines[at] as string;
    if (line === "") continue;
    const tag = tagOf(line);
    onlyTags =
      tag !== null &&
      !tag.isCall &&
      (KNOWN_TAGS.has(tag.name) || (isLower(tag.name) && tag.rest === "" && onlyTags));
  }
  return found;
}

function split(lines: string[]): { text: string[]; blocks: Block[] } {
  const text: string[] = [];
  const blocks: Block[] = [];
  // Una valla puede empezar en la línea de su etiqueta: `@example ```ts`.
  const tags = lines.map(tagOf);
  const code = fences(
    lines.map((line, at) => {
      const tag = tags[at];
      return tag && KNOWN_TAGS.has(tag.name) ? tag.rest : line;
    }),
    (at) => {
      const tag = tags[at];
      return !!tag && !tag.isCall && SPLIT_TAGS.has(tag.name);
    },
  );
  const onlyTags = onlyTagsAfter(lines);
  /** Dónde se cierra la valla abierta, y si el bloque en el que se está ya ha cerrado alguna. */
  let close = -1;
  let hasCode = false;
  let hasText = false;
  for (const [at, line] of lines.entries()) {
    const tag = at <= close ? null : (tags[at] ?? null);
    // En un ejemplo, lo que no se conoce es un decorador, salvo que sea claro que ya ha acabado.
    const isCode =
      tag !== null &&
      blocks.at(-1)?.name === "example" &&
      (tag.isCall ||
        (!KNOWN_TAGS.has(tag.name) &&
          !(isLower(tag.name) && hasText && onlyTags[at] && (hasCode || tag.rest === ""))));
    if (tag && !isCode) {
      const column = line.length - tag.rest.length;
      blocks.push({ name: tag.name, isCall: tag.isCall, lines: [tag.rest], column });
      hasCode = false;
      hasText = tag.rest !== "";
    } else {
      (blocks.at(-1)?.lines ?? text).push(line);
      hasText ||= line !== "";
    }
    close = code.get(at) ?? close;
    if (at === close) hasCode = true;
  }
  return { text, blocks };
}

/** El `{tipo}` del principio, con las llaves equilibradas. `{@link …}` no es un tipo. */
function readType(body: string): { type: string | null; rest: string } {
  if (body.startsWith("{") && !body.startsWith("{@")) {
    let depth = 0;
    for (let at = 0; at < body.length; at += 1) {
      const char = body.charAt(at);
      if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      if (depth === 0) {
        return { type: body.slice(1, at).trim(), rest: body.slice(at + 1).trimStart() };
      }
    }
  }
  return { type: null, rest: body };
}

/** El nombre de un `@param`: `a`, `a.b` o `[a=1]`. */
function readName(body: string): { name: string; rest: string } {
  let end = body.search(/\s/);
  let name = body.slice(0, end < 0 ? body.length : end);
  if (body.startsWith("[")) {
    let depth = 0;
    for (end = 0; end < body.length; end += 1) {
      if (body.charAt(end) === "[") depth += 1;
      else if (body.charAt(end) === "]") depth -= 1;
      if (depth === 0) break;
    }
    const inner = body.slice(1, end);
    name = (inner.split("=", 1)[0] ?? "").trim();
    end += 1;
  }
  // El guion separa solo en la línea del nombre y con un blanco detrás: `-1` y una lista se quedan.
  const after = end < 0 ? "" : body.slice(end);
  const rest = after.replace(/^[ \t]*-(?=\s|$)/, "").trimStart();
  return { name, rest };
}

/** Quita las líneas en blanco de delante sin tocar la sangría, que en un ejemplo cuenta. */
function example(lines: string[]): string {
  const first = lines.findIndex((line) => line !== "");
  return first < 0 ? "" : lines.slice(first).join("\n").trimEnd();
}

const isProse = ({ name, isCall }: Block) => !isCall && PROSE_TAGS.has(name);

/** Los dos puntos de `@description: texto` no son del texto. */
const COLON = /^:(?=\s|$)[ \t]*/;

/**
 * Sin la sangría de lo que se alinea bajo el texto de la línea de la etiqueta, si alguna línea lo
 * hace justo en su columna: lo sangrado cuatro más sigue siendo código. Lo de dentro de una valla
 * sin alinear se queda como está.
 */
function aligned(lines: readonly string[], column: number): readonly string[] {
  const blocks = fences(lines);
  const moved = new Array<boolean>(lines.length).fill(true);
  let isAligned = false;
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] as string;
    const margin = indentOf(line);
    const close = blocks.get(at);
    if (line !== "" && margin === column) isAligned = true;
    if (close === undefined || margin >= column) continue;
    moved.fill(false, at, close + 1);
    at = close;
  }
  if (!isAligned) return lines;
  return lines.map((line, at) =>
    moved[at] && indentOf(line) >= column ? line.slice(leading(line, column)) : line,
  );
}

/** Cuántos blancos del principio ocupan esas columnas. */
function leading(line: string, columns: number): number {
  let at = 0;
  for (let column = 0; column < columns; at += 1) {
    if (line.charAt(at) === " ") column += 1;
    else if (line.charAt(at) === "\t") column += 4 - (column % 4);
    else break;
  }
  return at;
}

/** Sin la sangría con la que se alinea bajo su etiqueta, ni las líneas en blanco de los extremos. */
function prosePiece({ lines, column }: Block): string[] {
  const [written = "", ...more] = lines;
  const first = written.replace(COLON, "");
  let piece: readonly string[] = [first, ...more];
  if (first === "") piece = dedented(more);
  else {
    const under = aligned(more, column + written.length - first.length);
    piece = [first, ...(more[0] === "" ? under : dedented([...under]))];
  }
  const from = piece.findIndex((line) => line !== "");
  let to = piece.length;
  while (to > from && piece[to - 1] === "") to -= 1;
  return from < 0 ? [] : piece.slice(from, to);
}

/**
 * De dónde salen el resumen y la descripción. Sin etiquetas que lo digan, del texto suelto. Con
 * ellas: lo de `@summary`, el texto suelto y lo demás en su orden, cada cosa en su párrafo. Lo que
 * dice del archivo una etiqueta pasa también ahí: si no, dejaría de enseñarse.
 */
function proseOf(text: string[], blocks: readonly Block[]) {
  const moved = new Set<Block>();
  if (!blocks.some(isProse)) return { lines: text, moved };
  const summaries: string[][] = [];
  const others: string[][] = [];
  for (const block of blocks) {
    const isOverview = OVERVIEW_TAGS.has(block.name);
    if (!isProse(block) && !isOverview) continue;
    const piece = prosePiece(block);
    if (piece.length === 0) continue;
    moved.add(block);
    (PROSE_TAGS.get(block.name) ? summaries : others).push(piece);
  }
  const pieces = [...summaries, text, ...others].filter((piece) => piece.some(Boolean));
  const lines: string[] = [];
  for (const piece of pieces) {
    if (lines.length > 0) lines.push("");
    for (const line of piece) lines.push(line);
  }
  return { lines, moved };
}

export function parseJsDoc(comment: string, span: Span): ParsedDoc {
  const { text, blocks } = split(cleanLines(comment));
  const { lines: prose, moved } = proseOf(text, blocks);
  const parsed: ParsedDoc = {
    doc: {
      format: "jsdoc",
      ...paragraphs(prose),
      params: [],
      returns: null,
      throws: [],
      examples: [],
      deprecated: null,
      tags: [],
      span,
    },
    isModule: false,
    isTypeBlock: false,
    paramTypes: new Map(),
    returnType: null,
    type: null,
  };
  const { doc } = parsed;
  // Repetidas, ninguna se pierde.
  const returns: string[] = [];
  const deprecated: string[] = [];

  for (const block of blocks) {
    const { name, lines } = block;
    const body = lines.join("\n").trim();
    if (MODULE_TAGS.has(name)) parsed.isModule = true;
    if (TYPE_TAGS.has(name)) parsed.isTypeBlock = true;
    if (moved.has(block)) {
      // Su texto ya está arriba: la de un archivo se queda sin él, y las demás no hacen falta.
      if (!PROSE_TAGS.has(name)) doc.tags.push({ name, text: "" });
    } else if (PROSE_TAGS.has(name) && !block.isCall) continue;
    else if (name === "param" || name === "arg" || name === "argument") {
      const { type, rest } = readType(body);
      const param = readName(rest);
      if (param.name === "") doc.tags.push({ name, text: body });
      else {
        doc.params.push({ name: param.name, text: param.rest });
        if (type && !parsed.paramTypes.has(param.name)) parsed.paramTypes.set(param.name, type);
      }
    } else if (name === "returns" || name === "return") {
      const { type, rest } = readType(body);
      returns.push(rest);
      parsed.returnType ??= type || null;
    } else if (name === "throws" || name === "exception") {
      const { type, rest } = readType(body);
      doc.throws.push({ type: type ?? "", text: rest });
    } else if (name === "example") {
      doc.examples.push(example(lines));
    } else if (name === "deprecated") {
      deprecated.push(body);
    } else {
      if (name === "type") parsed.type ??= readType(body).type || null;
      doc.tags.push({ name, text: body });
    }
  }
  if (returns.length > 0) doc.returns = returns.filter(Boolean).join("\n\n");
  if (deprecated.length > 0) doc.deprecated = deprecated.filter(Boolean).join("\n\n");
  return parsed;
}
