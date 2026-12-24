// Dónde está escrita cada asignación de un TOML, que `smol-toml` no lo dice. Solo para un texto que
// él ya ha admitido. Una pasada y sin recursión; ante la duda, no apunta nada.

export interface TomlEntry {
  /** De la clave al final del valor. */
  start: number;
  end: number;
  /** Las cadenas de una línea y sin escapes del valor, con su primer sitio. */
  strings: Map<string, [number, number]>;
}

/** Más hondo no se busca nada, y así una cabecera enorme no se copia en cada clave. */
const MAX_KEY_PARTS = 6;
/**
 * De todas las partes juntas, que es lo que se copia en cada clave. Además, V8 no resume las cadenas
 * muy largas: como claves de un `Map` chocan todas las de la misma longitud.
 */
const MAX_PATH_CHARS = 512;

/** `null` si la ruta es demasiado larga para buscarla. Se mira antes de construir nada. */
export function tomlPath(parts: readonly string[]): string | null {
  if (parts.length > MAX_KEY_PARTS) return null;
  const length = parts.reduce((total, part) => total + part.length, 0);
  return length > MAX_PATH_CHARS ? null : JSON.stringify(parts);
}

interface Token {
  end: number;
  /** `null` si tiene escapes o varias líneas: no se compara. */
  content: string | null;
}

/** Desde una comilla, hasta después de la que cierra. */
function readString(text: string, from: number): Token {
  const quote = text.charAt(from);
  const isBasic = quote === '"';
  const triple = quote.repeat(3);
  const isLong = text.startsWith(triple, from);
  let at = from + (isLong ? 3 : 1);
  let hasEscapes = false;
  while (at < text.length) {
    if (isBasic && text.charAt(at) === "\\") {
      hasEscapes = true;
      at += 2;
    } else if (isLong && text.startsWith(triple, at)) {
      at += 3;
      // Hasta dos comillas más son del texto.
      for (let extra = 0; extra < 2 && text.charAt(at) === quote; extra += 1) at += 1;
      return { end: at, content: null };
    } else if (!isLong && text.charAt(at) === quote) {
      const content = hasEscapes ? null : text.slice(from + 1, at);
      return { end: at + 1, content };
    } else at += 1;
  }
  return { end: text.length, content: null };
}

const BARE = /[A-Za-z0-9_-]*/y;
const isBlank = (char: string) => char === " " || char === "\t" || char === "\r";

function skipBlanks(text: string, from: number): number {
  let at = from;
  while (isBlank(text.charAt(at))) at += 1;
  return at;
}

const endOfLine = (text: string, from: number): number => {
  const found = text.indexOf("\n", from);
  return found < 0 ? text.length : found;
};

/** `a.b."c"`. `parts` es `null` si alguna no se puede leer. */
function readKey(text: string, from: number): { parts: string[] | null; end: number } {
  const parts: string[] = [];
  let isReadable = true;
  let at = skipBlanks(text, from);
  while (at < text.length) {
    const char = text.charAt(at);
    if (char === '"' || char === "'") {
      const { end, content } = readString(text, at);
      if (content === null) isReadable = false;
      else parts.push(content);
      at = end;
    } else {
      BARE.lastIndex = at;
      BARE.test(text);
      parts.push(text.slice(at, BARE.lastIndex));
      at = BARE.lastIndex;
    }
    at = skipBlanks(text, at);
    if (text.charAt(at) !== ".") break;
    at = skipBlanks(text, at + 1);
  }
  return { parts: isReadable ? parts : null, end: at };
}

/** El valor acaba en el primer salto de línea con todos los corchetes cerrados. */
function readValue(text: string, from: number) {
  const strings: TomlEntry["strings"] = new Map();
  let depth = 0;
  let at = from;
  let end = from;
  while (at < text.length) {
    const char = text.charAt(at);
    if (char === '"' || char === "'") {
      const token = readString(text, at);
      if (token.content !== null && !strings.has(token.content)) {
        strings.set(token.content, [at, token.end]);
      }
      at = token.end;
      end = at;
      continue;
    }
    if (char === "#") {
      if (depth === 0) break;
      at = endOfLine(text, at);
      continue;
    }
    if (char === "\n") {
      if (depth === 0) break;
    } else if (!isBlank(char)) {
      if (char === "[" || char === "{") depth += 1;
      else if (char === "]" || char === "}") depth -= 1;
      end = at + 1;
    }
    at += 1;
  }
  return { end, next: at, strings };
}

export function locateToml(text: string): Map<string, TomlEntry> {
  const entries = new Map<string, TomlEntry>();
  /** La tabla en la que se está; `null` en una lista de tablas, que no se busca. */
  let table: string[] | null = [];
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (at < text.length) {
    at = skipBlanks(text, at);
    const char = text.charAt(at);
    if (char === "\n") at += 1;
    else if (char === "#") at = endOfLine(text, at);
    else if (char === "[") {
      const isList = text.charAt(at + 1) === "[";
      const { parts } = readKey(text, at + (isList ? 2 : 1));
      table = isList ? null : parts;
      at = endOfLine(text, at);
    } else if (at < text.length) {
      const key = readKey(text, at);
      const equals = text.indexOf("=", key.end);
      if (equals < 0) break;
      const value = readValue(text, equals + 1);
      // La cuenta, antes de juntar las partes: una clave puede traer miles.
      const isShort = table && key.parts && table.length + key.parts.length <= MAX_KEY_PARTS;
      const path = isShort ? tomlPath([...(table ?? []), ...(key.parts ?? [])]) : null;
      if (path !== null) {
        entries.set(path, { start: at, end: value.end, strings: value.strings });
      }
      at = value.next;
    }
  }
  return entries;
}
