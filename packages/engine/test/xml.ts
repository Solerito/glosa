// Un analizador de XML estricto para las pruebas del SVG, sin nada del motor. Admite solo lo que un
// SVG exportado puede llevar: elementos, atributos, texto y las entidades de XML. Ni comentarios, ni
// CDATA, ni instrucciones, ni DOCTYPE. Lanza si el documento no está bien formado.

export interface XmlElement {
  name: string;
  attributes: Map<string, string>;
  children: XmlElement[];
  /** El texto propio, con las entidades ya leídas. */
  text: string;
}

/** Lo que XML 1.0 admite en un documento (producción `Char`). */
const FORBIDDEN = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(raw: string): string {
  if (raw.includes("<")) throw new Error(`"<" suelto en: ${raw.slice(0, 80)}`);
  return raw.replace(/&([^;&]*;?)/g, (whole, body: string) => {
    if (!body.endsWith(";")) throw new Error(`"&" suelto en: ${raw.slice(0, 80)}`);
    const name = body.slice(0, -1);
    const named = Object.hasOwn(NAMED, name) ? NAMED[name] : undefined;
    if (named !== undefined) return named;
    const number = /^#(?:x([0-9a-fA-F]+)|([0-9]+))$/.exec(name);
    const code = number ? Number.parseInt(number[1] ?? number[2] ?? "", number[1] ? 16 : 10) : -1;
    const char = code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    if (char === "" || FORBIDDEN.test(char)) throw new Error(`entidad desconocida: ${whole}`);
    return char;
  });
}

const NAME = /[A-Za-z_][A-Za-z0-9_.:-]*/y;
const SPACE = /[ \t\r\n]*/y;

export function parseXml(source: string): XmlElement {
  const bad = FORBIDDEN.exec(source);
  if (bad) throw new Error(`carácter prohibido U+${bad[0].codePointAt(0)?.toString(16)}`);
  let at = 0;

  const read = (pattern: RegExp): string => {
    pattern.lastIndex = at;
    const found = pattern.exec(source);
    if (!found) throw new Error(`se esperaba ${pattern.source} en ${at}`);
    at = pattern.lastIndex;
    return found[0];
  };
  const expect = (text: string) => {
    if (!source.startsWith(text, at)) throw new Error(`se esperaba ${text} en ${at}`);
    at += text.length;
  };

  const element = (): XmlElement => {
    expect("<");
    const found: XmlElement = { name: read(NAME), attributes: new Map(), children: [], text: "" };
    for (;;) {
      const space = read(SPACE);
      if (source.startsWith("/>", at)) {
        at += 2;
        return found;
      }
      if (source.startsWith(">", at)) break;
      if (space === "") throw new Error(`falta un espacio en ${at}`);
      const name = read(NAME);
      expect('="');
      const end = source.indexOf('"', at);
      if (end < 0) throw new Error("atributo sin cerrar");
      if (found.attributes.has(name)) throw new Error(`atributo repetido: ${name}`);
      found.attributes.set(name, decode(source.slice(at, end)));
      at = end + 1;
    }
    at += 1;
    for (;;) {
      const open = source.indexOf("<", at);
      if (open < 0) throw new Error(`${found.name} sin cerrar`);
      const raw = source.slice(at, open);
      if (raw.includes("]]>")) throw new Error('"]]>" en el texto');
      found.text += decode(raw);
      at = open;
      if (source.startsWith("</", at)) {
        at += 2;
        if (read(NAME) !== found.name) throw new Error(`cierre cruzado de ${found.name}`);
        read(SPACE);
        expect(">");
        return found;
      }
      found.children.push(element());
    }
  };

  const root = element();
  read(SPACE);
  if (at !== source.length) throw new Error("hay algo detrás del documento");
  return root;
}

/** El elemento y todo lo que lleva dentro. */
export const every = (element: XmlElement): XmlElement[] => [
  element,
  ...element.children.flatMap(every),
];
