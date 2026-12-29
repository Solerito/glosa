// Los `$NOMBRE` y `${NOMBRE}` de un valor de Compose (R16 de la 3.10). Sin llaves, un `$` puede ser
// parte de una clave escrita, y enseñar lo que le sigue es enseñar media clave: ante la duda, no se
// lee. Todo en pasadas lineales.
import type { KeyJudge } from "./reader";

const NAME = /[A-Za-z_]\w*/y;
/** Lo que puede seguir al nombre dentro de las llaves. */
const AFTER_NAME = /\}|:?[-?+]/y;

export interface Variable {
  name: string;
  start: number;
  end: number;
  isBraced: boolean;
}

/** Todos los que hay escritos en un trozo, incluidos los anidados. `$$` es un `$` escrito. */
export function variables(raw: string): Variable[] {
  const found = [];
  for (let at = raw.indexOf("$"), next = 0; at >= 0; at = raw.indexOf("$", next)) {
    next = at + (raw.charAt(at + 1) === "$" ? 2 : 1);
    const isBraced = raw.charAt(at + 1) === "{";
    NAME.lastIndex = at + (isBraced ? 2 : 1);
    const name = NAME.exec(raw)?.[0];
    if (name === undefined) continue;
    let end = at + (isBraced ? 2 : 1) + name.length;
    if (isBraced) {
      AFTER_NAME.lastIndex = end;
      if (!AFTER_NAME.test(raw)) continue;
      // El trozo llega hasta la llave si va pegada: lo que sigue a `:-` es un valor.
      if (raw.charAt(end) === "}") end += 1;
    }
    found.push({ name, start: at, end, isBraced });
  }
  return found;
}

/** El nombre bajo el que está un valor: su clave o, en una lista, la opción de delante. */
export const isKeyContext = (holdsKey: KeyJudge, name: string, before: string): boolean =>
  holdsKey(name) || (isOption(before) && holdsKey(before));

const isOption = (word: string) => word.startsWith("-") && !word.includes("=");
/** `--password`, `token:` o `--password=`: lo que sigue es su valor. */
const announcesKey = (holdsKey: KeyJudge, word: string) =>
  (isOption(word) || /[:=]$/.test(word)) && holdsKey(word);

/** El valor entero de una variable. */
const WHOLE = /^\$([A-Z_][A-Z0-9_]*)$/;
/** Una dirección cuya contraseña entera es una variable. */
const URL_PASSWORD = /^[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/@:]*:\$([A-Z_][A-Z0-9_]*)@/i;

/** Lo que se lee del valor de una clave. */
function ofKey(value: string): string | null {
  return (WHOLE.exec(value) ?? URL_PASSWORD.exec(value))?.[1] ?? null;
}

/** `$NOMBRE` como valor entero de lo que se da por defecto, como en `${A:-$B}`. */
const DEFAULT = /\$\$|\$\{[A-Za-z_]\w{0,200}:?[-?+](\$[A-Z_][A-Z0-9_]{0,200})\}/g;
const OPENING = /\$\$|\$\{|\}/g;
/** Ocupa el sitio de un `${…}` entero. */
const MARK = "\u0001";

/** El texto con cada `${…}` cerrado hecho una marca. */
function masked(value: string): string {
  const kept = [];
  let from = 0;
  let open = -1;
  let depth = 0;
  for (const { 0: token, index } of value.matchAll(OPENING)) {
    if (token === "${") {
      if (depth === 0) open = index;
      depth += 1;
    } else if (token === "}" && depth > 0) {
      depth -= 1;
      if (depth > 0) continue;
      kept.push(value.slice(from, open), MARK);
      from = index + 1;
    }
  }
  kept.push(value.slice(from));
  return kept.join("");
}

/** Lo que puede ir pegado, con `.` o `-`, a una variable sin llaves. */
const PIECE = /^(?:|\$[A-Z_][A-Z0-9_]*|[a-z]+\d{0,2}|\d{1,4})$/;
/** `NOMBRE=valor` de una entrada de `environment` o de `args`. */
const ASSIGNED = /^([^=\s]{1,200})=(.*)$/s;
const LISTS = new Set(["environment", "args", "labels"]);

/** Dónde empieza el valor de un `clave=` escrito dentro; el final si no lo hay. */
function keyedFrom(holdsKey: KeyJudge, field: string): number {
  let from = 0;
  for (const part of field.split("=").slice(0, -1)) {
    from += part.length + 1;
    if (holdsKey(part.split(/[?/@:]/).at(-1) ?? "")) return from;
  }
  return field.length;
}

/** Lo que en una orden puede ir delante de un valor: `--opción=` o `NOMBRE=`. */
const PREFIX = /^-{0,2}[A-Za-z_][\w.-]{0,80}=/;
/** Tras estas opciones va una clave: `mysql -p`, `redis-cli -a`, `curl -u`. */
const PASSES_KEY = new Set(["-p", "-a", "-u"]);

/** De un argumento de una orden: solo si la variable no va pegada a otro texto. */
function ofArgument(word: string): string | null {
  let end = word.length;
  while (end > 0 && ";&|)".includes(word.charAt(end - 1))) end -= 1;
  const text = word.slice(0, end);
  return ofKey(text.slice(PREFIX.exec(text)?.[0].length ?? 0));
}

/** Un trozo entre comillas, que puede quedar sin cerrar, o una palabra. */
const TOKEN = /"[^"]*"?|'[^']*'?|[^\s"']+/g;

