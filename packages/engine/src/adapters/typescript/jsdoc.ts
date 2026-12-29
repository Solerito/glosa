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
  lines: string[];
}

/**
 * Una etiqueta. Con el segundo grupo, si el nombre no es conocido o está en un ejemplo, es código:
 * `@Module(…)`, `@app.get`, `@nestjs/common`.
 */
const TAG = /^@([A-Za-z][A-Za-z0-9_-]*)(\(|\.[A-Za-z_$]|\/)?/;
const MODULE_TAGS = new Set(["file", "fileoverview", "module", "packageDocumentation"]);
const TYPE_TAGS = new Set(["typedef", "callback"]);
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
  return lines.map((line) => {
    let at = 0;
    let columns = 0;
    while (columns < margin && (line.charAt(at) === " " || line.charAt(at) === "\t")) {
      columns += line.charAt(at) === " " ? 1 : 4 - (columns % 4);
      at += 1;
    }
    return line.slice(at);
  });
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
      blocks.push({ name: tag.name, lines: [tag.rest] });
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

export function parseJsDoc(comment: string, span: Span): ParsedDoc {
  const { text, blocks } = split(cleanLines(comment));
  const parsed: ParsedDoc = {
    doc: {
      format: "jsdoc",
      ...paragraphs(text),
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

  for (const { name, lines } of blocks) {
    const body = lines.join("\n").trim();
    if (MODULE_TAGS.has(name)) parsed.isModule = true;
    if (TYPE_TAGS.has(name)) parsed.isTypeBlock = true;
    if (name === "param" || name === "arg" || name === "argument") {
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
