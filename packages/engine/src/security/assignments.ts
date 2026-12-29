// El texto fijo asignado a un nombre de contraseña, secreto, token o clave de API, en código, JSON,
// YAML y `.env` (R21 y R22 de la 1.5, y R1 de la 3.6). Aquí se buscan los nombres y los valores sin
// comillas; lo demás que puede valer un nombre lo lee `values.ts`.
import { isCodeCall, isCodeShaped, isSignedReference } from "./code-shape";
import type { Finding } from "./finding";
import { isDisplayed, isNamedKey, isSecret, looksLikeKey, type Mode, SECRET_WORD } from "./judge";
import {
  closesList,
  closesOuter,
  closingOf,
  isBareName,
  isLineComment,
  isQuote,
  isTriple,
  isVerbatim,
  quoteAt,
  skipBlank,
  tripleContent,
} from "./literals";
import { endsAsKey, KEY_NAME, namesPassword, numberedNames } from "./names";
import { settingLines } from "./settings";
import { findKeys, type Source, ValueReader } from "./values";
import { zonesOf } from "./zones";

/** Lo que seguiría si el nombre no acabara ahí. */
const GOES_ON = /(?:[A-Za-z0-9_$]|-[A-Za-z0-9])/y;
/** Si el nombre sigue en `at`. */
function goesOn(text: string, at: number): boolean {
  GOES_ON.lastIndex = at;
  return GOES_ON.test(text);
}
/** Entre el nombre y su valor: la comilla y el corchete de la clave, y el signo. */
const OPERATOR =
  /\\?["'`]?\]?(?:[?!](?!=))?[ \t]{0,20}(?::=|\+=|\?\?=|\|\|=|&&=|=>|=(?![=>])|:(?![:=]))[ \t]{0,40}/y;
/** `{ get; set; }`: lo que separa una propiedad de C# de su valor inicial. */
const PROPERTY =
  /[ \t\r\n]{0,40}\{(?:[ \t\r\n]{0,40}(?:(?:private|protected|internal)[ \t]{1,8})?(?:get|set|init)[ \t]{0,4};){1,3}[ \t\r\n]{0,40}\}/y;
/** `HOST=…` o `name: …`: lo que hay bajo un nombre sin valor es otra asignación. */
const OTHER_NAME = /^[A-Za-z_][\w.-]{0,60}[ \t]{0,20}(?::=|=(?![=>])|:(?![:=]))/;
/** Cuántas líneas de comentario se saltan entre un nombre y su valor. */
const MAX_COMMENTS = 20;
/** `token: string = "x"`. */
const ANNOTATION =
  /(?:string|String|str)(?:[ \t]{0,4}\|[ \t]{0,4}(?:null|undefined)){0,2}[ \t]{0,4}=(?!=)[ \t]{0,40}/y;
/** El tipo de una variable, como `Optional[str]`, `str | None`, `"Secret"` o `Array<string>`. */
const GENERICS = String.raw`(?:<[^<>\n]{0,60}(?:<[^<>\n]{0,40}>[^<>\n]{0,20})?>)?`;
const BRACKETS = String.raw`(?:\[(?:[^[\]\n]|\[[^[\]\n]{0,80}\]){0,120}\])?`;
const ATOM = String.raw`[A-Za-z_][\w.]{0,60}${GENERICS}${BRACKETS}`;
const TYPED = new RegExp(
  String.raw`(?:${ATOM}|["'][\w.[\], |]{1,80}["'])(?:[ \t]{0,4}\|[ \t]{0,4}${ATOM}){0,4}[ \t]{0,4}=(?!=)[ \t]{0,40}`,
  "y",
);
/**
 * Con qué puede empezar un valor detrás de un tipo. Una palabra sola no basta, y en la línea de
 * abajo, solo una cadena o un paréntesis: `[database]` es otra sección.
 */
const VALUE_START =
  /(?:\r?\n[ \t]{0,40}(?=(?:[rRbBuUfF]{1,2}|[@$]{1,4})?["'`(]))?(?:(?:[rRbBuUfF]{1,2}|[@$]{1,4})?["'`]|[[({]|(?:lambda|new)(?![\w$])|[A-Za-z_$][\w$]{0,60}(?:[.([]|[ \t]{0,10}(?:\|\||\?\?|\?[ \t]|(?:or|if)(?![\w$]))))/y;
/** `usuario, clave = …`: delante del nombre solo hay otros nombres. */
const TARGETS =
  /^[ \t]{0,80}(?:(?:\*|\.\.\.)?[A-Za-z_][\w.]{0,60}[ \t]{0,4},[ \t]{0,4}){1,8}(?:\*|\.\.\.)?$/;
/** Lo que separa un valor del siguiente en una asignación múltiple. */
const NEXT_VALUE = /[ \t]{0,20},[ \t]{0,40}/y;
const MAX_TARGETS = 8;
/** Lo que puede seguir a un nombre que no es el último de una asignación múltiple, o a `(…, x`. */
const LISTED_NEXT = /[ \t]{0,20}[,)\]]/y;
/** Antes de un nombre de la lista puede ir su tipo, como en `(string user, string password)`. */
const TYPE_OF = String.raw`(?:[A-Za-z_][\w<>?]{0,40}[ \t]{1,4})?`;
/** Y lo que recoge el resto: `*rest` en Python, `...rest` en JavaScript. */
const REST = String.raw`(?:\*|\.\.\.)?`;
const LISTED_BEFORE = new RegExp(
  String.raw`^[ \t]{0,80}(?:(?:const|let|var|final|val)[ \t]{1,4})?([([])?[ \t]{0,4}(?:${TYPE_OF}${REST}[A-Za-z_][\w.]{0,60}[ \t]{0,4},[ \t]{0,4}){0,8}${TYPE_OF}${REST}[\w.]{0,60}$`,
);
const LISTED_AFTER = new RegExp(
  String.raw`(?:[ \t]{0,20},[ \t]{0,20}${TYPE_OF}${REST}[A-Za-z_][\w.]{0,60}){0,8}(?:[ \t]{0,20}([)\]]))?([ \t]{0,20})=(?![=>])`,
  "y",
);
/** `passwords["admin"]`, `secrets[users[0]]` o `passwords!["a"]`: el índice de lo que guarda. */
const INDEX = /!?(?:\[(?:[^[\]\n]|\[[^[\]\n]{0,40}\]){0,80}\]){1,3}/y;
/** El ancla y la etiqueta de YAML que van delante de un valor, como `&p` y `!!str`. */
const YAML_TAG =
  /(?:(?:&[\w.-]{1,60}|![\w!.:/-]{0,60})[ \t]{1,8}){1,3}(?=[^\s?:|&=<>+\-*/.,)\]}])/y;
