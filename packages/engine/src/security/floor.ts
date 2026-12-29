// El suelo: las reglas de asignación que `main` tenía antes de la 3.6, casi letra a letra. Se aplican
// siempre, y el lector de `assignments.ts` solo puede añadir a lo que ellas tapan.
//
// No se quita ni se «simplifica» aunque parezca repetido: el lector nuevo entiende más formas, pero
// puede perderse con algo que estas, que miran solo lo que sigue a cada nombre, leen sin problema.
// Sin ellas, una clave que antes se tapaba puede volver a quedar a la vista
// (`test/secrets-floor.test.ts`).
import { isCodeCall, isSignedReference } from "./code-shape";
import type { Finding } from "./finding";
import { isSecret, SECRET_WORD } from "./judge";
import { closesList, isBareName } from "./literals";
import { namesPassword } from "./names";
import { zonesOf } from "./zones";

const NAME =
  /pass(?:word|wd|phrase)|pwd|secret[_-]?access[_-]?key|secret[_-]?key|secret|token|api[_-]?key/gi;
/** Lo que seguiría si el nombre no acabara ahí. */
const GOES_ON = /(?:[A-Za-z0-9_$]|-[A-Za-z0-9])/y;
/** Entre el nombre y su valor: la comilla y el corchete de la clave, y el signo. */
const OPERATOR = /["'`]?\]?(?:[?!](?!=))?[ \t]{0,20}(?::=|=>|=(?![=>])|:(?![:=]))[ \t]{0,40}/y;
/** `token: string = "x"`. */
const ANNOTATION =
  /(?:string|String|str)(?:[ \t]{0,4}\|[ \t]{0,4}(?:null|undefined)){0,2}[ \t]{0,4}=(?!=)[ \t]{0,40}/y;
/** El tipo de una variable, como lo escribe Python: `Optional[str]`, `str | None` o `"Secret"`. */
const ATOM = String.raw`[A-Za-z_][\w.]{0,60}(?:\[(?:[^[\]\n]|\[[^[\]\n]{0,80}\]){0,120}\])?`;
const TYPED = new RegExp(
  String.raw`(?:${ATOM}|["'][\w.[\], |]{1,80}["'])(?:[ \t]{0,4}\|[ \t]{0,4}${ATOM}){0,4}[ \t]{0,4}=(?!=)[ \t]{0,40}`,
  "y",
);
const GAP = String.raw`[ \t\r\n]{0,40}`;
const DEFAULT = String.raw`default[ \t]{0,4}=[ \t]{0,4}`;
/** Lo que envuelve a un valor: `SecretStr(…)`, `Field(..., default=…)`. */
const WRAPPER = String.raw`(?:str|bytes|SecretStr|SecretBytes|Secret|Field|field|Query|Header|Form|Cookie|Body)\(${GAP}(?:(?:\.\.\.|None)[ \t]{0,4},${GAP})?(?:${DEFAULT})?`;
/** `Column(String(50), default=…)`: sin comillas por medio y con un solo paréntesis dentro. */
const WITH_DEFAULT = String.raw`[A-Za-z_][\w.]{0,60}\((?:[^()"']|\([^()"']{0,40}\)){0,120}?\b${DEFAULT}`;
const MAX_JOINED = 8;

/**
 * Las formas de leer un valor. Con `extended`, además, las de C#: `@"…"`, `$"…"`, las claves con
 * `:` y lo que lee la configuración. En TypeScript, JavaScript y Python no se miran (3.3).
 */
function formsOf(extended: boolean) {
  /** Lo que puede ir delante de la comilla de una cadena: `b"…"`, `rf"…"`, `@"…"`. */
  const letters = "[rRbBuUfF]{1,2}";
  const prefix = String.raw`(?:${extended ? `${letters}|[@$]{1,4}` : letters})?(?=["'\`])`;
  /** Lo que lleva el nombre de una variable de entorno o de una clave de configuración. */
  const key = extended ? String.raw`[\w.:-]` : String.raw`[\w.-]`;
  const generic = String.raw`(?:<[\w.?]{1,40}>)?`;
  const getValue = extended ? `|GetValue${generic}` : "";
  /** El respaldo de una lectura: `os.getenv("X", …)`. */
  const reader = String.raw`[\w.]{0,60}(?:getenv|\.get|setdefault|env|env\.str|config${getValue})\(${GAP}["']${key}{0,60}["'][ \t]{0,4},${GAP}(?:${DEFAULT})?`;
  /** `process.env.X`, `env["X"]` u `os.getenv("X")`: cada paso empieza por un signo distinto. */
  const term = String.raw`[A-Za-z_$][\w$]{0,60}(?:(?:\?\.|\.)[A-Za-z_$][\w$]{0,60}|\[[ \t]{0,4}["']${key}{1,60}["'][ \t]{0,4}\]|${extended ? generic : ""}\((?:[ \t]{0,4}["']${key}{0,60}["'](?:[ \t]{0,4},[ \t]{0,4}(?:None|["']${key}{0,60}["']))?[ \t]{0,4})?\)){0,8}`;
  const calls = extended ? `|GetEnvironmentVariable${getValue}` : "";
  const indexed = extended ? `|[Cc]onfig(?:uration)?` : "";
  return {
    extended,
    /** Del signo a la comilla. Un formateador puede haber dejado el texto en la línea de abajo. */
    opening: new RegExp(
      String.raw`(?:\r?\n[ \t]{0,40})?(?:\(${GAP})?(?:${WRAPPER}|${reader}|${WITH_DEFAULT})?${prefix}`,
      "y",
    ),
    /** Las cadenas que siguen, pegadas o con `+`, son la misma: entre paréntesis, en otra línea. */
    joined: new RegExp(String.raw`[ \t]{0,40}(?:\+[ \t]{0,40})?${prefix}`, "y"),
    joinedWrapped: new RegExp(String.raw`[ \t\r\n]{0,80}(?:\+[ \t\r\n]{0,80})?${prefix}`, "y"),
    bare: new RegExp(prefix, "y"),
    /** Detrás de un nombre secreto escrito como cadena: otro argumento, o un respaldo. */
    readAfter: new RegExp(
      String.raw`["'](?:[ \t]{0,4}(?:,[ \t]{0,4}None[ \t]{0,4})?[\])][ \t]{0,10}(?:or(?!\w)|\|\||\?\?)[ \t]{0,10}|[ \t\r\n]{0,40},${GAP}(?:${DEFAULT})?)${prefix}`,
      "y",
    ),
    /** Lo que lo lee: `getenv("…`, `.get("…`, `getattr(x, "…` o `environ["…`. */
    readBefore: new RegExp(
      String.raw`(?:(?:getenv|\.get|setdefault|setenv|putenv|\benv|env\.str|\bconfig${calls})\([ \t\r\n]{0,40}|\bgetattr\([\w. \t\r\n]{0,60},[ \t\r\n]{0,40}|(?:\benv|environ${indexed})\[)["']${key}{0,60}$`,
    ),
    /** Lo que va delante de un valor de respaldo: `x || "…"`, `x ?? "…"` y `x or "…"`. */
    fallback: new RegExp(
      String.raw`(?:${term}(?:[ \t]{0,10}(?:\|\||\?\?)|[ \t]{1,10}or(?=[ \t"']))[ \t]{0,10}){1,3}`,
      "y",
    ),
    /** Lo que, delante de una cadena, dice que solo es fija su parte sin llaves. */
    interpolated: extended ? /[fF$]/ : /[fF]/,
  };
}

type Forms = ReturnType<typeof formsOf>;
const COMMON = formsOf(false);
const EXTENDED = formsOf(true);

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
/** Sin nombre, se tapa solo si tiene pinta de clave: `"X-Api-Key"` es una cabecera. */
const looksLikeKey = (value: string) =>
  value.length >= 8 && /[A-Za-z]/.test(value) && /\d/.test(value);
/** Hasta dónde se busca el `Key` de un atributo, en su línea. */
const MAX_ARGUMENTS = 200;
/** `max_token: 4096` es cuántos, no cuál. */
const COUNTED = /(?:max|min|num|count|limit|total)[_-]?(?:(?:new|output|input|completion)[_-]?)?$/i;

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

/** `@"…"`, de C#: la barra no escapa y la comilla se escribe dos veces. */
const isVerbatim = (text: string, quoteAt: number) =>
  text.charAt(quoteAt - 1) === "@" ||
  (text.charAt(quoteAt - 1) === "$" && text.charAt(quoteAt - 2) === "@");

/** Como `closing`, pero mirando solo lo que mide un valor: se puede pedir hacia atrás. */
function closingNear(text: string, quote: string, from: number, extended: boolean): number {
  const end = Math.min(text.length, from + MAX_PLAIN);
  const verbatim = extended && isVerbatim(text, from - 1);
  for (let at = from; at < end; at += 1) {
    const char = text.charAt(at);
    if (char === "\n") return -1;
    if (verbatim && char === quote && text.charAt(at + 1) === quote) at += 1;
    else if (char === "\\" && !verbatim) at += 1;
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
  // El último salto entre el tope y el nombre: el trozo se recorta para no buscar más atrás.
  const newline = text.slice(limit, at).lastIndexOf("\n");
  const line = newline < 0 ? limit : limit + newline + 1;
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
  if (signs.test(value) || NOT_A_VALUE.test(value)) return null;
  if (isReference(value) || isSignedReference(value, envLine)) return null;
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

/** Dónde empieza el valor detrás de un tipo, o `at` si eso no era un tipo. */
function afterType(text: string, at: number, forms: Forms): number {
  ANNOTATION.lastIndex = at;
  if (ANNOTATION.test(text)) return ANNOTATION.lastIndex;
  TYPED.lastIndex = at;
  if (!TYPED.test(text)) return at;
  // Solo si detrás hay una cadena: en `password: abc=def` todo es el valor.
  const value = TYPED.lastIndex;
  forms.opening.lastIndex = value;
  forms.fallback.lastIndex = value;
  return forms.opening.test(text) || forms.fallback.test(text) ? value : at;
}

const isTriple = (text: string, at: number) => {
  const quote = text.charAt(at);
  return (quote === '"' || quote === "'") && text.startsWith(quote.repeat(3), at);
};

/** Lo de dentro de una cadena de tres comillas, sin los blancos ni las barras de los extremos. */
function tripleContent(text: string, at: number): [number, number] | null {
  let from = at + 3;
  const close = text.slice(from, from + MAX_PLAIN).indexOf(text.slice(at, from));
  if (close < 0) return null;
  let to = from + close;
  while (from < to && /[\s\\]/.test(text.charAt(from))) from += 1;
  while (to > from && /[\s\\]/.test(text.charAt(to - 1))) to -= 1;
  return [from, to];
}

/** De una `f"…"`, o una `$"…"`, solo es fijo lo que no va entre llaves. */
const fixedPart = (text: string, quoteAt: number, value: string, forms: Forms): string =>
  forms.interpolated.test(text.slice(Math.max(0, quoteAt - 2), quoteAt))
    ? value.replace(/\{[^{}]{0,80}\}/g, "")
    : value;

/** Dónde empieza y acaba lo de dentro de la cadena de C# cuya comilla está en `at`. */
function literalAt(text: string, at: number): [number, number] | null {
  if (isTriple(text, at)) return tripleContent(text, at);
  const close = closingNear(text, '"', at + 1, true);
  return close < 0 ? null : [at + 1, close];
}

/** Las claves que van en un atributo de C#. */
function attributeKeys(text: string, found: Finding[]): void {
  const redact = (at: number, accepts: (value: string) => boolean) => {
    const content = literalAt(text, at);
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
  for (const match of text.matchAll(KEY_POSITIONAL)) {
    redact(match.index + match[0].length, (value) => looksLikeKey(value) && isSecret(value));
  }
}

export function assignments(
  text: string,
  found: Finding[],
  extended: boolean,
  isCode: boolean,
): void {
  const zone = zonesOf(text);
  const forms = extended ? EXTENDED : COMMON;
  if (extended) attributeKeys(text, found);
  const quotes = new Map(['"', "'", "`"].map((quote) => [quote, forward(text, quote)]));
  const newline = forward(text, "\n");
  const names = new RegExp(NAME);
  for (let match = names.exec(text); match; match = names.exec(text)) {
    const [name] = match;
    const { index } = match;
    const end = names.lastIndex;
    GOES_ON.lastIndex = end;
    if (GOES_ON.test(text)) continue;
    const isPassword = namesPassword(name);
    forms.readAfter.lastIndex = end;
    if (
      forms.readAfter.test(text) &&
      forms.readBefore.test(text.slice(Math.max(0, index - 160), end))
    ) {
      const start = forms.readAfter.lastIndex;
      const content = isTriple(text, start) ? tripleContent(text, start) : null;
      const close = content
        ? content[1]
        : closingNear(text, text.charAt(start), start + 1, extended);
      const from = content ? content[0] : start + 1;
      if (close >= 0) {
        const value = fixedPart(text, start, text.slice(from, close), forms);
        if (isSecret(value, isPassword)) {
          found.push({ start: from, end: close, group: null, added: !isSecret(value) });
        }
      }
      continue;
    }
    OPERATOR.lastIndex = end;
    if (!OPERATOR.test(text)) continue;
    let at = OPERATOR.lastIndex;
    let operator = text.slice(end, at);
    if (operator.includes(":")) {
      at = afterType(text, at, forms);
      operator = text.slice(end, at);
    }
    forms.opening.lastIndex = at;
    const opened = forms.opening.exec(text)?.[0] ?? "";
    const isBelow = opened.includes("\n");
    at += opened.length;

    /** Tapa de `from` a `to` si es un secreto, y devuelve lo tapado. */
    const redact = (
      from: number,
      to: number,
      value = text.slice(from, to),
      relaxed = true,
    ): Finding | null => {
      const isCount =
        name.toLowerCase() === "token" &&
        /^\d{1,7}$/.test(value) &&
        COUNTED.test(text.slice(Math.max(0, index - 30), index));
      if (isCount || !isSecret(value, relaxed && isPassword)) return null;
      if (
        /^[A-Za-z]{0,40}[-_:./=]$|^[-_:./=][A-Za-z]{0,40}$/.test(value) &&
        /^["'`]?[ \t]{0,4}\+/.test(text.slice(to, to + 8))
      )
        return null;
      const finding = { start: from, end: to, group: null, added: !isSecret(value) };
      found.push(finding);
      return finding;
    };

    // `"password = \"abc\""`: la clave va entre comillas escapadas.
    if (extended && text.startsWith('\\"', at)) {
      const close = text.slice(at + 2, at + 2 + MAX_PLAIN).indexOf('\\"');
      // Con una comilla dentro no es un valor: son dos cadenas que se suman.
      if (close >= 0 && !text.slice(at + 2, at + 2 + close).includes('"')) {
        redact(at + 2, at + 2 + close);
        continue;
      }
    }

    const quote = text.charAt(at);
    const next = quotes.get(quote);
    // La comilla con la que empieza la cadena en la que está el nombre, como en `"TOKEN=abc"`.
    const outer = operator === "=" ? text.charAt(startOf(text, index, /[\w.-]/) - 1) : "";
    if (next) {
      // En `"token=" + x` la comilla la cierra.
      if (outer === quote) continue;
      if (isTriple(text, at)) {
        const content = tripleContent(text, at);
        if (content) redact(...content);
        continue;
      }
      if (quote === "`") {
        const end = closingNear(text, quote, at + 1, extended);
        if (end >= 0 && isCodeCall(text.slice(at + 1, end)) && zone(index).isProse) continue;
      }
      const lineEnd = newline(at) < 0 ? text.length : newline(at);
      const close =
        extended && isVerbatim(text, at)
          ? closingNear(text, quote, at + 1, extended)
          : closing(text, next, at + 1, lineEnd);
      if (close < 0) continue;
      let after = close + 1;
      while (text.charAt(after) === " ") after += 1;
      // `type Token = "a" | "b"` es un tipo, y en la línea de abajo, `"a":` es una clave.
      if (text.charAt(after) === "|" || (isBelow && text.charAt(after) === ":")) continue;
      const { prefix } = before(text, index, end);
      // La expresión prueba en cada posición: sin la palabra, no se pregunta.
      if (prefix?.includes("type") && /(?:^|\s)type[ \t]+$/.test(prefix)) continue;
      const first = redact(at + 1, close, fixedPart(text, at, text.slice(at + 1, close), forms));
      if (!first) continue;
      const joined = opened.includes("(") ? forms.joinedWrapped : forms.joined;
      for (let piece = 0, from = close + 1; piece < MAX_JOINED; piece += 1) {
        joined.lastIndex = from;
        if (!joined.test(text) || isTriple(text, joined.lastIndex)) break;
        const start = joined.lastIndex;
        const gap = text.slice(from, start);
        if (!gap.includes("+") && (text.charAt(start) !== quote || quote === "`" || gap === ""))
          break;
        const stop = closingNear(text, text.charAt(start), start + 1, extended);
        if (stop < 0) break;
        if (stop > start + 1) {
          found.push({ start: start + 1, end: stop, group: null, added: first.added });
        }
        from = stop + 1;
      }
      continue;
    }
    if (quotes.has(outer)) {
      const close = closingNear(text, outer, at, extended);
      // En un comentario, `` `pwd=readPassword()` `` es una llamada (fallo 63 de la 3.9).
      const isQuoted = outer === "`" && close >= 0 && isCodeCall(text.slice(at, close));
      if (close >= 0 && !(isQuoted && zone(index).isProse)) redact(at, close);
      continue;
    }
    forms.fallback.lastIndex = at;
    if (forms.fallback.test(text)) {
      forms.bare.lastIndex = forms.fallback.lastIndex;
      const start = forms.fallback.lastIndex + (forms.bare.exec(text)?.[0].length ?? 0);
      const mark = text.charAt(start);
      const close = quotes.has(mark) ? closingNear(text, mark, start + 1, extended) : -1;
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
    if (value === null) continue;
    // Otra excepción a lo que tapaba la 3.6 (fallo 61 de la 3.9), como la de las referencias con `!` o
    // `?.` y la de las llamadas entre acentos graves: en el código, fuera de cadenas y comentarios, un
    // nombre que es el último valor por defecto de una lista de parámetros.
    const isDefault = isCode && operator.trim() === "=" && isBareName(value);
    if (isDefault && closesList(text, at + value.length) && !zone(at).isProse) continue;
    // Sin comillas, lo de R1 lo decide `assignments.ts`, que distingue una variable.
    redact(at, at + value.length, value, false);
  }
}
