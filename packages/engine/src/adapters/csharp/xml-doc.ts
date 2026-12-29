// El XML de un comentario de documentación, leído a mano (R13 a R15). Lo que no se entiende se queda
// como texto: no se pierde nada. Todo en pasadas lineales, porque puede medir 1 MB.
import type { DocComment } from "../../model/project";
import { closesFence, fences, opensFence } from "../shared/blocks";

export type XmlDoc = Pick<
  DocComment,
  "summary" | "description" | "params" | "returns" | "throws" | "examples" | "tags"
>;

type Attributes = ReadonlyMap<string, string>;

type Token =
  | { kind: "text"; text: string }
  | { kind: "open" | "close" | "empty"; name: string; attributes: Attributes; raw: string };

/** Las que se conocen: una sin cerrar o suelta es un comentario mal formado. */
const KNOWN: ReadonlySet<string> = new Set([
  ...["summary", "remarks", "param", "typeparam", "returns", "value", "exception", "example"],
  ...["inheritdoc", "see", "seealso", "paramref", "typeparamref", "c", "code", "para", "br"],
  ...["list", "listheader", "item", "term", "description"],
]);
/** Las que son una sección, si no están dentro de otra. */
const SECTIONS: ReadonlySet<string> = new Set([
  ...["summary", "remarks", "param", "typeparam", "returns", "value", "exception", "example"],
]);
/** Las que valen en mitad del texto aunque no estén dentro de ninguna sección. */
const INLINE: ReadonlySet<string> = new Set([
  ...["see", "paramref", "typeparamref", "c", "code", "para", "br", "list", "listheader"],
  ...["item", "term", "description", "a", "b", "i", "em", "strong"],
]);
/** Más hondo, las etiquetas no se miran: cada nivel vuelve a leer lo de dentro. */
const MAX_DEPTH = 16;

const NAME = /[A-Za-z_][\w.:-]{0,39}/y;
const ATTRIBUTE = /\s+([A-Za-z_][\w.:-]{0,39})\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const TAG_END = /\s*(\/?)>/y;
const ENTITY = /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|lt|gt|amp|quot|apos);/g;
const ENTITIES: ReadonlyMap<string, string> = new Map([
  ["lt", "<"],
  ["gt", ">"],
  ["amp", "&"],
  ["quot", '"'],
  ["apos", "'"],
]);
const CDATA = "<![CDATA[";

const decode = (text: string): string =>
  text.replace(ENTITY, (written, name: string) => {
    if (!name.startsWith("#")) return ENTITIES.get(name) ?? written;
    const code = name[1] === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    const isValid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return isValid ? String.fromCodePoint(code) : written;
  });

/** La etiqueta que empieza en `at`, o `null` si eso es un `<` suelto. */
function tagAt(text: string, at: number): { token: Token; end: number } | null {
  const isClose = text[at + 1] === "/";
  NAME.lastIndex = at + (isClose ? 2 : 1);
  const name = NAME.exec(text)?.[0];
  if (!name) return null;
  let next = NAME.lastIndex;
  const attributes = new Map<string, string>();
  while (!isClose) {
    ATTRIBUTE.lastIndex = next;
    const found = ATTRIBUTE.exec(text);
    if (!found) break;
    attributes.set(found[1] as string, decode(found[2] ?? found[3] ?? ""));
    next = ATTRIBUTE.lastIndex;
  }
  TAG_END.lastIndex = next;
  const closing = TAG_END.exec(text);
  if (!closing || (isClose && closing[1])) return null;
  const end = TAG_END.lastIndex;
  // `<br>` no lleva nada dentro, se escriba como se escriba.
  const kind = name === "br" ? "empty" : isClose ? "close" : closing[1] ? "empty" : "open";
  return { token: { kind, name, attributes, raw: text.slice(at, end) }, end };
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let pending = "";
  const flush = () => {
    if (pending !== "") tokens.push({ kind: "text", text: decode(pending) });
    pending = "";
  };
  let at = 0;
  // Sin un `]]>` detrás, los siguientes tampoco lo tienen.
  let hasCdataEnd = true;
  while (at < text.length) {
    const open = text.indexOf("<", at);
    if (open < 0) break;
    pending += text.slice(at, open);
    if (hasCdataEnd && text.startsWith(CDATA, open)) {
      const close = text.indexOf("]]>", open + CDATA.length);
      if (close >= 0) {
        flush();
        tokens.push({ kind: "text", text: text.slice(open + CDATA.length, close) });
        at = close + 3;
        continue;
      }
      hasCdataEnd = false;
    }
    const tag = tagAt(text, open);
    if (tag) {
      flush();
      tokens.push(tag.token);
      at = tag.end;
    } else {
      pending += "<";
      at = open + 1;
    }
  }
  pending += text.slice(at);
  flush();
  return tokens;
}