/** Las que dicen que lo que sigue es el nombre de otra cosa. */
const NAMING_TAG = /!(?:Ref|GetAtt|ImportValue)[ \t]/;
/** Los signos que, solos, no dicen que un valor sin comillas sea código. */
export const SIGNS = /[(){}[\]<>,;|]/;
/** Con lo que acaba una línea de código que sigue en otras. */
const GOES_BELOW = /[{(,;]$/;
/** Lo que puede ir delante del valor: una línea nueva y la marca de una lista de YAML. */
const LEAD = /(?:[ \t]{0,40}\r?\n[ \t]{0,40}(?:-[ \t]{1,4})?)?/y;

/** Dónde empieza el valor que sigue a un signo, saltando comentarios y a lo sumo una línea. */
function valueStart(source: Source, at: number): number {
  const { text, commentEnd, lineEnd } = source;
  const stop = text.length;
  let start = at;
  let lines = 0;
  for (let count = 0; count < MAX_COMMENTS; count += 1) {
    start = skipBlank(text, start, { lines: false, stop, commentEnd, lineEnd });
    // En `PASSWORD=#x1` la almohadilla es de la clave: un comentario lleva un blanco delante y detrás.
    if (isLineComment(text, start) && /^(?:\/\/|#[ \t])/.test(text.slice(start, start + 2))) {
      const end = lineEnd(start);
      start = end < 0 ? stop : end;
    }
    if (lines > 0) return start;
    LEAD.lastIndex = start;
    const lead = LEAD.exec(text)?.[0] ?? "";
    if (lead === "") return start;
    start += lead.length;
    lines += 1;
    // Lo que sigue pueden ser más líneas de comentario, que no cuentan.
    for (let more = 0; more < MAX_COMMENTS && isLineComment(text, start); more += 1) {
      const end = lineEnd(start);
      if (end < 0) return stop;
      start = skipBlank(text, end + 1, { lines: false, stop, commentEnd, lineEnd });
    }
  }
  return start;
}

/**
 * Lo que lee una variable de entorno o una clave de configuración con un respaldo detrás. Con
 * `extended`, además, lo de C#: las claves con `:` y lo que lee la configuración.
 */
function formsOf(extended: boolean) {
  const key = extended ? String.raw`[\w.:-]` : String.raw`[\w.-]`;
  const generic = String.raw`(?:<[\w.?]{1,40}>)?`;
  const calls = extended ? `|GetEnvironmentVariable|GetValue${generic}` : "";
  const indexed = extended ? `|[Cc]onfig(?:uration)?` : "";
  const gap = String.raw`[ \t\r\n]{0,40}`;
  const letters = extended ? "(?:[rRbBuUfF]{1,2}|[@$]{1,4})?" : "(?:[rRbBuUfF]{1,2})?";
  return {
    /** Detrás de un nombre secreto escrito como cadena: otro argumento, o un respaldo. */
    readAfter: new RegExp(
      String.raw`["'](?:[ \t]{0,4}(?:,[ \t]{0,4}None[ \t]{0,4})?[\])][ \t]{0,10}(?:or(?!\w)|\|\||\?\?)[ \t]{0,10}|[ \t\r\n]{0,40},${gap}(?:(?:default|fallback)[ \t]{0,4}=[ \t]{0,4})?)(?=${letters}["'\`])`,
      "y",
    ),
    /** Lo que lo lee: `getenv("…`, `.get("…`, `getattr(x, "…` o `environ["…`. */
    readBefore: new RegExp(
      String.raw`(?:(?:getenv|\.get|setdefault|setenv|putenv|\benv|env\.str|\bconfig${calls})\([ \t\r\n]{0,40}|\bgetattr\([\w. \t\r\n]{0,60},[ \t\r\n]{0,40}|(?:\benv|environ${indexed})\[)["']${key}{0,60}$`,
    ),
  };
}

const COMMON = formsOf(false);
const EXTENDED = formsOf(true);

/** Delante del nombre va un tipo, como en `public string? Password`. */
const TYPE_BEFORE = /[\w>\]?][ \t]{1,8}$/;
const NOT_A_TYPE = /(?<![\w$])(?:async|return|await|yield)[ \t]{1,8}$/;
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
export const NOT_A_VALUE =
  /^(?:string|number|boolean|str|bool|int|bytes|any|unknown|never|object|value|data|input|result|bigint|symbol|void|Buffer|ArrayBuffer|CryptoKey|KeyObject|SecretStr|SecretString|(?:Big)?(?:Ui|I)nt(?:8|16|32|64)(?:Clamped)?Array)$/i;
/** `settings.api_key`: un campo de algo. */
const MEMBER = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/;
const HOLDER =
  /^(?:settings|config|conf|env|self|this|os|process|options|opts|args|params|secrets|credentials)\./;
/** `user_input`: en el código, una variable. */
const SNAKE = /^[A-Za-z]+(?:_[A-Za-z]+)+$/;
const CALL = /^[A-Za-z_$][\w$.]*\(.*\);?$/;
/** Un atributo que habla de identificarse. `Author` no es uno de ellos. */
const KEY_ATTRIBUTE =
  /[[,][ \t]{0,4}(?:[A-Za-z_]\w{0,40}\.){0,4}[A-Za-z_]{0,40}?(?:Auth(?!or(?!i[sz]))|ApiKey|Secret|Token)\w{0,40}\(/g;
/** Lo que `KEY_ATTRIBUTE` y `KEY_POSITIONAL` (con `ApiKey`) no pueden dejar de llevar. */
const NAMES_AUTH = /Auth|ApiKey|Secret|Token/;
/** En él, como en `[Auth(Key = "…")]`, `Key` es la clave. */
const KEY_ARGUMENT = /(?<![\w.])Key[ \t]{0,4}=[ \t]{0,4}(?:[@$]{1,4})?(?=")/;
/** `[ApiKey("…")]`: aquí la clave va sin nombre. */
const KEY_POSITIONAL =
  /[[,][ \t]{0,4}(?:[A-Za-z_]\w{0,40}\.){0,4}[A-Za-z_]{0,40}?ApiKey(?:Auth)?(?:Attribute)?\([ \t]{0,4}(?:[@$]{1,4})?(?=")/g;
/** Hasta dónde se busca el `Key` de un atributo, en su línea. */
const MAX_ARGUMENTS = 200;
/** `max_token: 4096` es cuántos, no cuál. */
const COUNTED = /(?:max|min|num|count|limit|total)[_-]?(?:(?:new|output|input|completion)[_-]?)?$/i;

/** La comilla que cierra, mirando solo lo que mide un valor: se puede pedir hacia atrás. */
function closingNear(text: string, quote: string, from: number, extended: boolean): number {
  const verbatim = extended && isVerbatim(text, from - 1);
  return closingOf(text, from, quote, verbatim, Math.min(text.length, from + MAX_PLAIN));
}

/** Dónde empieza el identificador que acaba en `end`, sin pasar de lo que se mira atrás. */
function startOf(text: string, start: number, part: RegExp): number {
  const limit = Math.max(0, start - BEHIND);
  let at = start;
  while (at > limit && part.test(text.charAt(at - 1))) at -= 1;
  return at;
}

/** `type Token = …`. La expresión prueba en cada posición: sin la palabra, no se pregunta. */
const isTypeAlias = (prefix: string | null): boolean =>
  prefix?.includes("type") === true && /(?:^|\s)type[ \t]+$/.test(prefix);

/** El identificador entero y lo que hay delante en su línea; `null` si es muy larga. */
function before(text: string, start: number, end: number) {
  const at = startOf(text, start, /[A-Za-z0-9_.$[\]"'-]/);
  const limit = Math.max(0, start - BEHIND);
  // El último salto entre el tope y el nombre: el trozo se recorta para no buscar más atrás.
  const newline = text.slice(limit, at).lastIndexOf("\n");
  const line = newline < 0 ? limit : limit + newline + 1;
  const known = line === 0 || text.charAt(line - 1) === "\n";
  return { prefix: known ? text.slice(line, at) : null, word: text.slice(at, end) };
}

export const isReference = (value: string) =>
  MEMBER.test(value) &&
  (HOLDER.test(value) || SECRET_WORD.test(value.toLowerCase().replace(/_/g, "")));

/** El valor sin comillas del resto de una línea de `.env` o YAML. */
function plainValue(
  line: string,
  operator: string,
  envLine: boolean,
  isConfig: boolean,
  isSetting = false,
): string | null {
  const comment = line.search(/[ \t]#/);
  const value = (comment < 0 ? line : line.slice(0, comment)).trimEnd();
  const signs = envLine ? /[\s"'`]/ : /[\s(){}[\]<>,;"'`|]/;
  if (signs.test(value) || NOT_A_VALUE.test(value)) return null;
  if (isReference(value) || isSignedReference(value, envLine || isConfig)) return null;
  if (envLine && CALL.test(value)) return null;
  const spaced = operator !== "=" && operator.includes("=");
  if (spaced && SNAKE.test(value)) return null;
  // En `token: accessToken` es una variable; en `TOKEN=abc`, el valor.
  const isName = /^[\w$]+(?:\.[\w$]+)*$/.test(value);
  if (operator === "=" || /\d/.test(value) || !isName) return value;
  if (value.includes(".")) return null;
  // En una línea de configuración, `SuperSecret` bajo una contraseña es la clave (R1 de la 3.8).
  if (isSetting && /^[A-Za-z_]+$/.test(value)) return value;
  const looksDeclared = /[a-z][A-Z]/.test(value) || SECRET_WORD.test(value.toLowerCase());
  return looksDeclared ? null : value;
}

/**
 * En una línea de configuración, un valor con un solo paréntesis, una coma o una barra vertical es
 * una clave, salvo que esté escrito como código (fallo 51 de la 3.9).
 */
function signedValue(line: string): string | null {
  const comment = line.search(/[ \t]#/);
  const value = (comment < 0 ? line : line.slice(0, comment)).trimEnd();
  if (!SIGNS.test(value) || /[\s"'`]/.test(value) || GOES_BELOW.test(value)) return null;
  return isCodeShaped(value) || isReference(value) ? null : value;
}

/** Si `value`, solo en una línea `password: value` de un texto suelto, se taparía (R2 de la 3.10). */
export function settingValue(value: string, isPassword: boolean): boolean {
  const plain =
    plainValue(value, ":", false, true) ??
    (isPassword ? plainValue(value, ":", false, true, true) : null);
  const signed = plain === null ? signedValue(value) : null;
  const taken = plain ?? (signed !== null && (isPassword || looksLikeKey(signed)) ? signed : null);
  return taken !== null && isSecret(taken, isPassword);
}

/** Un valor sin comillas con un único `;` o `,` detrás, que el primer grupo deja fuera. */
const TRAILED = /^([^\s"'`]*[^\s"'`;,{(])[;,]$/;

/** Un número en medio y una palabra detrás: un tipo o una variable, como `oauth2Token`. */
export const NUMBERED_WORD = /^[A-Za-z]{1,40}\d{1,4}(?:[A-Z][a-z]{1,30}){1,6}$/;
/** Con letras y cifras, aunque sea corta como `abc123`: en una línea de configuración es una clave. */
const isShortKey = (value: string): boolean =>
  value.length >= 6 && /[A-Za-z]/.test(value) && /\d/.test(value) && !NUMBERED_WORD.test(value);

/**
 * La clave de `password=x;` o `password: x,` en una línea `.env` o de configuración (fallo 51 de la
 * 3.9). Sin ser `NOMBRE=x`, se pide además forma de clave: `password: userPassword,` es código.
 */
function trailedValue(line: string, operator: string, isAssigned: boolean): string | null {
  const comment = line.search(/[ \t]#/);
  const value = TRAILED.exec((comment < 0 ? line : line.slice(0, comment)).trimEnd())?.[1];
  if (value === undefined || NOT_A_VALUE.test(value)) return null;
  if (isReference(value) || isSignedReference(value, true)) return null;
  if (SIGNS.test(value) && isCodeShaped(value)) return null;
  if (isAssigned) return value;
  // `password = password1;`: otra variable de la misma familia.
  if (operator === "=" && endsAsKey(value)) return null;
  return isShortKey(value) ? value : null;
}

/**
 * Dónde empiezan los valores de `password, user = …` o `(user, password) = …`, cuando el nombre no
 * va justo delante del `=`; `-1` si no es una asignación múltiple (fallo 97 de la 3.9).
 */
function multipleValues(text: string, index: number, end: number): number {
  LISTED_NEXT.lastIndex = end;
  if (!LISTED_NEXT.test(text)) return -1;
  const near = text.slice(Math.max(0, index - BEHIND), index);
  const newline = near.lastIndexOf("\n");
  if (newline < 0 && index > BEHIND) return -1;
  const before = LISTED_BEFORE.exec(near.slice(newline + 1));
  if (!before) return -1;
  LISTED_AFTER.lastIndex = end;
  const after = LISTED_AFTER.exec(text);
  if (!after || !(before[0].includes(",") || after[0].includes(","))) return -1;
  const [, closed, space] = after;
  // Sin corchetes, `a, password=1` de una llamada no lleva el espacio de una asignación.
  if ((before[1] === undefined) !== (closed === undefined)) return -1;
  return closed === undefined && space === "" ? -1 : LISTED_AFTER.lastIndex;
}

/** Dónde empieza el valor detrás de un tipo, o `at` si eso no era un tipo. */
function afterType(text: string, at: number): number {
  ANNOTATION.lastIndex = at;
  if (ANNOTATION.test(text)) return ANNOTATION.lastIndex;
  TYPED.lastIndex = at;
  if (!TYPED.test(text)) return at;
  // Solo si detrás hay un valor: en `password: abc=def` todo es el valor.
  const value = TYPED.lastIndex;
  VALUE_START.lastIndex = value;
  return VALUE_START.test(text) ? value : at;
}

/** Dónde empieza y acaba lo de dentro de la cadena de C# cuya comilla está en `at`. */
function contentAt(text: string, at: number): [number, number] | null {
  if (isTriple(text, at)) {
    const content = tripleContent(text, at);
    return content && [content[0], content[1]];
  }
  const close = closingNear(text, '"', at + 1, true);
  return close < 0 ? null : [at + 1, close];
}

/** Las claves que van en un atributo de C#. */
function attributeKeys(text: string, found: Finding[]): void {
  const redact = (at: number, accepts: (value: string) => boolean) => {
    const content = contentAt(text, at);
    if (!content) return;
    const [start, end] = content;
    if (accepts(text.slice(start, end))) found.push({ start, end, group: null });
  };
  // Las dos expresiones prueban en cada coma y cada corchete. Sin una de las palabras que exigen,
  // escrita tal cual, no pueden hallar nada.
  if (!NAMES_AUTH.test(text)) return;
  for (const match of text.matchAll(KEY_ATTRIBUTE)) {
    const from = match.index + match[0].length;
    const rest = text.slice(from, from + MAX_ARGUMENTS).split("\n", 1)[0] as string;
    const argument = KEY_ARGUMENT.exec(rest);
    if (argument) redact(from + argument.index + argument[0].length, isSecret);
  }
  // Sin nombre, se tapa solo si tiene pinta de clave: `"X-Api-Key"` es una cabecera.
  for (const match of text.matchAll(KEY_POSITIONAL)) {
    redact(match.index + match[0].length, (value) => looksLikeKey(value) && isSecret(value));
  }
}

interface Options {
  /** Solo los nombres acabados en número, como `password2` (R4 de la 3.8). */
  numbered?: boolean;
  /** El texto es suelto: una línea suya puede ser de configuración, y no solo de código. */
  isLoose?: boolean;
  /** El texto es código: un archivo entero, una firma o un valor por defecto. */
  isCode?: boolean;
}

export function assignments(
  source: Source,
  found: Finding[],
  { numbered = false, isLoose = false, isCode = false }: Options = {},
): void {
  const { text, extended } = source;
  const forms = extended ? EXTENDED : COMMON;
  if (extended && !numbered) attributeKeys(text, found);
  const zone = zonesOf(text);
  const isSettingLine = settingLines(text);
  const newline = forward(text, "\n");
  const names = numbered ? numberedNames() : new RegExp(KEY_NAME, "gi");
  for (let match = names.exec(text); match; match = names.exec(text)) {
    const name = match[1] ?? match[0];
    const { index } = match;
    let end = names.lastIndex;
    const isPlural = numbered
      ? /^s/i.test(match[0].slice(name.length))
      : /^s/i.test(text.charAt(end)) && !goesOn(text, end + 1);
    if (isPlural && !numbered) end += 1;
    else if (goesOn(text, end)) continue;
    const isPassword = namesPassword(name);
    let isIndexed = false;
    if (text.charAt(end) === "[" || text.charAt(end) === "!") {
      INDEX.lastIndex = end;
      isIndexed = INDEX.test(text);
      if (isIndexed) end = INDEX.lastIndex;
    }

    const isToken = name.toLowerCase() === "token";
    const isCount = (value: string) =>
      isToken &&
      /^\d{1,7}$/.test(value) &&
      COUNTED.test(text.slice(Math.max(0, index - 30), index));
    /** Tapa de `from` a `to` si es un secreto. */
    const redact = (from: number, to: number, value = text.slice(from, to), relaxed = true) => {
      if (isCount(value) || !isSecret(value, relaxed && isPassword)) return;
      found.push({ start: from, end: to, group: null, added: !isSecret(value) });
    };

    forms.readAfter.lastIndex = end;
    if (
      forms.readAfter.test(text) &&
      forms.readBefore.test(text.slice(Math.max(0, index - 160), end))
    ) {
      const reader = new ValueReader(source, forms.readAfter.lastIndex, null);
      findKeys(reader.value(), found, undefined, isCount, isPassword);
      continue;
    }
    if (extended) {
      PROPERTY.lastIndex = end;
      if (PROPERTY.test(text)) end = PROPERTY.lastIndex;
    }
    OPERATOR.lastIndex = end;
    if (!OPERATOR.test(text)) {
      const values = multipleValues(text, index, end);
      if (values >= 0) listedKeys(source, values, found, isCount, isPassword);
      continue;
    }
    let at = OPERATOR.lastIndex;
    let operator = text.slice(end, at);
    if (operator.includes(":")) {
      at = afterType(text, at);
      operator = text.slice(end, at);
    }
    // Con un índice, solo una asignación; y de un nombre de token, ni palabras ni números.
    if (isIndexed && !operator.trim().endsWith("=")) continue;
    const isExcluded = isIndexed
      ? (value: string) => isCount(value) || isDisplayed(value) || !isNamedKey(name, value)
      : isCount;
    let isNaming = false;
    if (operator.includes(":") && !operator.includes("=")) {
      YAML_TAG.lastIndex = at;
      const tag = YAML_TAG.exec(text)?.[0];
      if (tag) {
        at = YAML_TAG.lastIndex;
        isNaming = NAMING_TAG.test(tag);
      }
    }

    // `"password = \"abc\""` y el JSON escapado: la clave va entre comillas escapadas.
    if ((extended || operator.startsWith("\\")) && text.startsWith('\\"', at)) {
      const close = text.slice(at + 2, at + 2 + MAX_PLAIN).indexOf('\\"');
      // Con una comilla dentro no es un valor: son dos cadenas que se suman.
      if (close >= 0 && !text.slice(at + 2, at + 2 + close).includes('"')) {
        redact(at + 2, at + 2 + close);
        continue;
      }
    }

    const start = valueStart(source, at);
    const isBelow = text.slice(at, start).includes("\n");
    if (isBelow && operator.includes("=") && OTHER_NAME.test(text.slice(start, start + 90))) {
      continue;
    }
    const mark = quoteAt(text, start, extended);
    const quote = mark < 0 ? "" : text.charAt(mark);
    // La comilla con la que empieza la cadena en la que está el nombre, como en `"TOKEN=abc"`.
    const outer = operator === "=" ? text.charAt(startOf(text, index, /[\w.-]/) - 1) : "";
    // En `"token=" + x` la comilla la cierra.
    if (quote && quote === outer) continue;
    if (!quote && isQuote(outer)) {
      const close = closingNear(text, outer, at, extended);
      // En un comentario, `` `pwd=readPassword()` `` es una llamada (fallo 63 de la 3.9).
      const isQuoted = outer === "`" && close >= 0 && isCodeCall(text.slice(at, close));
      if (close >= 0 && !(isQuoted && zone(index).isProse)) redact(at, close);
      continue;
    }
    if (quote === "`") {
      const close = closingNear(text, quote, mark + 1, extended);
      if (close >= 0 && isCodeCall(text.slice(mark + 1, close)) && zone(index).isProse) continue;
    }

    const { prefix, word } = before(text, index, end);
    if (isTypeAlias(prefix)) continue;
    const first = text.charAt(start) || " ";
    const bracket = "[({".includes(first);
    // En la línea de abajo, tras `:`, una palabra es otra sentencia y no el valor.
    const isName = /[A-Za-z_$!]/.test(first) && (!isBelow || operator.includes("="));
    // `1 if x else "…"` y `-1 or "…"`.
    const isSigned = /[\d!~+-]/.test(first) && !isBelow;
    const isArrow = operator.includes("=>");
    // `string Password => …` es el valor de una propiedad; `token => …`, una función.
    const isMember = isArrow && TYPE_BEFORE.test(prefix ?? "") && !NOT_A_TYPE.test(prefix ?? "");
    const opens =
      quote !== "" ||
      first === "(" ||
      (isArrow
        ? first === "[" || text.startsWith("new ", start) || (isMember && (isName || isSigned))
        : bracket || isName || isSigned);
    if (opens) {
      // La cadena en la que está el nombre, si no se cierra antes del valor.
      const { quote: around } = zone(index);
      const enclosing = around && closingOf(text, index, around, false, start) < 0 ? around : null;
      if (quote && quote === enclosing && closesOuter(text, mark)) continue;
      const reader = new ValueReader(source, start, enclosing);
      const keys = reader.value();
      // En una asignación múltiple no se sabe cuál es el de la clave: todos.
      let last = reader.at;
      if (operator.trim() === "=" && TARGETS.test(prefix ?? "")) {
        for (let count = 1; count < MAX_TARGETS; count += 1) {
          NEXT_VALUE.lastIndex = last;
          if (!NEXT_VALUE.test(text)) break;
          const next = new ValueReader(source, NEXT_VALUE.lastIndex, enclosing);
          for (const key of next.value()) keys.push(key);
          last = next.at;
        }
      }
      // En la línea de abajo, `"a":` es la clave de un objeto.
      const isKey = isBelow && /^[ \t]{0,20}:/.test(text.slice(reader.at, reader.at + 21));
      if (keys.length > 0 && !isKey) {
        // De `tokens`, o de un tema con `token: { … }`, una palabra no es una clave.
        const isWordy = isToken && (isPlural || text.charAt(start) === "{");
        const mode: Mode | undefined = isWordy ? "token" : undefined;
        const from = found.length;
        findKeys(keys, found, mode, isExcluded, isPassword);
        // Lo de un nombre con índice es nuevo (fallo 96 de la 3.9).
        for (let each = from; isIndexed && each < found.length; each += 1) {
          (found[each] as Finding).added = true;
        }
        continue;
      }
      if (quote || keys.length > 0) continue;
    }

    // Sin comillas, lo que se suma a una clave es una variable, y lo que va tras un índice, también.
    if (operator.includes("+=") || isIndexed) continue;
    if (prefix === null || !LINE_PREFIX.test(prefix)) continue;
    const lineEnd = newline(at) < 0 ? text.length : newline(at);
    // El tope es del valor: el comentario que lleve detrás no cuenta (fallo 53 de la 3.9).
    const head = text.slice(at, Math.min(lineEnd, at + MAX_PLAIN + 2));
    const comment = head.search(/[ \t]#/);
    if (comment < 0 ? lineEnd - at > MAX_PLAIN : comment > MAX_PLAIN) continue;
    const line = comment < 0 ? head : head.slice(0, comment);
    const envLine = operator === "=" && ENV_PREFIX.test(prefix) && ENV_NAME.test(word);
    // En YAML, `secrets: inherit` no es una clave.
    if (isPlural && !envLine) continue;
    // Sin comillas, `supersecret` es una clave en un texto suelto salvo que parezca código:
    // `NOMBRE=valor` sin sangría, o un `nombre: valor` sin señales de serlo (R1 de la 3.8).
    const isConfig =
      isLoose &&
      (operator === "="
        ? ENV_PREFIX.test(prefix)
        : !operator.includes("=") && isSettingLine(index, line.trim()));
    const isSetting = isConfig && isPassword && !isNaming;
    const before36 = plainValue(line, operator, envLine, isConfig);
    let value =
      before36 ?? (isSetting ? plainValue(line, operator, envLine, isConfig, true) : null);
    if (value === null && (isConfig || envLine)) {
      const signed = signedValue(line);
      if (signed !== null && (isPassword || looksLikeKey(signed))) value = signed;
    }
    // `NOMBRE=x`, sin espacios; con ellos o tras `:`, tiene que ser además una línea de ajustes.
    const isAssigned = operator === "=" && ENV_PREFIX.test(prefix);
    const sign = operator.trim();
    // Con espacios, `user.password = result2;` es el campo de un objeto y no un ajuste.
    const isOfSetting =
      sign === "=" ? ENV_PREFIX.test(prefix) && !word.includes(".") : !operator.includes("=");
    const isTrailed =
      value === null &&
      isLoose &&
      !isNaming &&
      (isAssigned || (isOfSetting && isSettingLine(index, line.trim(), true)));
    const trailed = isTrailed ? trailedValue(line, sign, isAssigned) : null;
    if (trailed !== null && !isCount(trailed) && isSecret(trailed, isPassword)) {
      found.push({ start: at, end: at + trailed.length, group: null, added: true });
    }
    // `password2 = password1`: otra variable de la misma familia.
    if (numbered && value !== null && /^[A-Za-z_]+\d{1,4}$/.test(value) && endsAsKey(value)) {
      continue;
    }
    // Con `my` delante y cifras, tras una contraseña, también en el código (R5 de la 3.10).
    const isMine = isPassword && /^my.*\d/i.test(value ?? "");
    if (value === null || isCount(value) || !isSecret(value, isSetting || isMine)) continue;
    // `token=sentinel)`, el valor por defecto de un parámetro: un nombre.
    const isDefault = isCode && operator.trim() === "=" && isBareName(value);
    if (isDefault && closesList(text, at + value.length) && !zone(at).isProse) continue;
    const added = before36 === null || !isSecret(value);
    found.push({ start: at, end: at + value.length, group: null, added });
  }
}

/** Los valores de una asignación múltiple: no se sabe cuál es el de la clave, así que todos. */
function listedKeys(
  source: Source,
  from: number,
  found: Finding[],
  isExcluded: (value: string) => boolean,
  isPassword: boolean,
): void {
  const first = new ValueReader(source, valueStart(source, from), null);
  const keys = first.value();
  let last = first.at;
  for (let count = 1; count < MAX_TARGETS; count += 1) {
    NEXT_VALUE.lastIndex = last;
    if (!NEXT_VALUE.test(source.text)) break;
    const next = new ValueReader(source, NEXT_VALUE.lastIndex, null);
    for (const key of next.value()) keys.push(key);
    last = next.at;
  }
  const read: Finding[] = [];
  findKeys(keys, read, undefined, isExcluded, isPassword);
  for (const each of read) found.push({ ...each, added: true });
}

/** Las posiciones de un carácter, pidiéndolas siempre hacia delante. */
function forward(text: string, char: string): (from: number) => number {
  let at = -2;
  return (from) => {
    if (at !== -1 && at < from) at = text.indexOf(char, from);
    return at;
  };
}
