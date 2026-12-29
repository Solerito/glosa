// Lo que se compara con un nombre de clave, a los dos lados (R5 de la 3.8): `password == "…"`,
// `"…" === password`, `!=`, `is` y `.Equals("…")`. Se busca cada signo y se mira solo lo que tiene
// pegado a cada lado, con tope.
import { type Finding, type Group, newGroup } from "./finding";
import { isFragment, isNamedKey, isOption, looksLikeKey } from "./judge";
import { type Literal, stringAt, stringBefore } from "./literals";
import { endsAsKey } from "./names";
import { type Key, type Source, sourceOf, ValueReader } from "./values";

const OPERATOR = /===|!==|==|!=|(?<![\w$.])is(?:[ \t]{1,4}not)?(?![\w$])/g;
const EQUALS = /\.[Ee]quals[ \t]{0,4}\(/g;
/** El tipo sobre el que se llama la versión estática de `Equals`, que compara sus dos argumentos. */
const STATIC_OWNER = /(?<![\w$.])(?:[Ss]tring|[Oo]bject)$/;
/**
 * Los métodos con argumentos que devuelven la misma clave, como `password.encode("utf-8")`. Sin
 * argumentos, la devuelve cualquiera salvo los de `DESCRIBES`.
 */
const TRANSFORM =
  /^(?:encode|decode|toString|ToString|normalize|Normalize|replace|Replace|strip|lstrip|rstrip|Trim|TrimStart|TrimEnd|ToLower|ToUpper|toLocaleLowerCase|toLocaleUpperCase|slice|substring|substr|Substring|padStart|padEnd|PadLeft|PadRight|concat|Concat|ElementAt|ElementAtOrDefault|FirstOrDefault|SingleOrDefault|GetValueOrDefault)$/;
/** Los argumentos de un método de `TRANSFORM` que son números, como en `.slice(0, 20)`. */
const NUMBERS = /\([ \t]{0,4}-?\d{1,6}(?:[ \t]{0,4},[ \t]{0,4}-?\d{1,6})?[ \t]{0,4}\)/y;
/** Los que dicen algo de la clave en vez de devolverla. */
const DESCRIBES =
  /^(?:(?:[Gg]et_?)?(?:[Tt]ype|[Kk]ind|[Ss]trength|[Ss]core|[Ss]tatus|[Ll]ength|[Cc]ount|[Ss]ize|[Nn]ame|[Mm]ode|[Ff]ormat|[Ss]tate)|(?:is|has|Is|Has)[A-Z_]\w{0,60}|(?:[Vv]alidate|[Cc]heck)\w{0,60})$/;
/** `headers.First().Value`: el valor de lo que se ha leído. */
const VALUE_MEMBER = /^[Vv]alue$/;
/** Lo que puede ir delante de un paréntesis que no es el de una llamada. */
const NOT_A_CALL = /^(?:|if|elif|while|return|and|or|not|assert|else)$/;
/** Las que leen algo por el nombre que se les pasa. */
const READER = /^(?:get|getenv|getItem|GetValue|GetEnvironmentVariable|header|Header)$/;
/** Lo que devuelve una validación, no una clave: `"TooShort"`, o el tipo `Opaque` de Kubernetes. */
const CODE_VALUE = /^(?:opaque|too[_-]?[a-z]{1,12})$/i;
/** Delante de un `is` de código. En prosa, «the password is …» no compara nada. */
const CODE_BEFORE =
  /(?:^|[\n(=!:,[{&|]|(?<![\w$])(?:if|elif|while|return|and|or|not|assert|else))[ \t]{0,8}$/;
const TYPEOF = /(?<![\w$])typeof[ \t(]{1,4}$/;

const MAX_WORD = 80;
const MAX_CHAIN = 200;
const MAX_STEPS = 8;
/** Un texto comparado más largo no es una clave. */
const MAX_STRING = 400;

const HEAD = /(?:await[ \t]{1,4})?[$@]?([A-Za-z_][\w$]{0,60})/y;
const STEP =
  /\??\.([A-Za-z_$][\w$]{0,60})(?:<[\w.?]{1,40}>)?|\[[ \t]{0,4}["']([\w.:-]{1,60})["'][ \t]{0,4}\]|\([ \t]{0,4}(?:["']([\w.:-]{1,60})["'][ \t]{0,4}(?:,[ \t]{0,4}["'][^"'\n]{0,40}["'][ \t]{0,4})?)?\)/y;

interface Named {
  name: string;
  /** Dónde empieza la expresión. */
  from: number;
}

const isBlank = (char: string) => char === " " || char === "\t" || char === "\r";
/** Blancos seguidos que se saltan, con a lo sumo un salto de línea. */
const MAX_BLANK = 80;
/** Trozos de una clave comparada. */
const MAX_PIECES = 8;

function skipBack(text: string, at: number): number {
  let back = at;
  let lines = 0;
  while (back > 0 && at - back < MAX_BLANK) {
    const char = text.charAt(back - 1);
    if (char === "\n" && lines === 0) lines += 1;
    else if (!isBlank(char)) break;
    back -= 1;
  }
  return back;
}

function skipForward(text: string, at: number): number {
  let next = at;
  let lines = 0;
  while (next - at < MAX_BLANK) {
    const char = text.charAt(next);
    if (char === "\n" && lines === 0) lines += 1;
    else if (!isBlank(char)) break;
    next += 1;
  }
  return next;
}

/** El paréntesis que abre el que se cierra justo antes de `end`, o `-1`. */
function openingOf(text: string, end: number): number {
  const limit = Math.max(0, end - MAX_CHAIN);
  let depth = 0;
  for (let back = end - 2; back >= limit; back -= 1) {
    const char = text.charAt(back);
    if (char === '"' || char === "'" || char === "`") {
      do back -= 1;
      while (back >= limit && text.charAt(back) !== char);
    } else if (char === ")") depth += 1;
    else if (char === "(") {
      if (depth === 0) return back;
      depth -= 1;
    } else if (char === ";" || char === "\n") return -1;
  }
  return -1;
}

/** `request.form.get("password", "")`: el nombre es lo que se le pide. En `len(password)`, no. */
function readName(text: string, end: number): Named | null {
  const open = openingOf(text, end);
  if (open < 0) return null;
  let last = open;
  // `GetValue<string>(…)`.
  if (text.charAt(last - 1) === ">") {
    const from = Math.max(0, last - MAX_WORD);
    const generic = text.slice(from, last - 1).lastIndexOf("<");
    if (generic >= 0) last = from + generic;
  }
  const start = wordStart(text, last);
  if (!READER.test(text.slice(start, last))) return null;
  const key = stringAt(text, skipForward(text, open + 1), MAX_WORD);
  return key ? named(text, key.fixed, start) : null;
}

/** Dónde empieza el identificador que acaba en `end`. */
function wordStart(text: string, end: number): number {
  let at = end;
  while (at > 0 && end - at < MAX_WORD && /[\w$]/.test(text.charAt(at - 1))) at -= 1;
  return at;
}

/** Dónde empieza `a.b?.c`, sabiendo dónde empieza `c`. */
function chainStart(text: string, at: number): number {
  let from = at;
  while (from > 0 && at - from < MAX_CHAIN && /[\w$.?]/.test(text.charAt(from - 1))) from -= 1;
  return from;
}

const named = (text: string, name: string, at: number): Named | null =>
  endsAsKey(name) ? { name, from: chainStart(text, at) } : null;

/** El nombre de clave con el que acaba la expresión que termina en `end`. */
function nameBefore(text: string, end: number, steps = 0): Named | null {
  if (steps > MAX_STEPS) return null;
  /** El de lo que hay antes del punto de `.método()` o `.value`. */
  const receiver = (start: number) =>
    text.charAt(start - 1) === "." ? nameBefore(text, start - 1, steps + 1) : null;
  let at = end;
  if (text.charAt(at - 1) === "?" || text.charAt(at - 1) === "!") at -= 1;
  const last = text.charAt(at - 1);
  if (last === "]") {
    // `data["password"]`.
    const key = stringBefore(text, at - 1, MAX_WORD);
    if (!key || text.charAt(key.start - 2) !== "[") return null;
    return named(text, text.slice(key.start, key.end), key.start - 2);
  }
  if (last === ")") {
    if (text.charAt(at - 2) !== "(") {
      // `headers.get("X-Api-Key")` y `password.encode("utf-8")`.
      const read = readName(text, at);
      if (read) return read;
      const open = openingOf(text, at);
      if (open < 0) return null;
      const start = wordStart(text, open);
      return TRANSFORM.test(text.slice(start, open)) ? receiver(start) : null;
    }
    // `getPassword()` y `password.trim()`.
    const start = wordStart(text, at - 2);
    const name = text.slice(start, at - 2);
    return named(text, name, start) ?? (DESCRIBES.test(name) ? null : receiver(start));
  }
  const start = wordStart(text, at);
  const word = text.slice(start, at);
  return named(text, word, start) ?? (VALUE_MEMBER.test(word) ? receiver(start) : null);
}

/** El nombre de clave de la expresión que empieza en `at`. */
function nameAfter(text: string, at: number): string | null {
  HEAD.lastIndex = at;
  let name = HEAD.exec(text)?.[1];
  if (name === undefined) return null;
  let next = HEAD.lastIndex;
  let previous = name;
  for (let count = 0; count < MAX_STEPS; count += 1) {
    NUMBERS.lastIndex = next;
    if (TRANSFORM.test(name) && NUMBERS.test(text)) {
      next = NUMBERS.lastIndex;
      name = previous;
      continue;
    }
    STEP.lastIndex = next;
    const step = STEP.exec(text);
    if (!step) break;
    const [whole, member, index, argument] = step;
    next = STEP.lastIndex;
    if (member !== undefined) {
      // `.value` de una clave sigue siendo la clave.
      if (VALUE_MEMBER.test(member) && endsAsKey(name)) continue;
      previous = name;
      name = member;
    } else if (index !== undefined) name = index;
    else if (argument !== undefined) {
      if (READER.test(name)) name = argument;
      else if (TRANSFORM.test(name)) name = previous;
      else return null;
    } else if (whole.startsWith("(") && !endsAsKey(name) && !DESCRIBES.test(name)) {
      name = previous;
    }
  }
  // Una llamada con otros argumentos devuelve otra cosa.
  if (text.charAt(next) === "(") return null;
  return endsAsKey(name) ? name : null;
}

interface Piece {
  start: number;
  end: number;
  /** Sin lo que se rellena al ejecutar. */
  fixed: string;
}

/** Tapa los trozos de `pieces` si, juntos y junto a `name`, son una clave. */
function take(found: Finding[], name: string, pieces: readonly Piece[]): void {
  const value = pieces.map(({ fixed }) => fixed).join("");
  if (isOption(value) || CODE_VALUE.test(value) || !isNamedKey(name, value)) return;
  const group: Group | null = pieces.length > 1 ? newGroup() : null;
  for (const { start, end, fixed } of pieces) if (fixed) found.push({ start, end, group });
}

/** La cadena y las que se le suman: `"hunt" + "er2!"` es una sola clave. */
function chainOf(text: string, first: Literal): Literal[] {
  const pieces = [first];
  let at = first.next;
  while (pieces.length < MAX_PIECES) {
    let next = skipForward(text, at);
    if (text.charAt(next) === "+") next = skipForward(text, next + 1);
    const literal = next > at ? stringAt(text, next, MAX_STRING) : null;
    if (!literal) break;
    pieces.push(literal);
    at = literal.next;
  }
  return pieces;
}

/** La cadena que se cierra justo antes de `end`; de una plantilla, lo fijo. */
function pieceBefore(text: string, end: number): Piece | null {
  const literal = stringBefore(text, end, MAX_STRING);
  if (!literal) return null;
  const written = text.slice(literal.start, literal.end);
  const isTemplate = text.charAt(literal.end) === "`";
  const fixed = isTemplate ? written.replace(/\$\{[^{}]{0,80}\}/g, "") : written;
  return { ...literal, fixed };
}

/** Lo que se compara con `name` sin ser un texto solo: un respaldo, una rama o una lectura. */
function takeRead(found: Finding[], name: string, keys: Key[]): void {
  for (const key of keys) {
    const pieces = key
      .filter(({ mode, text }) => mode !== "call" || looksLikeKey(text))
      .filter(({ mixed, text }) => !(mixed && isFragment(text)))
      .map(({ start, end, text }) => ({ start, end, fixed: text }));
    if (pieces.length > 0) take(found, name, pieces);
  }
}

/**
 * Lo que empieza en `from`, comparado con el nombre de clave que acaba en `end`. `isWhole`: es un
 * argumento entero, con lo que se le sume o lo siga.
 */
function withName(
  source: Source,
  found: Finding[],
  end: number,
  from: number,
  { isIs = false, isWhole = false } = {},
): void {
  const { text } = source;
  const literal = stringAt(text, from, MAX_STRING);
  const left = nameBefore(text, end);
  if (!left || TYPEOF.test(text.slice(Math.max(0, left.from - 12), left.from))) return;
  if (isIs && !CODE_BEFORE.test(text.slice(Math.max(0, left.from - 16), left.from))) return;
  // El texto de delante no depende de cuánto quede por leer: lo de abajo solo añade.
  if (literal) take(found, left.name, chainOf(text, literal));
  if (literal && !isWhole) return;
  const reader = new ValueReader(source, from, null);
  takeRead(found, left.name, isWhole ? reader.argument() : reader.single());
}

/** Dónde empieza `(a ?? "x")` o `get("A", "x")`, que acaba justo antes de `end`; `-1` si no. */
function readStart(text: string, end: number): number {
  if (text.charAt(end - 1) !== ")") return -1;
  const open = openingOf(text, end);
  if (open < 0) return -1;
  const start = wordStart(text, skipBack(text, open));
  const word = text.slice(start, skipBack(text, open));
  if (NOT_A_CALL.test(word)) return open;
  return READER.test(word) ? chainStart(text, start) : -1;
}

function operators(source: Source, found: Finding[]): void {
  const { text } = source;
  for (const match of text.matchAll(OPERATOR)) {
    const [operator] = match;
    const isIs = operator.startsWith("is");
    const left = skipBack(text, match.index);
    const right = skipForward(text, match.index + operator.length);
    withName(source, found, left, right, { isIs });
    // Al revés: el texto delante y el nombre detrás.
    const literal = pieceBefore(text, left);
    const from = literal ? literal.start - 1 : readStart(text, left);
    if (from < 0) continue;
    const name = nameAfter(text, right);
    if (name === null || (isIs && !CODE_BEFORE.test(text.slice(Math.max(0, from - 16), from)))) {
      continue;
    }
    if (literal) take(found, name, [literal]);
    else takeRead(found, name, new ValueReader(source, from, null).single());
  }
}

function equalsCalls(source: Source, found: Finding[]): void {
  const { text } = source;
  for (const match of text.matchAll(EQUALS)) {
    const inside = skipForward(text, match.index + match[0].length);
    // `"…".Equals(password)`.
    const receiver = pieceBefore(text, match.index);
    if (receiver) {
      const name = nameAfter(text, inside);
      if (name !== null) take(found, name, [receiver]);
      continue;
    }
    if (!STATIC_OWNER.test(text.slice(Math.max(0, match.index - 8), match.index))) {
      // `password.Equals("…")`.
      withName(source, found, match.index, inside, { isWhole: true });
      continue;
    }
    // `string.Equals(password, "…")` y al revés.
    const first = stringAt(text, inside, MAX_STRING);
    const after = first ? skipForward(text, first.next) : inside;
    const comma = first ? 0 : text.slice(inside, inside + 100).indexOf(",");
    const at = first ? after : inside + comma;
    if (comma < 0 || text.charAt(at) !== ",") continue;
    const second = skipForward(text, at + 1);
    const name = nameAfter(text, second);
    if (first) {
      if (name !== null) take(found, name, [first]);
    } else {
      withName(source, found, skipBack(text, at), second, { isWhole: true });
      if (name !== null) takeRead(found, name, new ValueReader(source, inside, null).argument());
    }
  }
}

/** Sin un nombre de clave y un signo con el que compararlo, no hay nada que mirar. */
const HAS_KEY = /pass|pwd|secret|token|api[_-]?key/i;
const HAS_OPERATOR = /[=!]=|(?<![\w$])is[ \t\n]|\.[Ee]quals/;

export function comparedKeys(text: string, found: Finding[]): void {
  if (!HAS_OPERATOR.test(text) || !HAS_KEY.test(text)) return;
  const source = sourceOf(text, true);
  operators(source, found);
  equalsCalls(source, found);
}