/** Las etiquetas sin pareja. */
function unmatched(tokens: readonly Token[]): Set<number> {
  const open: { name: string; at: number }[] = [];
  const counts = new Map<string, number>();
  const found = new Set<number>();
  for (const [at, token] of tokens.entries()) {
    if (token.kind === "open") {
      open.push({ name: token.name, at });
      counts.set(token.name, (counts.get(token.name) ?? 0) + 1);
    } else if (token.kind === "close") {
      if (!counts.get(token.name)) {
        found.add(at);
        continue;
      }
      for (let item = open.pop(); item; item = open.pop()) {
        counts.set(item.name, (counts.get(item.name) as number) - 1);
        if (item.name === token.name) break;
        found.add(item.at);
      }
    }
  }
  for (const { at } of open) found.add(at);
  return found;
}

/** Sin líneas en blanco de más ni blancos en los extremos. */
const tidy = (text: string): string => text.replace(/\n{3,}/g, "\n\n").trim();
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
/**
 * En una línea, salvo los elementos de una lista de dentro, cada uno en la suya, y el código, que
 * conserva las suyas.
 */
function itemText(text: string): string {
  const lines = text.split("\n");
  const blocks = fences(lines);
  let out = "";
  let loose: string[] = [];
  const add = (piece: string) => {
    out += out === "" ? piece : `\n${piece}`;
  };
  const flush = () => {
    const joined = loose
      .join("\n")
      .split(/\n[ \t]*(?=- )/)
      .map(oneLine)
      .filter(Boolean)
      .join("\n  ");
    loose = [];
    if (joined) add(out !== "" && joined.startsWith("- ") ? `  ${joined}` : joined);
  };
  for (let at = 0; at < lines.length; at += 1) {
    const close = blocks.get(at);
    if (close === undefined) loose.push(lines[at] as string);
    else {
      flush();
      add(lines.slice(at, close + 1).join("\n"));
      at = close;
    }
  }
  flush();
  return out;
}

/** Empieza o acaba en un bloque de código: su valla necesita una línea para ella. */
const opensBlock = (text: string): boolean => opensFence(text.split("\n", 1)[0] as string);
const closesBlock = (text: string): boolean => closesFence(text.slice(text.lastIndexOf("\n") + 1));

/** Los une con `separator`, o en líneas distintas si hay una valla en medio. */
function joined(first: string, second: string, separator: string, isClosed: boolean): string {
  if (!first || !second) return first || second;
  if (isClosed) return `${first}\n${second}`;
  if (opensBlock(second)) return `${first}${separator.trimEnd()}\n${second}`;
  return `${first}${separator}${second}`;
}

/** `T:A.Lista{T}` es `A.Lista<T>`. */
const reference = (cref: string): string =>
  cref
    .replace(/^[A-Z!]:/, "")
    .replaceAll("{", "<")
    .replaceAll("}", ">");

function longestBackticks(text: string): number {
  let longest = 0;
  let run = 0;
  for (let at = 0; at < text.length; at += 1) {
    run = text[at] === "`" ? run + 1 : 0;
    if (run > longest) longest = run;
  }
  return longest;
}

function inlineCode(text: string): string {
  const content = oneLine(text);
  if (content === "") return "";
  if (!content.includes("`")) return `\`${content}\``;
  const space = content.startsWith("`") || content.endsWith("`") ? " " : "";
  return `\`\`${space}${content}${space}\`\``;
}