/**
 * ¿Es parte de un argumento más largo, como `ab"$X"` o `"$X"ab`? El shell junta lo que va pegado.
 * Delante de unas comillas solo vale `-p` o `clave=`, y detrás, lo que cierra la orden.
 */
function isPiece(text: string, start: number, token: string, last: string): boolean {
  const after = text.charAt(start + token.length);
  if (after !== "" && !/[\s;&|)]/.test(after)) return true;
  // Un espacio escapado junta lo de antes con lo de después.
  if (/\\[ \t]$/.test(text.slice(Math.max(start - 2, 0), start))) return true;
  if (start === 0 || /\s/.test(text.charAt(start - 1))) return false;
  return !isQuotedToken(token) || !(PASSES_KEY.has(last) || last.endsWith("="));
}

const isQuotedToken = (token: string) => token.startsWith('"') || token.startsWith("'");

/** Lo de dentro de unas comillas. */
function unquoted(token: string): string {
  const quote = token.charAt(0);
  return token.slice(1, token.length > 1 && token.endsWith(quote) ? -1 : token.length);
}

interface Line {
  holdsKey: KeyJudge;
  /** Se ejecuta: `command`, `entrypoint` o `test`. */
  isCommand: boolean;
  found: Set<string>;
}

/**
 * Las palabras de un texto, en orden. Lo que sigue a lo que anuncia una clave, entre comillas o no,
 * es la clave: solo se lee si es una variable entera. Dentro de unas comillas puede haber otra
 * orden, con las otras comillas: dos niveles como mucho.
 */
function readLine(line: Line, text: string): void {
  const { holdsKey, isCommand, found } = line;
  let last = "";
  for (const { 0: token, index } of text.matchAll(TOKEN)) {
    const isQuoted = isQuotedToken(token);
    const isKey = announcesKey(holdsKey, last) || (isCommand && PASSES_KEY.has(last));
    const isCut = isCommand && isPiece(text, index, token, last);
    const word = isQuoted ? unquoted(token) : token;
    last = word;
    if (isCut) continue;
    if (isQuoted && !isKey) readLine(line, word);
    else if (!word.includes("$")) continue;
    else if (isKey || isCommand) {
      const name = isKey ? ofKey(word) : ofArgument(word);
      if (name !== null) found.add(name);
    } else ofWord(holdsKey, word, found);
  }
}

/** Los de una palabra, que no lleva blancos ni comillas. */
function ofWord(holdsKey: KeyJudge, word: string, into: Set<string>): void {
  const scheme = word.indexOf("://");
  const at = word.lastIndexOf("@");
  // Entre `;`, `&` y `,`: las partes de una cadena de conexión o de una consulta.
  for (const { 0: field, index } of word.matchAll(/[^;&,]+/g)) {
    const cut = keyedFrom(holdsKey, field);
    const keyed = ofKey(field.slice(cut));
    if (keyed !== null) into.add(keyed);
    for (const segment of field.slice(0, cut).matchAll(/[^/:=@?]+/g)) {
      const pieces = segment[0].split(/[.-]/);
      if (
        !segment[0].includes("$") ||
        !pieces.every((piece) => piece === MARK || PIECE.test(piece))
      )
        continue;
      let from = index + segment.index;
      for (const piece of pieces) {
        const name = WHOLE.exec(piece)?.[1];
        const end = from + piece.length;
        // En el usuario y la contraseña de una dirección, solo la parte entera.
        const isUser = scheme >= 0 && from > scheme && at > from;
        const isWhole =
          (word.charAt(from - 1) === ":" || from === scheme + 3) && /[:@]/.test(word.charAt(end));
        if (name !== undefined && (!isUser || isWhole)) into.add(name);
        from = end + 1;
      }
    }
  }
}

/** Las claves de Compose cuyo valor se ejecuta. */
export const COMMANDS: ReadonlySet<string> = new Set(["command", "entrypoint", "test"]);

/** Bajo qué está un valor. */
export interface Place {
  /** La clave más cercana. */
  key: string;
  /** La entrada de delante, en una lista. */
  before: string;
  /** Lo repite un alias bajo un nombre de clave. */
  isKeyed: boolean;
  /** Lo repite un alias en una orden. */
  isRun: boolean;
}

/**
 * De los `$NOMBRE` sin llaves de un valor, los que se leen: en mayúsculas, sueltos o entre texto que
 * se entiende. Bajo un nombre de clave, solo el valor entero o la contraseña entera de una
 * dirección; en una orden, solo si no van pegados a otro texto.
 */
export function readableBare(holdsKey: KeyJudge, value: string, place: Place): Set<string> {
  const { key, before, isKeyed, isRun } = place;
  const found = new Set<string>();
  const isCommand = isRun || COMMANDS.has(key);
  const assigned = LISTS.has(key) ? ASSIGNED.exec(value.trim()) : null;
  if (
    isKeyed ||
    isKeyContext(holdsKey, key, before) ||
    (isCommand && PASSES_KEY.has(before)) ||
    (assigned && holdsKey(assigned[1] ?? ""))
  ) {
    const name = ofKey((assigned ? (assigned[2] ?? "") : value).trim());
    if (name !== null) found.add(name);
    return found;
  }
  for (const [, whole] of value.matchAll(DEFAULT)) if (whole) found.add(whole.slice(1));
  readLine({ holdsKey, isCommand, found }, masked(value));
  return found;
}
