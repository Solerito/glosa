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

/**
 * De los `$NOMBRE` sin llaves de un valor, los que se leen: en mayúsculas, sueltos o entre texto que
 * se entiende. Bajo un nombre de clave, solo el valor entero o la contraseña entera de una
 * dirección. `key`: la clave bajo la que está; `before`, la entrada de la lista de delante.
 */
export function readableBare(
  holdsKey: KeyJudge,
  value: string,
  key: string,
  before: string,
  isKeyed: boolean,
): Set<string> {
  const found = new Set<string>();
  const assigned = LISTS.has(key) ? ASSIGNED.exec(value.trim()) : null;
  if (isKeyed || isKeyContext(holdsKey, key, before) || (assigned && holdsKey(assigned[1] ?? ""))) {
    const name = ofKey((assigned ? (assigned[2] ?? "") : value).trim());
    if (name !== null) found.add(name);
    return found;
  }
  for (const [, whole] of value.matchAll(DEFAULT)) if (whole) found.add(whole.slice(1));
  const text = masked(value);
  let last = "";
  /** Hasta dónde llega la cadena entre comillas que es el valor de una clave. */
  let quoted = -1;
  for (const { 0: word, index } of text.matchAll(/[^\s"']+/g)) {
    const isHidden = index < quoted;
    if (word.includes("$")) {
      if (!isHidden && !announcesKey(holdsKey, last)) ofWord(holdsKey, word, found);
      else if (WHOLE.test(word)) found.add(word.slice(1));
    }
    // `--password="a b"`: todo lo de entre las comillas es la clave.
    const quote = text.charAt(index + word.length);
    if (!isHidden && (quote === '"' || quote === "'") && announcesKey(holdsKey, word)) {
      const close = text.indexOf(quote, index + word.length + 1);
      quoted = close < 0 ? text.length : close;
    }
    last = word;
  }
  return found;
}