/** Sin las líneas en blanco de los extremos ni la sangría que comparten todas. */
function dedent(text: string): string {
  const lines = text.split("\n");
  let from = 0;
  let to = lines.length;
  while (from < to && (lines[from] as string).trim() === "") from += 1;
  while (to > from && (lines[to - 1] as string).trim() === "") to -= 1;
  let margin = Number.POSITIVE_INFINITY;
  for (let at = from; at < to; at += 1) {
    const line = lines[at] as string;
    if (line.trim() !== "") margin = Math.min(margin, line.length - line.trimStart().length);
  }
  return lines
    .slice(from, to)
    .map((line) => line.slice(margin))
    .join("\n");
}

function fenced(code: string): string {
  const fence = "`".repeat(Math.max(3, longestBackticks(code) + 1));
  return `\n\n${fence}\n${code}\n${fence}\n\n`;
}

interface Frame {
  name: string;
  attributes: Attributes;
  text: string;
  /** Lo de un `item`, y si cada uno acaba en un bloque de código. */
  term: string;
  detail: string;
  closed: { term: boolean; detail: boolean };
  /** Lo de un `example`. */
  codes: string[];
}

const frameOf = (name: string, attributes: Attributes): Frame => ({
  name,
  attributes,
  text: "",
  term: "",
  detail: "",
  closed: { term: false, detail: false },
  codes: [],
});

class Reader {
  private readonly summaries: string[] = [];
  private readonly remarks: string[] = [];
  private readonly params: XmlDoc["params"] = [];
  private readonly returns: string[] = [];
  private readonly throws: XmlDoc["throws"] = [];
  private readonly examples: string[] = [];
  private readonly tags: XmlDoc["tags"] = [];
  private readonly root = frameOf("", new Map());
  private readonly stack: Frame[] = [this.root];
  /** Las etiquetas abiertas que no se han mirado por pasar de hondo. */
  private skipped = 0;
  /** En cuántos `code` se está: dentro, la sangría es del código. */
  private inCode = 0;

  private get current(): Frame {
    return this.stack.at(-1) as Frame;
  }

  text(written: string): void {
    const { current } = this;
    if (this.inCode > 0) current.text += written;
    // Entre los elementos de una lista no hay nada que decir.
    else if (current.name !== "list" || written.trim() !== "") {
      current.text += written.replace(/\n[ \t]+/g, "\n");
    }
  }

  open(name: string, attributes: Attributes): void {
    if (this.stack.length > MAX_DEPTH) {
      this.skipped += 1;
      return;
    }
    if (name === "code") this.inCode += 1;
    this.stack.push(frameOf(name, attributes));
  }

  close(): void {
    if (this.skipped > 0) {
      this.skipped -= 1;
      return;
    }
    const frame = this.stack.pop() as Frame;
    if (frame.name === "code") this.inCode -= 1;
    this.current.text += this.render(frame);
  }

  private tag(name: string, ...texts: (string | undefined)[]): string {
    this.tags.push({ name, text: texts.filter(Boolean).join(" ") });
    return "";
  }

