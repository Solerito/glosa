// Las claves privadas en PEM: se conservan las líneas de marca y el número de líneas. Sirve igual
// para una clave escrita en una cadena con `\n`.
import { type Finding, type Group, newGroup } from "./finding";

const BEGIN = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
/** Saltos de línea, escritos o de verdad. */
const BREAKS = /(\r\n|\n|\r|\\r\\n|\\n|\\r)/;
const BASE64 = /^[A-Za-z0-9+/=]+$/;
const HEADER = /^(?:Proc-Type|DEK-Info|Version|Comment|Charset|Hash|MessageID):/;
/** Con menos, lo que sigue a una marca sin cerrar no parece una clave. */
const MIN_FIRST_LINE = 16;

/**
 * La línea se escribe con una llamada, como `sb.AppendLine("` o, encadenada, `.AppendLine("`; es una
 * cadena de C# con su marca, como `$"`, o es de una lista de YAML.
 */
const LEAD =
  /^[ \t]*(?:(?:\??\.)?(?:[A-Za-z_$][\w$]{0,60}\.){0,4}[A-Za-z_$][\w$]{0,60}\([ \t]*[@$]{0,2}(?=["'`])|[@$]{1,2}(?=["'])|-[ \t]+)/;
const BEFORE = new Set(" \t\"'`*#>+,");
const AFTER = new Set(" \t\"'`+,;\\)]");

/** Lo que queda de una línea sin las comillas y los signos que la envuelven en el código. */
function coreOf(line: string): { from: number; to: number } {
  let from = LEAD.exec(line)?.[0].length ?? (line.startsWith("// ") ? 3 : 0);
  while (from < line.length && BEFORE.has(line.charAt(from))) from += 1;
  let to = line.length;
  while (to > from && AFTER.has(line.charAt(to - 1))) {
    // Un `+` pegado es de la clave; suelto, una concatenación.
    if (line.charAt(to - 1) === "+" && !AFTER.has(line.charAt(to - 2))) break;
    to -= 1;
  }
  return { from, to };
}

/** En JSON, `/` puede ir escrita `\/`. */
const isBase64 = (core: string) => BASE64.test(core.replaceAll("\\/", "/"));

const isKeyLine = (core: string) => isBase64(core) || HEADER.test(core);

/**
 * En un archivo entero, una palabra suelta o el cierre de un comentario no son una línea de clave:
 * taparlos rompería el código.
 */
const isKeyLineInCode = (core: string) =>
  HEADER.test(core) ||
  (isBase64(core) &&
    (core.length >= MIN_FIRST_LINE || (core.length >= 4 && /[0-9+/=]/.test(core))));

function redactBody(
  body: string,
  offset: number,
  closed: boolean,
  group: Group,
  isCode: boolean,
): Finding[] {
  const isKey = isCode ? isKeyLineInCode : isKeyLine;
  const found: Finding[] = [];
  let at = offset;
  let looksLikeKey = closed;
  for (const [index, line] of body.split(BREAKS).entries()) {
    // Los impares son los saltos.
    if (index % 2 === 0) {
      const { from, to } = coreOf(line);
      const core = line.slice(from, to);
      if (core !== "") {
        if (!looksLikeKey) {
          const isLong = core.length >= MIN_FIRST_LINE && isBase64(core);
          if (!isLong && !HEADER.test(core)) return found;
          looksLikeKey = true;
        }
        // Sin línea final, todo lo que sigue es clave. En un archivo entero, lo que sigue es el
        // resto del programa: se para en la primera línea que no lo parece.
        if (isCode && !closed && !isKey(core)) return found;
        if ((!closed && !isCode) || isKey(core)) {
          found.push({ start: at + from, end: at + to, group });
        }
      }
    }
    at += line.length;
  }
  return found;
}

export function privateKeys(text: string, found: Finding[], isCode = false): void {
  const starts = [...text.matchAll(BEGIN)];
  // La siguiente línea final: se busca hacia delante, sin repetir.
  let end = -2;
  for (const [index, match] of starts.entries()) {
    const from = match.index + match[0].length;
    if (end !== -1 && end < from) end = text.indexOf("-----END", from);
    const next = starts[index + 1]?.index ?? text.length;
    const closed = end >= 0 && end <= next;
    const body = text.slice(from, closed ? end : next);
    for (const finding of redactBody(body, from, closed, newGroup(), isCode)) found.push(finding);
  }
}
