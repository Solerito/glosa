// R6 de la 2.1: en el texto de un script, `***` en lugar del valor de toda variable escrita en él y
// de toda credencial pasada como opción. Se recorre una vez, no se interpreta la orden entera y ante
// la duda se tapa de más.

const MASK = "***";

const CREDENTIAL =
  /(?:password|passwd|token|secret|apikey|(?:api|access|private)[-_]key|secret[-_]?key|credentials?|requirepass|storepass|keypass)$|(?:^|[-_.])(?:pass|pwd|auth|passphrase)$/i;
/** Una cabecera HTTP que lleva una credencial. */
const HEADER = /^(?:(?:proxy-)?authorization|x-api-key|x-auth-token|cookie):/i;
/** `${NOMBRE:-valor}`, `${NOMBRE=valor}`… */
const DEFAULT_VALUE = /\$\{[A-Za-z_]\w*:?[-=+]/g;
/** `-DclaveX=…`, `-eNOMBRE=…` y `--define:X=…` son asignaciones aunque empiecen como una opción. */
const DEFINE = /^(?:-D|-e[A-Z_]|--define:)/;
/** Opciones que no empiezan por `-`: las propiedades de MSBuild. */
const PROPERTY = /^\/(?:p|property):/i;

const MYSQL = new Set([
  "mysql",
  "mysqldump",
  "mysqladmin",
  "mysqlimport",
  "mariadb",
  "mariadb-dump",
]);
/** Las opciones de `usuario:clave`. */
const USER_OPTIONS = new Set(["-u", "--user", "-U", "--proxy-user"]);
/** `-u` detrás de otras opciones cortas: `curl -sSu usuario:clave`. */
const GROUPED_USER = /^-[A-Za-z]+[uU]$/;
/** En estas, la clave va tras `-p`, pegada o no. */
const PASSWORD_P = ["sshpass", "mongo", "mongosh", "mongodump", "mongorestore"];

const isQuote = (char: string) => char === '"' || char === "'" || char === "`";
const isBlank = (char: string) => char === " " || char === "\t" || char === "\r";
const ENDS_COMMAND = new Set([";", "&", "|", "\n"]);
const ENDS_VALUE = new Set([" ", "\t", "\r", "\n", ";", "&", "|", "<", ">", ")"]);
const ENDS_WORD = new Set([...ENDS_VALUE, '"', "'", "`", "(", "=", "\\"]);

const isCredential = (name: string): boolean => {
  const bare = name.replace(/^-+/, "");
  return !/^no-/i.test(bare) && CREDENTIAL.test(bare);
};

/** Dónde cierra la comilla, o el final. */
function closingQuote(text: string, from: number, quote: string): number {
  for (let at = from; at < text.length; at += 1) {
    if (quote !== "'" && text.charAt(at) === "\\") at += 1;
    else if (text.charAt(at) === quote) return at;
  }
  return text.length;
}

/** Desde un `(` o un `{`, hasta después del que lo cierra. */
function afterBracket(text: string, from: number): number {
  const open = text.charAt(from);
  const close = open === "(" ? ")" : "}";
  let depth = 0;
  for (let at = from; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === "\\") at += 1;
    else if (isQuote(char)) at = closingQuote(text, at + 1, char);
    else if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return at + 1;
    }
  }
  return text.length;
}

/** Las comillas dentro de las que se está. */
interface Around {
  quote: string | null;
  /** La posición que sigue a la comilla abierta. */
  quoteAt: number;
  escaped: string | null;
  escapedAt: number;
}

/**
 * Una comilla que cierra las que se tenían abiertas. Si lleva algo pegado no cierra nada: las de
 * antes eran un apóstrofo suelto.
 */
const closesAround = (text: string, at: number): boolean =>
  at + 1 >= text.length || ENDS_VALUE.has(text.charAt(at + 1));

/** Dónde acaba el valor que empieza en `from`, con sus partes entrecomilladas. */
function endOfValue(text: string, from: number, around: Around): number {
  let at = from;
  while (at < text.length) {
    const char = text.charAt(at);
    const next = text.charAt(at + 1);
    if (char === "\\") {
      if (!isQuote(next)) at += 2;
      else if (next === around.escaped) break;
      else {
        const close = text.indexOf(`\\${next}`, at + 2);
        at = close < 0 ? text.length : close + 2;
      }
    } else if (isQuote(char)) {
      if (char === around.quote && closesAround(text, at)) break;
      at = closingQuote(text, at + 1, char) + 1;
    } else if (char === "$" && (next === "(" || next === "{")) at = afterBracket(text, at + 1);
    else if (char === "(" && at === from) at = afterBracket(text, at);
    else if (ENDS_VALUE.has(char)) break;
    else at += 1;
  }
  return Math.min(at, text.length);
}