  /** Lo que queda en el texto de quien contiene `frame`, que ya no está en la pila. */
  private render(frame: Frame): string {
    const { name, attributes, text } = frame;
    const atRoot = this.stack.length === 1;
    const cref = attributes.get("cref");
    const target = cref === undefined ? undefined : reference(cref);
    const named = attributes.get("name")?.replace(/^@/, "");
    if (atRoot && SECTIONS.has(name)) return this.section(frame, target, named);
    switch (name) {
      case "inheritdoc":
        return this.tag(name, target, tidy(text));
      case "see":
      case "seealso": {
        if (atRoot && name === "seealso") return this.tag(name, tidy(text) || target);
        const href = attributes.get("href");
        const word = attributes.get("langword");
        if (text.trim() !== "") return href ? `${text} (${href})` : text;
        if (target !== undefined) return inlineCode(target);
        return word === undefined ? (href ?? "") : inlineCode(word);
      }
      case "paramref":
      case "typeparamref":
        return `${inlineCode(named ?? "")}${text}`;
      case "c":
        return inlineCode(text);
      case "code": {
        const code = dedent(text);
        if (code === "") return "";
        // Solo el de un `example` suelto va a `examples`; dentro de otra sección, se queda en ella.
        const example = this.stack[1];
        if (example?.name !== "example") return fenced(code);
        example.codes.push(code);
        return "";
      }
      case "para":
        return `\n\n${text.trim()}\n\n`;
      case "br":
        return `\n${text}`;
      case "a": {
        const href = attributes.get("href");
        return href ? `${text} (${href})` : text;
      }
      case "term":
      case "description": {
        const parent = this.current;
        if (parent.name !== "item" && parent.name !== "listheader") return text;
        const value = itemText(text);
        const key = name === "term" ? "term" : "detail";
        if (!value) return "";
        // Sumando y no juntando: un elemento puede llevar miles. Por lo mismo, si acaba en una
        // valla se apunta: mirarlo en lo ya junto sería cuadrático.
        parent[key] = joined(parent[key], value, " ", parent.closed[key]);
        parent.closed[key] = closesBlock(value);
        return "";
      }
      case "item":
      case "listheader": {
        const pair = joined(frame.term, frame.detail, ": ", frame.closed.term);
        const own = itemText(text);
        const line = joined(own, pair, " ", closesBlock(own));
        if (line === "") return "";
        // Solo código: detrás de una viñeta, la valla no se vería como tal.
        return opensBlock(line) ? `\n\n${line}` : `\n- ${line}`;
      }
      case "list":
        return `\n\n${text.trim()}\n\n`;
      default:
        if (atRoot && !INLINE.has(name)) return this.tag(name, tidy(text) || target || named);
        return text;
    }
  }

  private section(frame: Frame, target: string | undefined, named: string | undefined): string {
    const text = tidy(frame.text);
    switch (frame.name) {
      case "summary":
        if (text) this.summaries.push(text);
        break;
      case "remarks":
        if (text) this.remarks.push(text);
        break;
      case "param":
        if (named === undefined) return frame.text;
        this.params.push({ name: named, text });
        break;
      case "typeparam":
        this.tag(
          "typeparam",
          named === undefined ? text : [named, text].filter(Boolean).join(": "),
        );
        break;
      case "returns":
      case "value":
        if (text) this.returns.push(text);
        break;
      case "exception":
        this.throws.push({ type: target ?? "", text });
        break;
      case "example":
        // El código va de ejemplo; lo que lo acompaña, a la descripción.
        if (frame.codes.length === 0) {
          if (text) this.examples.push(text);
        } else {
          for (const code of frame.codes) this.examples.push(code);
          if (text) this.remarks.push(text);
        }
        break;
    }
    return "";
  }

  result(): XmlDoc {
    const loose = tidy(this.root.text);
    let summary = this.summaries.join("\n\n");
    const rest = [...this.remarks];
    if (summary === "") summary = loose;
    else if (loose) rest.push(loose);
    return {
      summary,
      description: rest.join("\n\n"),
      params: this.params,
      returns: this.returns.join("\n\n") || null,
      throws: this.throws,
      examples: this.examples,
      tags: this.tags,
    };
  }
}

/** Las marcas que, en un comentario mal formado, solo estorban: no llevan nada dentro. */
const WRAPPERS = /<\/?(?:summary|remarks)\s*>/g;

export function parseXmlDoc(text: string): XmlDoc {
  const tokens = tokenize(text);
  const lonely = unmatched(tokens);
  const isMalformed = [...lonely].some((at) => {
    const token = tokens[at] as Token;
    return token.kind !== "text" && KNOWN.has(token.name);
  });
  const reader = new Reader();
  if (isMalformed) {
    // Sale entero, tal como está escrito (R15).
    reader.text(decode(text.replace(WRAPPERS, "")));
    for (const token of tokens) {
      if (token.kind === "empty" && token.name === "inheritdoc") {
        reader.open(token.name, token.attributes);
        reader.close();
      }
    }
    return reader.result();
  }
  for (const [at, token] of tokens.entries()) {
    if (token.kind === "text") reader.text(token.text);
    // Una desconocida sin pareja es texto: `List<T>`.
    else if (lonely.has(at)) reader.text(token.raw);
    else if (token.kind === "close") reader.close();
    else {
      reader.open(token.name, token.attributes);
      if (token.kind === "empty") reader.close();
    }
  }
  return reader.result();
}
