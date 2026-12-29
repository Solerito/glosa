// Lo único que la 3.10 deja de tapar (R6 y R8). Cada excepción pide el valor entero y exacto, y
// verlo en su sitio: nada de prefijos.
import type { Finding } from "./finding";

const PERMISSION = /^(?:read|write|none|get|list)$/;
const ITEM = `(["']?)(?:read|write|none|get|list)`;
/** Tras `id-token:` o `secrets:`, solo o en una lista en la que todos lo son. */
const GRANTED = new RegExp(
  String.raw`(?<![\w$-])(?:id-token|secrets)["'\`]?[ \t]{0,4}:[ \t]{0,4}(\[[ \t\r\n]{0,8}(?:${ITEM}\2[ \t]{0,4},[ \t\r\n]{0,8}){0,8})?["']?$`,
);
const ENDS = /^["']?[ \t]{0,4}(?:$|[\r\n,}\]`]|#|\/\/)/;
const LIST_ENDS =
  /^["']?[ \t]{0,4}(?:,[ \t\r\n]{0,8}(["']?)(?:read|write|none|get|list)\1[ \t]{0,4}){0,8},?[ \t\r\n]{0,8}\]/;

/** `- **password**: \`string\``: el tipo, en la documentación (fallo 198 de la 3.9). */
const TYPE =
  /^(?:string|str|number|boolean|bool|int|bytes|any|unknown|never|object|symbol|bigint|SecretStr|SecretString)$/;
const TYPED =
  /(?:pass(?:word|wd|phrase)|pwd|secret|token|key)s?["'*_\])]{0,6}(?:[ \t]{0,3}\([^()\n]{0,40}\))?[*_]{0,3}[ \t]{0,4}:[*_]{0,3}[ \t]{1,8}`$/i;

/** `currentToken = ['word', value]`, de un analizador de texto (fallo 221). */
const KIND = /^(?:space|word|newline|comment|brackets|at-word)$/;
const KIND_BEFORE = /Token[ \t]{0,4}=[ \t]{0,4}\[[ \t]{0,4}'$/;
/** Detrás va lo leído, no otro texto: con uno, la lista entera se tapa como antes. */
const KIND_AFTER = /^'[ \t]{0,4},[ \t]{0,4}(?=[A-Za-z_$])(?![rRbBuUfF]{1,2}["'])/;

const BEHIND = 160;
const AHEAD = 160;

/** `isLoose`: un texto suelto o un comentario, donde los acentos graves son de Markdown. */
export function isAllowed(text: string, { start, end }: Finding, isLoose: boolean): boolean {
  const value = text.slice(start, end);
  if (value.length > 40) return false;
  if (PERMISSION.test(value)) {
    const before = GRANTED.exec(text.slice(Math.max(0, start - BEHIND), start));
    if (!before) return false;
    const ends = before[1] === undefined ? ENDS : LIST_ENDS;
    return ends.test(text.slice(end, end + AHEAD));
  }
  if (isLoose && TYPE.test(value)) {
    const isTicked = text.charAt(end) === "`" && !/^`[ \t]{0,4}\+/.test(text.slice(end, end + 8));
    return isTicked && TYPED.test(text.slice(Math.max(0, start - BEHIND), start));
  }
  return (
    KIND.test(value) &&
    KIND_BEFORE.test(text.slice(Math.max(0, start - 40), start)) &&
    KIND_AFTER.test(text.slice(end, end + 16))
  );
}