/** Si la asignación abre las comillas, su valor es todo lo que hay dentro. */
function endOfQuoted(text: string, from: number, start: number, around: Around): number | null {
  if (start === around.quoteAt && around.quote !== null) {
    return closingQuote(text, from, around.quote);
  }
  if (start !== around.escapedAt || around.escaped === null) return null;
  const close = text.indexOf(`\\${around.escaped}`, from);
  return close < 0 ? text.length : close;
}

/** En `cmd`, `set A=x y` se queda con todo hasta el siguiente operador. */
function endOfSet(text: string, from: number): number {
  let at = from;
  while (at < text.length && !ENDS_COMMAND.has(text.charAt(at))) {
    const char = text.charAt(at);
    at = isQuote(char) ? closingQuote(text, at + 1, char) + 1 : at + 1;
  }
  at = Math.min(at, text.length);
  while (at > from && isBlank(text.charAt(at - 1))) at -= 1;
  return at;
}

interface Scan {
  text: string;
  around: Around;
  /** Las palabras de la orden en la que se está, sin carpetas. */
  words: Set<string>;
  hidden: [number, number][];
}

/** Tapa de `from` a `end` y devuelve por dónde seguir. */
function hide(scan: Scan, from: number, end: number): number {
  if (end > from) scan.hidden.push([from, end]);
  return Math.max(from, end);
}

const skipBlanks = (text: string, from: number): number => {
  let at = from;
  while (isBlank(text.charAt(at))) at += 1;
  return at;
};

/** El valor de una opción escrito después, si lo que sigue no es otra opción. */
function hideNext(scan: Scan, from: number): number {
  const at = skipBlanks(scan.text, from);
  if (scan.text.charAt(at) === "-") return from;
  const end = endOfValue(scan.text, at, scan.around);
  return end > at ? hide(scan, at, end) : from;
}

/** Más largo no es un `usuario:clave` y se tapa entero: así no se relee una y otra vez. */
const MAX_USER = 256;

/** `-u usuario:clave`: deja el usuario. No toca `uid:gid` ni una dirección. */
function hideUser(scan: Scan, from: number, resume: number): number {
  const { text } = scan;
  const at = skipBlanks(text, from);
  const end = endOfValue(text, at, scan.around);
  if (end - at > MAX_USER) return hide(scan, at, end);
  const isQuoted = isQuote(text.charAt(at));
  const start = isQuoted ? at + 1 : at;
  const stop = isQuoted && text.charAt(end - 1) === text.charAt(at) ? end - 1 : end;
  const value = text.slice(start, stop);
  const colon = value.indexOf(":");
  if (colon < 0 || value.includes("://")) return resume;
  const isId = (part: string) => /^(?:\d+$|\$)/.test(part);
  if (isId(value.slice(0, colon)) && isId(value.slice(colon + 1))) return resume;
  hide(scan, start + colon + 1, stop);
  return end;
}

/** `palabra=valor`. Devuelve por dónde seguir. */
function assigned(scan: Scan, word: string, start: number, equals: number): number {
  const { text, around } = scan;
  const from = equals + 1;
  // `+=`, `:=` y `?=` son asignaciones.
  let last = word.length;
  while (last > 0 && "+:?".includes(word.charAt(last - 1))) last -= 1;
  let first = last;
  while (first > 0 && /[\w-]/.test(word.charAt(first - 1))) first -= 1;
  const name = word.slice(first, last);
  if (name === "") return from;
  if (USER_OPTIONS.has(name)) return hideUser(scan, from, from);
  const isOption = word.startsWith("-") || PROPERTY.test(word);
  if (isOption && !isCredential(name) && !DEFINE.test(word)) return from;

  const quoted = endOfQuoted(text, from, start, around);
  if (quoted !== null) return hide(scan, from, quoted);
  const [program] = scan.words;
  const isSet = program === "set" || (program === "cmd" && scan.words.has("set"));
  const isCmd = around.quote === null && isSet && !isOption;
  return hide(scan, from, isCmd ? endOfSet(text, from) : endOfValue(text, from, around));
}

