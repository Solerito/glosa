// Dónde está escrita cada clave de un JSON, hasta el segundo nivel. Solo para un texto que
// `JSON.parse` ya ha admitido. Una pasada y sin recursión.

export interface JsonEntry {
  /** De la comilla de la clave al final de su valor. */
  start: number;
  end: number;
  keys: Map<string, JsonEntry>;
}

interface Open {
  isObject: boolean;
  /** Dónde se apuntan sus claves; `null` si no interesan. */
  keys: Map<string, JsonEntry> | null;
  entry: JsonEntry | null;
}

function endOfString(text: string, from: number): number {
  let at = from + 1;
  while (at < text.length && text.charAt(at) !== '"') at += text.charAt(at) === "\\" ? 2 : 1;
  return at + 1;
}

const DELIMITERS = new Set([",", "}", "]", " ", "\t", "\r", "\n"]);

export function locateKeys(text: string, from: number): Map<string, JsonEntry> {
  const root = new Map<string, JsonEntry>();
  const open: Open[] = [];
  /** La clave que espera su valor. */
  let entry: JsonEntry | null = null;
  let expectsKey = false;
  let at = from;
  while (at < text.length) {
    const char = text.charAt(at);
    if (char === '"') {
      const end = endOfString(text, at);
      if (expectsKey) {
        expectsKey = false;
        const keys = open.at(-1)?.keys;
        if (keys) {
          entry = { start: at, end, keys: new Map() };
          // Como `JSON.parse`, con una clave repetida vale la última.
          keys.set(JSON.parse(text.slice(at, end)) as string, entry);
        }
      } else if (entry) {
        entry.end = end;
        entry = null;
      }
      at = end;
      continue;
    }
    if (char === "{" || char === "[") {
      const isObject = char === "{";
      let keys: Open["keys"] = null;
      if (isObject && open.length === 0) keys = root;
      else if (isObject && open.length === 1 && entry) keys = entry.keys;
      open.push({ isObject, keys, entry });
      entry = null;
      expectsKey = isObject;
    } else if (char === "}" || char === "]") {
      const closed = open.pop();
      if (closed?.entry) closed.entry.end = at + 1;
      expectsKey = false;
      entry = null;
    } else if (char === ",") {
      entry = null;
      expectsKey = open.at(-1)?.isObject ?? false;
    } else if (char !== ":" && !DELIMITERS.has(char) && entry) {
      // Un número, `true`, `false` o `null`.
      while (at < text.length && !DELIMITERS.has(text.charAt(at))) at += 1;
      entry.end = at;
      entry = null;
      continue;
    }
    at += 1;
  }
  return root;
}
