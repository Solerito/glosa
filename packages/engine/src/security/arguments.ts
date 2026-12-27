// Una clave como argumento de una llamada cualquiera (R6 de la 3.8): con su nombre justo delante,
// `headers.set("x-api-key", "…")`, o en una función cuyo nombre lo lleva, `setPassword("…")`. Todo
// se mira con tope alrededor de cada hallazgo, y ninguna búsqueda hacia atrás llega más lejos.
import { type Finding, newGroup } from "./finding";
import {
  ENV_NAME,
  isAlphabet,
  isCompound,
  isDisplayed,
  isFragment,
  isNamedKey,
  isOption,
  isSecret,
  isTechnical,
  looksLikeKey,
} from "./judge";
import { isQuote, literalAt, quoteAt, stringAt } from "./literals";
import { endsAsKey, namesPassword } from "./names";
import { type Key, type Source, sourceOf, ValueReader } from "./values";

/** Un texto que puede ser el nombre de una clave. */
const NAMED = /(["'`])([#.]?[A-Za-z_][\w.:[\]-]{0,60})\1/g;
/** El selector de un campo, como `'input[name="password"]'`. */
const SELECTOR =
  /(["'`])[\w.#:-]{0,40}\[(?:name|id|type|data-testid|data-test|aria-label)[ \t]{0,2}=[ \t]{0,2}(["']?)([\w.-]{1,60})\2[ \t]{0,2}\][^"'`\n]{0,40}\1/g;
const CALL = /(?<![\w$])([A-Za-z_$][\w$]{0,80})[ \t]{0,4}\(/g;
/** Antes de partir el nombre en palabras, que lo barato descarte casi todos. */
const HINT = /pass|pwd|secret|token|api_?key/i;
const KEY_WORD =
  /^(?:password|passwords|passwd|pwd|passphrase|secret|secrets|token|tokens|apikey|apikeys)$/;
/** Las que leen algo por un nombre: `get_secret("prod-db-v2")` no lleva la clave escrita. */
const READS = /^(?:get|fetch|find|read|load|lookup|resolve|describe)/i;
const KEYWORD =
  /^(?:return|if|elif|while|for|in|and|or|not|of|await|yield|else|is|typeof|case|switch|with|assert)$/;
/** Las que traducen un texto, cuyo segundo argumento es el texto por defecto. */
const TRANSLATES =
  /(?:^|\.)(?:t|tc|te|\$t|_|__|tr|trans|i18n|translate|gettext|ngettext|formatMessage|validate)$/;
/** Y las que apuntan un error de un campo. */
const REPORTS = /error/i;
/** `reset-password` o `sendToken` nombran una acción o una ruta, no un campo con su valor. */
const ACTION =
  /^[#.]?(?:reset|forgot|change|send|recover|request|check|validate|verify|show|toggle)(?:[-_.]|(?=[A-Z]))/;
/** Las reglas de una validación, como `required|string`. */
const RULES = /^[a-z_]+(?::[\w,{}]*)?(?:\|[a-z_]+(?::[\w,]*)?){1,8}$/;
/** La clave de una caché, como `refresh:user:1`. */
const CACHE_KEY = /^[a-z_]+(?::[a-z0-9_{}]+){1,6}$/;
/** El tipo de una columna, como en `add_column("users", "password", "varchar")`. */
const COLUMN_TYPE =
  /^(?:n?varchar|n?char|text|string|blob|uuid|bytea|varbinary|binary)(?:\([\w]{1,6}\))?$/i;

/** Por dónde puede empezar una cadena: su comilla o la letra que la precede. */
const STRING_START = /^["'`rRbBuUfF@$]$/;

const MAX_BEHIND = 200;
/** Cuántos blancos y comentarios se saltan entre un argumento y otro. */
const MAX_GAP = 200;
const MAX_NAME = 80;
const MAX_ARGUMENTS = 300;
/** Más adentro de estos corchetes no se busca un argumento. */
const MAX_DEPTH = 3;
/** Un argumento más largo no es una clave escrita a mano. */
const MAX_STRING = 1_000;
/** Cuántos argumentos de una llamada se leen enteros. */
const MAX_READ = 8;
/** Una función, un objeto o una lista: lo que llevan dentro no es el argumento. */
const NOT_A_VALUE =
  /^(?:(?:async|function|lambda)(?![\w$])|[{[]|\([^()\n]{0,80}\)[ \t]{0,4}=>|[\w$]{1,60}[ \t]{0,4}=>)/;
/** `name="x"` de Python y `name: "x"` de C#, delante del argumento. */
const LABEL = /[A-Za-z_]\w{0,60}[ \t]{0,4}(?:=(?![=>])|:(?!:))/y;

/** El nombre de la función cuyo paréntesis está en `open`, con sus puntos. */
function nameAt(text: string, open: number): string {
  let end = open;
  while (end > 0 && open - end < MAX_NAME && /[ \t]/.test(text.charAt(end - 1))) end -= 1;
  // `new KeyValuePair<string, string>(…)`.
  if (text.charAt(end - 1) === ">") {
    const from = Math.max(0, end - MAX_NAME);
    const generic = text.slice(from, end - 1).lastIndexOf("<");
    if (generic >= 0) end = from + generic;
  }
  let start = end;
  while (start > 0 && end - start < MAX_NAME && /[\w$.]/.test(text.charAt(start - 1))) start -= 1;
  return text.slice(start, end);
}

/** La llamada de cuyos argumentos forma parte lo que hay en `at`; `null` si es una lista u objeto. */
function calleeOf(text: string, at: number): string | null {
  const limit = Math.max(0, at - MAX_BEHIND);
  let depth = 0;
  for (let back = at - 1; back >= limit; back -= 1) {
    const char = text.charAt(back);
    if (isQuote(char)) {
      do back -= 1;
      while (back >= limit && text.charAt(back) !== char);
      if (back < limit) return null;
    } else if (char === ")" || char === "]" || char === "}") depth += 1;
    else if (char === "(" || char === "[" || char === "{") {
      if (depth === 0) return char === "(" ? nameAt(text, back) : null;
      depth -= 1;
    } else if (char === ";") return null;
  }
  return null;
}

/** Dónde sigue el texto tras los blancos y los comentarios que hay desde `at`. */
function skipGap(text: string, at: number): number {
  const stop = Math.min(text.length, at + MAX_GAP);
  let next = at;
  while (next < stop) {
    const char = text.charAt(next);
    const pair = char + text.charAt(next + 1);
    if (char === " " || char === "\n" || char === "\t" || char === "\r") next += 1;
    else if (char === "#" || pair === "//") {
      while (next < stop && text.charAt(next) !== "\n") next += 1;
    } else if (pair === "/*") {
      next += 2;
      while (next < stop && !(text.charAt(next - 1) === "*" && text.charAt(next) === "/"))
        next += 1;
      next += 1;
    } else break;
  }
  return next;
}

/** `ab12-cd34-ef56`: dos o más trozos con letras y cifras, que no es como se escribe un nombre. */
const hasMixedParts = (value: string): boolean =>
  value.split(/[-_./:]/).filter((part) => /[A-Za-z]/.test(part) && /\d/.test(part)).length > 1;

/** `{ "password", "…" }`, una entrada de un diccionario de C#. */
function isEntry(text: string, from: number, after: number): boolean {
  let back = from;
  while (back > 0 && from - back < MAX_NAME && /\s/.test(text.charAt(back - 1))) back -= 1;
  return text.charAt(back - 1) === "{" && text.charAt(after) === "}";
}

/** Si `value` puede ser la clave que se pasa tras `name`. */
function isValue(name: string, value: string): boolean {
  if (isOption(value) || isTechnical(value) || COLUMN_TYPE.test(value)) return false;
  // `check("DB_PASSWORD", "SMTP_PASSWORD")`: dos nombres de variable, no una clave.
  if (ENV_NAME.test(name) && ENV_NAME.test(value)) return false;
  return !isDisplayed(value) && !RULES.test(value) && isNamedKey(name, value);
}

/** Si lo que va de `from` a `after` es el argumento de una llamada que lo guarda o lo manda. */
function isPassed(text: string, name: string, value: string, from: number, after: number): boolean {
  // Con pinta de clave, ni el nombre de una acción ni el de la función la dejan a la vista.
  const isShaped = looksLikeKey(value) && (!isCompound(value) || hasMixedParts(value));
  if (!isShaped && (ACTION.test(name) || CACHE_KEY.test(value))) return false;
  if (isEntry(text, from, after)) return isShaped;
  if (text.charAt(after) !== ")" && text.charAt(after) !== ",") return false;
  const callee = calleeOf(text, from);
  if (callee === null || callee === "" || KEYWORD.test(callee)) return false;
  return isShaped || !(TRANSLATES.test(callee) || REPORTS.test(callee));
}

/** Un trozo que acaba o empieza en un blanco, como `"Token "`: lo que va delante de una clave. */
const PREFIXING = /^\s|\s$/;

/**
 * Los trozos escritos de un argumento que pueden ser la clave: una suma es una sola; cada respaldo o
 * rama, otra.
 */
function written(key: Key): Key {
  const pieces = key.filter(({ mode, text }) => mode !== "call" || looksLikeKey(text));
  // `"user-" + id`: junto a una variable, un trozo así es el nombre de algo.
  const fixed = pieces.filter(({ mixed, text }) => !(mixed && isFragment(text)));
  return fixed.length > 1 ? fixed.filter(({ text }) => !PREFIXING.test(text)) : fixed;
}

const valueOf = (pieces: Key): string => pieces.map(({ text }) => text).join("");

function push(found: Finding[], key: Key): void {
  const group = key.length > 1 ? newGroup() : null;
  for (const { start, end } of key) found.push({ start, end, group });
}

/** Las claves del argumento que empieza en `start` y dónde acaba; `null` si no es un valor. */
function argumentAt(source: Source, start: number): { keys: Key[]; after: number } {
  const { text } = source;
  const reader = new ValueReader(source, start, null);
  const keys = reader.argument();
  const after = skipGap(text, reader.at);
  // `x && "activo"` no es un respaldo, y lo de una función no se pasa.
  const isValueOf =
    !NOT_A_VALUE.test(text.slice(start, start + 100)) &&
    !text.slice(start, reader.at).includes("&&");
  return { keys: isValueOf ? keys : [], after };
}

/** El texto que sigue a `name`, escrito de `from` a `to`, si es el argumento que le corresponde. */
function argumentOf(
  source: Source,
  found: Finding[],
  name: string,
  from: number,
  to: number,
): void {
  const { text } = source;
  const comma = skipGap(text, to);
  if (text.charAt(comma) !== ",") return;
  const start = skipGap(text, comma + 1);
  const literal = stringAt(text, start, MAX_STRING);
  if (literal) {
    const after = skipGap(text, literal.next);
    if (text.charAt(after) === ")" || text.charAt(after) === "," || isEntry(text, from, after)) {
      const value = literal.fixed;
      if (isValue(name, value) && isPassed(text, name, value, from, after)) {
        found.push({ start: literal.start, end: literal.end, group: null });
      }
      return;
    }
  }
  // Una suma, un respaldo, una rama o algo que se le hace al texto.
  const { keys, after } = argumentAt(source, start);
  for (const key of keys) {
    const pieces = written(key);
    const value = valueOf(pieces);
    if (pieces.length === 0 || !isValue(name, value)) continue;
    if (isPassed(text, name, value, from, after)) push(found, pieces);
  }
}

/** El nombre de la clave justo delante. */
function namedArguments(source: Source, found: Finding[]): void {
  const { text } = source;
  for (const match of text.matchAll(NAMED)) {
    const [whole, , written = ""] = match;
    const name = written.replace(/[\]:]{1,4}$/, "");
    if (endsAsKey(name)) argumentOf(source, found, name, match.index, match.index + whole.length);
  }
  for (const match of text.matchAll(SELECTOR)) {
    const [whole, , , name = ""] = match;
    if (endsAsKey(name)) argumentOf(source, found, name, match.index, match.index + whole.length);
  }
}

/** Un nombre de función con una palabra de clave: `setPassword` o `with_api_key`, no `tokenize`. */
function carriesKey(name: string): boolean {
  if (!HINT.test(name)) return false;
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[_$ ]+/);
  return words.some(
    (word, index) =>
      KEY_WORD.test(word) || (word === "api" && /^keys?$/.test(words[index + 1] ?? "")),
  );
}

/** Los textos que son, ellos solos, un argumento de la llamada cuyos argumentos empiezan en `from`. */
function* literalArguments(text: string, from: number) {
  const stop = Math.min(text.length, from + MAX_ARGUMENTS);
  let depth = 0;
  let previous = "(";
  let at = from;
  while (at < stop && depth <= MAX_DEPTH) {
    const char = text.charAt(at);
    if (char === " " || char === "\n" || char === "\t" || char === "\r") {
      at += 1;
      continue;
    }
    const mayOpen = STRING_START.test(char) && !/[\w$]/.test(text.charAt(at - 1));
    const quote = mayOpen ? quoteAt(text, at, true) : -1;
    if (quote >= 0) {
      const literal = literalAt(text, quote, true, Math.min(text.length, quote + MAX_STRING));
      if (!literal) return;
      if (depth === 0 && "(,=:".includes(previous)) yield literal;
      at = literal.next;
      previous = '"';
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") {
      if (depth === 0) return;
      depth -= 1;
    } else if (char === ";") return;
    previous = char;
    at += 1;
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}(?:$|[T_])/;
/** El nombre de un almacén o de un esquema lleva su versión, como `auth-storage-v2`. */
const VERSIONED = /[-_.:/]v\d{1,3}$/i;

/** La función lleva el nombre de la clave: solo lo que tiene pinta de una. */
function isShapedKey(name: string, value: string, isReader: boolean): boolean {
  if (!looksLikeKey(value) || !isSecret(value, namesPassword(name))) return false;
  // El nombre de una variable de entorno, de un algoritmo o de una cabecera no es la clave.
  if (ENV_NAME.test(value) || isTechnical(value) || isAlphabet(value)) return false;
  // Ni una fecha, ni lo que se lee por su nombre, ni un nombre con su versión.
  return !DATE.test(value) && !(isCompound(value) && (isReader || VERSIONED.test(value)));
}

/** Los argumentos que no son un texto solo, leídos enteros. */
function* readArguments(source: Source, from: number) {
  const { text } = source;
  let at = from;
  for (let count = 0; count < MAX_READ; count += 1) {
    let start = skipGap(text, at);
    LABEL.lastIndex = start;
    if (LABEL.test(text)) start = skipGap(text, LABEL.lastIndex);
    const { keys, after } = argumentAt(source, start);
    yield* keys;
    if (text.charAt(after) !== ",") return;
    at = after + 1;
  }
}

function namedFunctions(source: Source, found: Finding[]): void {
  const { text } = source;
  for (const match of text.matchAll(CALL)) {
    const [whole, name = ""] = match;
    if (!carriesKey(name)) continue;
    const isReader = READS.test(name);
    const from = match.index + whole.length;
    for (const { start, end, fixed } of literalArguments(text, from)) {
      if (isShapedKey(name, fixed, isReader)) found.push({ start, end, group: null });
    }
    for (const key of readArguments(source, from)) {
      const pieces = written(key);
      if (pieces.length > 0 && isShapedKey(name, valueOf(pieces), isReader)) push(found, pieces);
    }
  }
}

/** Un texto escrito que acaba en un nombre de clave, o un selector de un campo. */
const HAS_NAME =
  /(?:pass(?:word|wd|phrase)|pwd|secret|token|key)(?:s|s?[_-]?\d{1,4})?(?:[\]:]{0,4}["'`]|["']?[ \t]{0,2}\])/i;
/** Una función con una palabra de clave en el nombre. */
const HAS_CALL = /(?:pass|pwd|secret|token|api_?key)[\w$]{0,60}[ \t]{0,4}\(/i;

export function argumentKeys(text: string, found: Finding[]): void {
  // Cada recorrido, con su presupuesto: lo que lee uno no se lo quita al otro.
  if (HAS_NAME.test(text)) namedArguments(sourceOf(text, true), found);
  if (HAS_CALL.test(text)) namedFunctions(sourceOf(text, true), found);
}
