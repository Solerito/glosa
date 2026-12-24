// El texto fijo asignado a un nombre de contraseña, secreto, token o clave de API, en código, JSON,
// YAML y `.env` (R21 y R22 de la 1.5). Una sola pasada hacia delante, y lo que mira desde cada
// nombre está acotado o no se repite.
import { type Finding, isPlaceholder } from "./finding";

const NAME =
  /pass(?:word|wd|phrase)|pwd|secret[_-]?access[_-]?key|secret[_-]?key|secret|token|api[_-]?key/gi;
/** Lo que seguiría si el nombre no acabara ahí. */
const GOES_ON = /^(?:[A-Za-z0-9_$]|-[A-Za-z0-9])/;
/** Entre el nombre y su valor: la comilla y el corchete de la clave, y el signo. */
const OPERATOR = /["'`]?\]?(?:[?!](?!=))?[ \t]{0,20}(?::=|=>|=(?![=>])|:(?![:=]))[ \t]{0,40}/y;
/** `token: string = "x"`. */
const ANNOTATION =
  /(?:string|String|str)(?:[ \t]{0,4}\|[ \t]{0,4}(?:null|undefined)){0,2}[ \t]{0,4}=(?!=)[ \t]{0,40}/y;
/** Un formateador deja el texto en la línea de abajo. */
const NEXT_LINE = /\r?\n[ \t]{0,40}(?=["'`])/y;
/** `process.env.X`, `env["X"]` u `os.getenv("X")`: cada paso empieza por un signo distinto. */
const TERM = String.raw`[A-Za-z_$][\w$]{0,60}(?:(?:\?\.|\.)[A-Za-z_$][\w$]{0,60}|\[[ \t]{0,4}["'][\w.-]{1,60}["'][ \t]{0,4}\]|\((?:[ \t]{0,4}["'][\w.-]{0,60}["'][ \t]{0,4})?\)){0,8}`;
/** Lo que va delante de un valor de respaldo: `x || "…"` y `x ?? "…"`. */
const FALLBACK = new RegExp(String.raw`(?:${TERM}[ \t]{0,10}(?:\|\||\?\?)[ \t]{0,10}){1,3}`, "y");
/** Lo que puede ir delante del nombre en una línea de configuración. */
const LINE_PREFIX = /^\uFEFF?[ \t]*(?:-[ \t]+|export[ \t]+|ENV[ \t]+|ARG[ \t]+)?$/;
/** Como en un `.env`: sin sangría. Con el nombre en mayúsculas, el valor puede llevar signos. */
const ENV_PREFIX = /^\uFEFF?(?:[ \t]*-[ \t]+|export[ \t]+|ENV[ \t]+|ARG[ \t]+)?$/;
const ENV_NAME = /^[A-Z0-9_]+$/;
/** Cuánto se mira hacia atrás. */
const BEHIND = 100;
/** Un valor sin comillas más largo no es una línea de configuración. */
const MAX_PLAIN = 300;

/** Palabras que son un tipo o una variable, no un valor. */
const NOT_A_VALUE =
  /^(?:string|number|boolean|str|bool|int|bytes|any|unknown|never|object|value|data|input|result|bigint|symbol|void|Buffer|ArrayBuffer|CryptoKey|KeyObject|SecretStr|SecretString|(?:Big)?(?:Ui|I)nt(?:8|16|32|64)(?:Clamped)?Array)$/i;
const PATH = /^(?:\.{0,2}\/|~\/|[A-Za-z]:\\)|:\/\//;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const GIT_HASH = /^[0-9a-f]{40}$/i;
/** La clave de un texto traducido, como `auth.errors.password`. */
const DOTTED = /^[a-z]+(?:\.[A-Za-z]+)+$/;
/** La versión de un paquete, como la de `jsonwebtoken` en un `package.json`. */
const VERSION =
  /^(?:[~^]|[<>]=?)?v?\d{1,6}(?:\.(?:\d{1,6}|[xX*])){1,3}(?:[-+][\w.+-]{0,40})?$|^[~^]\d{1,6}$|^(?:workspace|catalog|npm|link|file):/;
const SECRET_WORD = /password|passwd|secret|token|apikey/;
/** `settings.api_key`: un campo de algo. */
const MEMBER = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/;
const HOLDER =
  /^(?:settings|config|conf|env|self|this|os|process|options|opts|args|params|secrets|credentials)\./;
/** `user_input`: en el código, una variable. */
const SNAKE = /^[A-Za-z]+(?:_[A-Za-z]+)+$/;
const CALL = /^[A-Za-z_$][\w$.]*\(.*\);?$/;
/** `max_token: 4096` es cuántos, no cuál. */
const COUNTED = /(?:max|min|num|count|limit|total)[_-]?(?:(?:new|output|input|completion)[_-]?)?$/i;

/** `auth_token` o `x-api-key` dicen cómo se llama algo, no lo que vale. */
const isLabel = (value: string) =>
  !/\d/.test(value) &&
  /^[A-Za-z_-]+$/.test(value) &&
  SECRET_WORD.test(value.toLowerCase().replace(/[_-]/g, ""));

function isSecret(value: string): boolean {
  if (value.length < 4 || /\s/.test(value) || !/[A-Za-z0-9]/.test(value)) return false;
  // Una expresión regular que valida contraseñas.
  if (value.startsWith("^") || isPlaceholder(value)) return false;
  const patterns = [PATH, UUID, GIT_HASH, DOTTED, VERSION];
  return !patterns.some((pattern) => pattern.test(value)) && !isLabel(value);
}

/** Las posiciones de un carácter, pidiéndolas siempre hacia delante. */
function forward(text: string, char: string): (from: number) => number {
  let at = -2;
  return (from) => {
    if (at !== -1 && at < from) at = text.indexOf(char, from);
    return at;
  };
}

/** La comilla que cierra, sin las escapadas. `-1` si no está en la línea. */
function closing(text: string, next: (from: number) => number, from: number, end: number): number {
  for (let at = next(from); at >= 0 && at < end; at = next(at + 1)) {
    let slashes = 0;
    while (text.charAt(at - 1 - slashes) === "\\") slashes += 1;
    if (slashes % 2 === 0) return at;
  }
  return -1;
}

/** Como `closing`, pero mirando solo lo que mide un valor: se puede pedir hacia atrás. */
function closingNear(text: string, quote: string, from: number): number {
  const end = Math.min(text.length, from + MAX_PLAIN);
  for (let at = from; at < end; at += 1) {
    const char = text.charAt(at);
    if (char === "\n") return -1;
    if (char === "\\") at += 1;
    else if (char === quote) return at;
  }
  return -1;
}

/** Dónde empieza el identificador que acaba en `end`, sin pasar de lo que se mira atrás. */
function startOf(text: string, start: number, part: RegExp): number {
  const limit = Math.max(0, start - BEHIND);
  let at = start;
  while (at > limit && part.test(text.charAt(at - 1))) at -= 1;
  return at;
}

/** El identificador entero y lo que hay delante en su línea; `null` si es muy larga. */
function before(text: string, start: number, end: number) {
  const at = startOf(text, start, /[A-Za-z0-9_.$[\]"'-]/);
  const limit = Math.max(0, start - BEHIND);
  let line = at;
  while (line > limit && text.charAt(line - 1) !== "\n") line -= 1;
  const known = line === 0 || text.charAt(line - 1) === "\n";
  return { prefix: known ? text.slice(line, at) : null, word: text.slice(at, end) };
}

const isReference = (value: string) =>
  MEMBER.test(value) &&
  (HOLDER.test(value) || SECRET_WORD.test(value.toLowerCase().replace(/_/g, "")));

/** El valor sin comillas del resto de una línea de `.env` o YAML. */
function plainValue(line: string, operator: string, envLine: boolean): string | null {
  const comment = line.search(/[ \t]#/);
  const value = (comment < 0 ? line : line.slice(0, comment)).trimEnd();
  const signs = envLine ? /[\s"'`]/ : /[\s(){}[\]<>,;"'`|]/;
  if (signs.test(value) || NOT_A_VALUE.test(value) || isReference(value)) return null;
  if (envLine && CALL.test(value)) return null;
  const spaced = operator !== "=" && operator.includes("=");
  if (spaced && SNAKE.test(value)) return null;
  // En `token: accessToken` es una variable; en `TOKEN=abc`, el valor.
  const isName = /^[\w$]+(?:\.[\w$]+)*$/.test(value);
  if (operator === "=" || /\d/.test(value) || !isName) return value;
  const looksDeclared =
    value.includes(".") || /[a-z][A-Z]/.test(value) || SECRET_WORD.test(value.toLowerCase());
  return looksDeclared ? null : value;
}

export function assignments(text: string, found: Finding[]): void {
  const quotes = new Map(['"', "'", "`"].map((quote) => [quote, forward(text, quote)]));
  const newline = forward(text, "\n");
  const names = new RegExp(NAME);
  for (let match = names.exec(text); match; match = names.exec(text)) {
    const [name] = match;
    const { index } = match;
    const end = names.lastIndex;
    if (GOES_ON.test(text.slice(end, end + 2))) continue;
    OPERATOR.lastIndex = end;
    if (!OPERATOR.test(text)) continue;
    let at = OPERATOR.lastIndex;
    const operator = text.slice(end, at);
    if (operator.includes(":")) {
      ANNOTATION.lastIndex = at;
      if (ANNOTATION.test(text)) at = ANNOTATION.lastIndex;
    }
    NEXT_LINE.lastIndex = at;
    const isBelow = NEXT_LINE.test(text);
    if (isBelow) at = NEXT_LINE.lastIndex;

    /** Tapa de `from` a `to` si es un secreto. */
    const redact = (from: number, to: number) => {
      const value = text.slice(from, to);
      const isCount =
        name.toLowerCase() === "token" &&
        /^\d{1,7}$/.test(value) &&
        COUNTED.test(text.slice(Math.max(0, index - 30), index));
      if (!isCount && isSecret(value)) found.push({ start: from, end: to, group: null });
    };

    const quote = text.charAt(at);
    const next = quotes.get(quote);
    // La comilla con la que empieza la cadena en la que está el nombre, como en `"TOKEN=abc"`.
    const outer = operator === "=" ? text.charAt(startOf(text, index, /[\w.-]/) - 1) : "";
    if (next) {
      // En `"token=" + x` la comilla la cierra.
      if (outer === quote) continue;
      const lineEnd = newline(at) < 0 ? text.length : newline(at);
      const close = closing(text, next, at + 1, lineEnd);
      if (close < 0) continue;
      let after = close + 1;
      while (text.charAt(after) === " ") after += 1;
      // `type Token = "a" | "b"` es un tipo, y en la línea de abajo, `"a":` es una clave.
      if (text.charAt(after) === "|" || (isBelow && text.charAt(after) === ":")) continue;
      const { prefix } = before(text, index, end);
      if (!/(?:^|\s)type[ \t]+$/.test(prefix ?? "")) redact(at + 1, close);
      continue;
    }
    if (quotes.has(outer)) {
      const close = closingNear(text, outer, at);
      if (close >= 0) redact(at, close);
      continue;
    }
    FALLBACK.lastIndex = at;
    if (FALLBACK.test(text)) {
      const start = FALLBACK.lastIndex;
      const mark = text.charAt(start);
      const close = quotes.has(mark) ? closingNear(text, mark, start + 1) : -1;
      if (close >= 0) {
        redact(start + 1, close);
        continue;
      }
    }
    const { prefix, word } = before(text, index, end);
    if (prefix === null || !LINE_PREFIX.test(prefix)) continue;
    const lineEnd = newline(at) < 0 ? text.length : newline(at);
    if (lineEnd - at > MAX_PLAIN) continue;
    const envLine = operator === "=" && ENV_PREFIX.test(prefix) && ENV_NAME.test(word);
    const value = plainValue(text.slice(at, lineEnd), operator, envLine);
    if (value !== null) redact(at, at + value.length);
  }
}
