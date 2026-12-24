// Un lector de XML acotado para los `.csproj`. No lee la DTD ni expande sus entidades. Una pasada,
// sin recursión ni expresiones que retrocedan.

export interface XmlElement {
  name: string;
  parent: XmlElement | null;
  /** Un valor es `null` si usa una entidad que no es de las de XML. */
  attributes: Map<string, string | null>;
  /** Su texto directo; `null` por lo mismo. */
  text: string | null;
  /** De `<` al final de su etiqueta de cierre. */
  start: number;
  end: number;
}

const MAX_DEPTH = 100;

const ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

function decode(raw: string): string | null {
  let isKnown = true;
  const text = raw.replace(/&(#x[0-9A-Fa-f]{1,6}|#\d{1,7}|[A-Za-z_][\w.-]{0,40});/g, (_, name) => {
    const entity = name as string;
    if (entity.startsWith("#")) {
      const isHex = entity.startsWith("#x");
      const code = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (code <= 0x10ffff) return String.fromCodePoint(code);
    } else {
      const known = ENTITIES.get(entity);
      if (known !== undefined) return known;
    }
    isKnown = false;
    return "";
  });
  return isKnown ? text : null;
}

const NAME = /[^\s/>=<"']+/y;
const SPACES = /\s*/y;

/** La etiqueta que abre en `from`; `null` si está mal escrita. */
function startTag(text: string, from: number) {
  let at = from + 1;
  const match = (pattern: RegExp): string => {
    pattern.lastIndex = at;
    const found = pattern.exec(text)?.[0] ?? "";
    at += found.length;
    return found;
  };
  const name = match(NAME);
  if (name === "") return null;
  const attributes: XmlElement["attributes"] = new Map();
  for (;;) {
    match(SPACES);
    if (text.startsWith(">", at)) return { name, attributes, end: at + 1, isClosed: false };
    if (text.startsWith("/>", at)) return { name, attributes, end: at + 2, isClosed: true };
    const attribute = match(NAME);
    match(SPACES);
    if (attribute === "" || text.charAt(at) !== "=") return null;
    at += 1;
    match(SPACES);
    const quote = text.charAt(at);
    if (quote !== '"' && quote !== "'") return null;
    const close = text.indexOf(quote, at + 1);
    if (close < 0) return null;
    attributes.set(attribute, decode(text.slice(at + 1, close)));
    at = close + 1;
  }
}

/** Dónde acaba `<!DOCTYPE …>`, con su subconjunto entre corchetes; `-1` si no acaba. */
function endOfDeclaration(text: string, from: number): number {
  let depth = 0;
  for (let at = from + 2; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === '"' || char === "'") {
      at = text.indexOf(char, at + 1);
      if (at < 0) return -1;
    } else if (char === "[") depth += 1;
    else if (char === "]") depth -= 1;
    else if (char === ">" && depth <= 0) return at + 1;
  }
  return -1;
}

/** Comentarios, CDATA e instrucciones: con qué empiezan y con qué acaban. */
const BLOCKS: [string, string][] = [
  ["<!--", "-->"],
  ["<![CDATA[", "]]>"],
  ["<?", "?>"],
];

/** Todos los elementos en orden de aparición, o `null` si no está bien formado. */
export function readXml(text: string): XmlElement[] | null {
  const elements: XmlElement[] = [];
  const open: { element: XmlElement; parts: (string | null)[] }[] = [];
  const addText = (part: string | null) => open.at(-1)?.parts.push(part);
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  while (at < text.length) {
    const found = text.indexOf("<", at);
    const tag = found < 0 ? text.length : found;
    if (tag > at) {
      const chunk = text.slice(at, tag);
      if (open.length > 0) addText(decode(chunk));
      else if (chunk.trim() !== "") return null;
    }
    if (found < 0) break;

    const block = BLOCKS.find(([start]) => text.startsWith(start, tag));
    if (block) {
      const [start, close] = block;
      const end = text.indexOf(close, tag + start.length);
      if (end < 0) return null;
      if (start === "<![CDATA[") addText(text.slice(tag + start.length, end));
      at = end + close.length;
    } else if (text.startsWith("<!", tag)) {
      at = endOfDeclaration(text, tag);
      if (at < 0) return null;
    } else if (text.startsWith("</", tag)) {
      const end = text.indexOf(">", tag + 2);
      const last = open.pop();
      if (end < 0 || !last || text.slice(tag + 2, end).trim() !== last.element.name) return null;
      const { element, parts } = last;
      element.text = parts.includes(null) ? null : parts.join("");
      element.end = end + 1;
      at = end + 1;
    } else {
      const started = startTag(text, tag);
      if (!started || open.length >= MAX_DEPTH) return null;
      const { name, attributes, end, isClosed } = started;
      const parent = open.at(-1)?.element ?? null;
      const element = { name, parent, attributes, text: "", start: tag, end };
      elements.push(element);
      if (!isClosed) open.push({ element, parts: [] });
      at = end;
    }
  }
  return open.length > 0 ? null : elements;
}
