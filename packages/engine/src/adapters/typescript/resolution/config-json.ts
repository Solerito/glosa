// Lee la configuración del proyecto analizado: `package.json` y `tsconfig.json`. Es un dato hostil:
// puede no ser JSON, medir 1 MB o llevar `__proto__`.

export type JsonObject = Readonly<Record<string, unknown>>;

const isSpace = (char: string) => char === " " || char === "\n" || char === "\r" || char === "\t";

/** Sin comentarios ni comas finales, que `tsconfig.json` admite. Las cadenas no se tocan. */
function toStrictJson(text: string): string {
  const parts: string[] = [];
  let from = 0;
  /** Dónde está la última coma, si detrás solo ha habido espacios y comentarios. */
  let comma = -1;
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  from = at;
  while (at < text.length) {
    const char = text.charAt(at);
    if (char === "/" && (text.charAt(at + 1) === "/" || text.charAt(at + 1) === "*")) {
      parts.push(text.slice(from, at));
      const isLine = text.charAt(at + 1) === "/";
      const end = isLine ? text.indexOf("\n", at) : text.indexOf("*/", at + 2);
      at = end < 0 ? text.length : end + (isLine ? 0 : 2);
      from = at;
      continue;
    }
    if (char === '"') {
      at += 1;
      while (at < text.length && text.charAt(at) !== '"') at += text.charAt(at) === "\\" ? 2 : 1;
      comma = -1;
    } else if (char === ",") {
      parts.push(text.slice(from, at), ",");
      comma = parts.length - 1;
      from = at + 1;
    } else if (char === "}" || char === "]") {
      if (comma >= 0) parts[comma] = "";
      comma = -1;
    } else if (!isSpace(char)) comma = -1;
    at += 1;
  }
  parts.push(text.slice(from));
  return parts.join("");
}

export const asObject = (value: unknown): JsonObject | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : null;

/** Solo lo escrito: `constructor` no es un campo aunque el objeto lo herede. */
export const field = (object: JsonObject | null, name: string): unknown =>
  object && Object.hasOwn(object, name) ? object[name] : undefined;

export const textField = (object: JsonObject | null, name: string): string | null => {
  const value = field(object, name);
  return typeof value === "string" ? value : null;
};

/** `null` si no es un objeto JSON. */
export function parseConfig(text: string | null): JsonObject | null {
  if (text === null) return null;
  try {
    return asObject(JSON.parse(toStrictJson(text)));
  } catch {
    return null;
  }
}
