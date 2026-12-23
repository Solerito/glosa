// Lee el texto de un `/** */`. Todo en pasadas lineales: el comentario puede medir 1 MB.
import type { DocComment, Span } from "../../model/project";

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

const TAG = /^@([A-Za-z][A-Za-z0-9_-]*)/;
const MODULE_TAGS = new Set(["file", "fileoverview", "module", "packageDocumentation"]);
const TYPE_TAGS = new Set(["typedef", "callback"]);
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
  return body.split("\n").map((line) => {
    let text = line.trimStart();
    if (text.startsWith("*")) text = text.slice(text.startsWith("* ") ? 2 : 1);
    return text.trimEnd();
  });
}

function split(lines: string[]): { text: string[]; blocks: Block[] } {
  const text: string[] = [];
  const blocks: Block[] = [];
  for (const line of lines) {
    const trimmed = line.trimStart();
    const tag = TAG.exec(trimmed);
    // `@Injectable()` dentro de un ejemplo es parte de él.
    const inExample = blocks.at(-1)?.name === "example";
    if (tag && !(inExample && !KNOWN_TAGS.has(tag[1] ?? ""))) {
      blocks.push({ name: tag[1] ?? "", lines: [trimmed.slice(tag[0].length).trimStart()] });
    } else {
      (blocks.at(-1)?.lines ?? text).push(line);
    }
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
  let rest = end < 0 ? "" : body.slice(end).trimStart();
  if (rest.startsWith("-")) rest = rest.slice(1).trimStart();
  return { name, rest };
}

/** Quita las líneas en blanco de delante sin tocar la sangría, que en un ejemplo cuenta. */
function example(lines: string[]): string {
  const first = lines.findIndex((line) => line !== "");
  return first < 0 ? "" : lines.slice(first).join("\n").trimEnd();
}

export function parseJsDoc(comment: string, span: Span): ParsedDoc {
  const { text, blocks } = split(cleanLines(comment));
  // Sin `shift` en bucle: con 1 MB de líneas en blanco sería cuadrático.
  const start = text.findIndex((line) => line !== "");
  const body = start < 0 ? [] : text.slice(start);
  const blank = body.indexOf("");
  const parsed: ParsedDoc = {
    doc: {
      format: "jsdoc",
      summary: body
        .slice(0, blank < 0 ? body.length : blank)
        .join("\n")
        .trim(),
      description:
        blank < 0
          ? ""
          : body
              .slice(blank + 1)
              .join("\n")
              .trim(),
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
      doc.returns ??= rest;
      parsed.returnType ??= type || null;
    } else if (name === "throws" || name === "exception") {
      const { type, rest } = readType(body);
      doc.throws.push({ type: type ?? "", text: rest });
    } else if (name === "example") {
      doc.examples.push(example(lines));
    } else if (name === "deprecated") {
      doc.deprecated ??= body;
    } else {
      if (name === "type") parsed.type ??= readType(body).type || null;
      doc.tags.push({ name, text: body });
    }
  }
  return parsed;
}