/** Las opciones cortas que solo en algunas órdenes llevan una clave. */
function shortPassword(scan: Scan, word: string, start: number, end: number): number | null {
  const { words, text } = scan;
  const flag = word.slice(0, 2);
  const isAttached = word.length > 2 || isQuote(text.charAt(end));
  if (flag === "-p" && [...MYSQL].some((name) => words.has(name))) {
    // `mysql -p base` pregunta la clave: lo que sigue no lo es.
    return isAttached ? hide(scan, start + 2, endOfValue(text, start + 2, scan.around)) : end;
  }
  const isLogin = (words.has("docker") || words.has("podman")) && words.has("login");
  const takes =
    (flag === "-p" && (isLogin || PASSWORD_P.some((name) => words.has(name)))) ||
    (flag === "-a" && words.has("redis-cli"));
  if (!takes) return null;
  if (!isAttached) return hideNext(scan, end);
  return hide(scan, start + 2, endOfValue(text, start + 2, scan.around));
}

/** Una palabra sin `=` detrás. Devuelve por dónde seguir. */
function plain(scan: Scan, word: string, start: number, end: number): number {
  const { text, around } = scan;
  if (/^\$env:/i.test(word)) {
    // PowerShell admite espacios: `$env:A = "x"`.
    const equals = skipBlanks(text, end);
    if (text.charAt(equals) !== "=") return end;
    const from = skipBlanks(text, equals + 1);
    return hide(scan, from, endOfValue(text, from, around));
  }
  const header = HEADER.exec(word)?.[0].length;
  if (header !== undefined) {
    const from = start + header;
    const to = around.quote === null ? null : closingQuote(text, from, around.quote);
    return hide(scan, from, to ?? endOfValue(text, skipBlanks(text, from), around));
  }
  if (!word.startsWith("-")) {
    const base = word.slice(word.lastIndexOf("/") + 1).toLowerCase();
    scan.words.add(base.endsWith(".exe") ? base.slice(0, -4) : base);
    return end;
  }
  const short = shortPassword(scan, word, start, end);
  if (short !== null) return short;
  if (USER_OPTIONS.has(word) || GROUPED_USER.test(word)) return hideUser(scan, end, end);
  if (word.startsWith("-u") && word.includes(":")) return hideUser(scan, start + 2, end);
  return isCredential(word) ? hideNext(scan, end) : end;
}

function scanQuote(around: Around, char: string, at: number): void {
  if (around.quote === char) around.quote = null;
  else if (around.quote === null) Object.assign(around, { quote: char, quoteAt: at + 1 });
}

function scanEscape(around: Around, char: string, at: number): void {
  if (!isQuote(char)) return;
  if (around.escaped === null) Object.assign(around, { escaped: char, escapedAt: at + 2 });
  else if (around.escaped === char) around.escaped = null;
}

function scanCommand(scan: Scan): void {
  const { text, around, words } = scan;
  let at = 0;
  while (at < text.length) {
    const char = text.charAt(at);
    if (char === "\\") {
      scanEscape(around, text.charAt(at + 1), at);
      at += 2;
    } else if (isQuote(char)) {
      scanQuote(around, char, at);
      at += 1;
    } else if (ENDS_WORD.has(char)) {
      if (around.quote === null && ENDS_COMMAND.has(char)) words.clear();
      at += 1;
    } else {
      let end = at;
      while (end < text.length && !ENDS_WORD.has(text.charAt(end))) end += 1;
      const word = text.slice(at, end);
      at = text.charAt(end) === "=" ? assigned(scan, word, at, end) : plain(scan, word, at, end);
    }
  }
}

/** Los valores por defecto de `${…}`, estén donde estén. */
function scanDefaults(scan: Scan): void {
  let next = 0;
  for (const match of scan.text.matchAll(DEFAULT_VALUE)) {
    if (match.index < next) continue;
    const from = match.index + match[0].length;
    const after = afterBracket(scan.text, match.index + 1);
    next = after;
    hide(scan, from, scan.text.charAt(after - 1) === "}" ? after - 1 : after);
  }
}

export function hideScriptValues(command: string): string {
  const around = { quote: null, quoteAt: -1, escaped: null, escapedAt: -1 };
  const scan: Scan = { text: command, around, words: new Set(), hidden: [] };
  scanDefaults(scan);
  scanCommand(scan);

  const parts: string[] = [];
  let from = 0;
  let isOpen = false;
  for (const [start, end] of scan.hidden.sort((a, b) => a[0] - b[0])) {
    // Lo que se pisa o se toca es una sola marca.
    if (!isOpen || start > from) {
      parts.push(command.slice(from, start), MASK);
      isOpen = true;
    }
    from = Math.max(from, end);
  }
  parts.push(command.slice(from));
  return parts.join("");
}
