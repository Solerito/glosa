// El SQL en piezas, y las piezas en sentencias (R9 de la 2.6). Una sola pasada hacia delante, sin
// expresiones regulares ni recursión. De lo que no toca las tablas solo se guarda la primera pieza.

export interface Token {
  /**
   * `name`: un identificador entre `"`, comillas invertidas o corchetes. `end`: el separador de
   * `DELIMITER`, o su línea.
   */
  kind: "word" | "name" | "string" | "punct" | "end";
  /** Sin las comillas. */
  text: string;
  /** La palabra en mayúsculas, o `""` si no puede ser una palabra clave. */
  upper: string;
  start: number;
  end: number;
  /** Es lo primero de su línea. */
  lineStart: boolean;
  /** Con un `DELIMITER` puesto, `;` no separa. */
  custom: boolean;
}

export interface Statement {
  tokens: Token[];
  /** Más piezas de las que se guardan. */
  tooLong: boolean;
}

/** La palabra clave más larga que se mira. */
const MAX_KEYWORD = 32;
const MAX_TAG = 64;
/** Un corchete que no se cierra en esto no es un nombre. */
const MAX_BRACKET = 600;
const MAX_TOKENS = 100_000;
const MAX_DELIMITER = 16;
/** Lo que se mira de un comentario para saber si es una marca. */
const MAX_MARKER = 64;
/** Con letras o paréntesis no es un separador, sino una columna llamada `delimiter`. */
const NOT_A_DELIMITER = /[\sA-Za-z0-9_(),]/;

const isSpace = (code: number): boolean =>
  code === 32 ||
  (code >= 9 && code <= 13) ||
  code === 0xa0 ||
  code === 0xfeff ||
  code === 0x2028 ||
  code === 0x2029 ||
  code === 0x3000;

const isDigit = (code: number): boolean => code >= 48 && code <= 57;

const isTagPart = (code: number): boolean =>
  isDigit(code) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;

/** Letras, cifras, `_ $ # @` y todo lo que no es ASCII ni espacio. */
const isWordPart = (code: number): boolean =>
  isTagPart(code) || code === 36 || code === 35 || code === 64 || (code >= 128 && !isSpace(code));

/** Si el comentario que empieza en `at` es la marca de dbmate, goose o sql-migrate. */
function marker(text: string, at: number): "up" | "down" | null {
  const head = text.slice(at + 2, at + 2 + MAX_MARKER);
  const end = head.indexOf("\n");
  const line = (end < 0 ? head : head.slice(0, end)).trim().toLowerCase();
  const [first = "", second = ""] = line.split(/\s+/, 2);
  let word = first.startsWith("migrate:") ? first.slice("migrate:".length) : "";
  if (first === "+goose" || first === "+migrate") word = second;
  return word === "up" || word === "down" ? word : null;
}

class Lexer {
  private readonly text: string;
  private at = 0;
  private lineStart = true;
  /** El siguiente `]` o salto de línea, ya buscado. */
  private stop = -1;
  /** Con comillas invertidas es de MySQL: desde la primera, la barra invertida escapa siempre. */
  private escapes = false;
  /** Se acaba de saltar lo que deshace: ahí se corta la sentencia. */
  private cut = false;
  /** La palabra de la pieza anterior, y los corchetes abiertos tras un `ARRAY`. */
  private previous = "";
  private arrays = 0;
  /** Los comentarios anidan hasta que uno se queda sin cerrar. */
  private nests = true;
  private delimiter = ";";
  /** Dónde empieza lo que se ha quedado sin cerrar: se come el resto, así que solo hay uno. */
  unclosed: number | null = null;
  /** Dónde está este texto dentro del archivo. */
  private readonly base: number;

  constructor(text: string, base = 0) {
    this.text = text;
    this.base = base;
  }

  private atDelimiter(at: number): boolean {
    return this.delimiter !== ";" && this.text.startsWith(this.delimiter, at);
  }

  /** `DELIMITER $$`, que es del cliente de MySQL y ocupa su línea. */
  private delimiterLine(start: number): Token | null {
    const found = this.text.indexOf("\n", start);
    const end = found < 0 ? this.text.length : found;
    if (end - start > MAX_KEYWORD + MAX_DELIMITER) return null;
    const line = this.text.slice(start, end).trimEnd();
    if (line.slice(0, 9).toUpperCase() !== "DELIMITER" || !isSpace(line.charCodeAt(9))) return null;
    const written = line.slice(10).trim();
    const isOne = written !== "" && written.length <= MAX_DELIMITER;
    if (!isOne || NOT_A_DELIMITER.test(written)) return null;
    this.delimiter = written;
    return this.token("end", written, start, end);
  }

  /** Los datos de `COPY … FROM stdin` llegan hasta una línea con `\\.` y no son SQL. */
  skipData(): void {
    const end = this.text.indexOf("\n\\.", this.at);
    this.at = end < 0 ? this.text.length : end + 3;
  }

  next(): Token | null {
    this.skip();
    if (this.cut) {
      this.cut = false;
      this.lineStart = true;
      return this.token("end", "", this.at, this.at);
    }
    const { text, at: start } = this;
    if (start >= text.length) return null;
    const code = text.charCodeAt(start);
    const char = text.charAt(start);
    // `| 32` la pasa a minúscula: solo se mira la línea si empieza por `d`.
    if (this.lineStart && (code | 32) === 100) {
      const line = this.delimiterLine(start);
      if (line) return line;
    }
    if (this.atDelimiter(start)) {
      return this.token("end", this.delimiter, start, start + this.delimiter.length);
    }
    if (char === "'") return this.quoted(start, "'", "string");
    if (char === "`") this.escapes = true;
    if (char === '"' || char === "`") return this.quoted(start, char, "name");
    if (char === "[") {
      if (this.arrays === 0 && this.previous !== "ARRAY") return this.bracket(start);
      this.arrays += 1;
    } else if (char === "]" && this.arrays > 0) this.arrays -= 1;
    else if (char === ";") this.arrays = 0;
    if (char === "$") {
      const dollar = this.dollar(start);
      if (dollar) return dollar;
    }
    if (isWordPart(code)) {
      let end = start + 1;
      while (end < text.length && isWordPart(text.charCodeAt(end)) && !this.atDelimiter(end)) {
        end += 1;
      }
      const word = text.slice(start, end);
      const upper = word.length <= MAX_KEYWORD ? word.toUpperCase() : "";
      return this.token("word", word, start, end, upper);
    }
    const end = char === ":" && text.charAt(start + 1) === ":" ? start + 2 : start + 1;
    return this.token("punct", text.slice(start, end), start, end);
  }

  private token(kind: Token["kind"], text: string, start: number, end: number, upper = ""): Token {
    const { lineStart, base } = this;
    const custom = this.delimiter !== ";";
    this.lineStart = false;
    this.at = end;
    this.previous = upper;
    if (kind === "end") this.arrays = 0;
    return { kind, text, upper, start: base + start, end: base + end, lineStart, custom };
  }

  private toLineEnd(): void {
    const end = this.text.indexOf("\n", this.at);
    this.at = end < 0 ? this.text.length : end;
  }

  /** Espacios y comentarios: `--`, `#` de MySQL y `/* … *​/`. */
  private skip(): void {
    const { text } = this;
    while (this.at < text.length) {
      const code = text.charCodeAt(this.at);
      const next = text.charAt(this.at + 1);
      if (code === 10) {
        this.lineStart = true;
        this.at += 1;
      } else if (isSpace(code)) this.at += 1;
      else if (this.atDelimiter(this.at)) return;
      else if (code === 45 && next === "-") {
        if (this.lineStart && marker(text, this.at) === "down") {
          this.skipDown();
          return;
        }
        this.toLineEnd();
      }
      // `#tmp` es una tabla temporal de SQL Server; suelto o al empezar la línea, un comentario.
      else if (code === 35 && (this.lineStart || isSpace(next.charCodeAt(0) || 32))) {
        this.toLineEnd();
      } else if (code === 47 && next === "*") this.comment();
      else return;
    }
  }

  /** Lo que deshace no se aplica: hasta la línea de la siguiente «up», o hasta el final. */
  private skipDown(): void {
    const { text } = this;
    let at = text.indexOf("\n", this.at);
    while (at >= 0) {
      let start = at + 1;
      while (text[start] !== "\n" && isSpace(text.charCodeAt(start))) start += 1;
      if (text.startsWith("--", start) && marker(text, start) === "up") break;
      at = text.indexOf("\n", at + 1);
    }
    this.at = at < 0 ? text.length : at;
    this.cut = true;
  }

  private comment(): void {
    const { text } = this;
    let depth = 1;
    let at = this.at + 2;
    let first = -1;
    while (at < text.length && depth > 0) {
      const char = text.charAt(at);
      if (char === "*" && text.charAt(at + 1) === "/") {
        depth -= 1;
        at += 2;
        if (first < 0) first = at;
      } else if (this.nests && char === "/" && text.charAt(at + 1) === "*") {
        depth += 1;
        at += 2;
      } else {
        if (char === "\n") this.lineStart = true;
        at += 1;
      }
    }
    if (depth > 0 && first < 0) this.unclosed ??= this.base + this.at;
    // Sin cerrar: el primer `*/` manda y no se vuelve a anidar.
    if (depth > 0 && first >= 0) {
      this.nests = false;
      at = first;
    }
    this.at = at;
  }

  private quoted(start: number, quote: string, kind: "string" | "name"): Token {
    const { text } = this;
    const before = text.charAt(start - 1);
    const escapes =
      this.escapes ||
      ((before === "E" || before === "e") && !isWordPart(text.charCodeAt(start - 2)));
    let at = start + 1;
    let doubled = false;
    while (at < text.length) {
      const char = text.charAt(at);
      if (char === "\\" && (kind === "string" || escapes)) {
        // `'C:\'` acaba ahí; `'it\'s'`, no.
        const closes =
          text.charAt(at + 1) === quote && !escapes && !isWordPart(text.charCodeAt(at + 2));
        at += closes ? 1 : 2;
      } else if (char !== quote) at += 1;
      else if (text.charAt(at + 1) === quote) {
        doubled = true;
        at += 2;
      } else break;
    }
    if (at >= text.length) this.unclosed ??= this.base + start;
    const content = text.slice(start + 1, at);
    const clean = doubled ? content.replaceAll(quote + quote, quote) : content;
    return this.token(kind, clean, start, Math.min(at + 1, text.length));
  }

  private findStop(from: number): number {
    if (this.stop < from) {
      let at = from;
      while (at < this.text.length && this.text[at] !== "]" && this.text[at] !== "\n") at += 1;
      this.stop = at;
    }
    return this.stop;
  }

  /** `[3]` o `[1:2]`: un tamaño, no un nombre que empieza por cifra. */
  private isSize(from: number): boolean {
    let at = from;
    while (isDigit(this.text.charCodeAt(at)) || this.text[at] === ":" || this.text[at] === " ") {
      at += 1;
    }
    return this.text[at] === "]";
  }

  /** `[nombre]` de SQL Server. En `int[]`, `int[3]` o `['a']` el corchete es un signo. */
  private bracket(start: number): Token {
    const { text } = this;
    const code = text.charCodeAt(start + 1);
    const next = text.charAt(start + 1);
    const isSign = isSpace(code) || next === "]" || next === "'" || next === "[";
    if (!isSign && !(isDigit(code) && this.isSize(start + 1))) {
      let end = this.findStop(start + 1);
      while (text.charAt(end) === "]" && text.charAt(end + 1) === "]") {
        end = this.findStop(end + 2);
      }
      if (text.charAt(end) === "]" && end - start <= MAX_BRACKET) {
        const name = text.slice(start + 1, end).replaceAll("]]", "]");
        return this.token("name", name, start, end + 1);
      }
    }
    return this.token("punct", "[", start, start + 1);
  }

  /** `$$ … $$` y `$etiqueta$ … $etiqueta$`. */
  private dollar(start: number): Token | null {
    const { text } = this;
    if (isDigit(text.charCodeAt(start + 1))) return null;
    let at = start + 1;
    while (at - start <= MAX_TAG && isTagPart(text.charCodeAt(at))) at += 1;
    if (text.charAt(at) !== "$") return null;
    const tag = text.slice(start, at + 1);
    const found = text.indexOf(tag, at + 1);
    if (found < 0) this.unclosed ??= this.base + start;
    const close = found < 0 ? text.length : found;
    const end = Math.min(close + tag.length, text.length);
    return this.token("string", text.slice(at + 1, close), start, end);
  }
}

/** Las piezas de un texto corto, como el nombre que recibe `sp_rename`. */
export function tokensOf(text: string): Token[] {
  const lexer = new Lexer(text);
  const tokens: Token[] = [];
  for (let token = lexer.next(); token; token = lexer.next()) tokens.push(token);
  return tokens;
}

const TABLE_MODIFIERS = new Set([
  ...["OR", "REPLACE", "GLOBAL", "LOCAL", "TEMP", "TEMPORARY", "UNLOGGED", "EXTERNAL"],
  ...["FOREIGN", "VIRTUAL", "TRANSIENT", "UNIQUE", "CLUSTERED", "NONCLUSTERED"],
  ...["MATERIALIZED", "RECURSIVE"],
]);
/** Dentro de ellas puede haber una sentencia sin `;` delante. */
const WRAPPERS = new Set(["IF", "BEGIN", "ELSE"]);
const INSIDE_WRAPPER = new Set(["CREATE", "ALTER", "DROP", "EXEC", "EXECUTE"]);
/** Las de MySQL entre `ALTER` y `TABLE`. */
export const ALTER_MODIFIERS = new Set(["IGNORE", "ONLINE", "OFFLINE"]);
/** Lo que llevan dentro no son sentencias del esquema. */
const ROUTINES = new Set(["PROCEDURE", "PROC", "FUNCTION", "TRIGGER"]);
/** Dónde está la última línea con `GO`, o -1. */
function lastGo(text: string): number {
  let last = -1;
  let start = 0;
  while (start < text.length) {
    const found = text.indexOf("\n", start);
    const end = found < 0 ? text.length : found;
    // Solo las líneas cortas: así no se recorta una línea enorme.
    if (end - start <= MAX_KEYWORD && text.slice(start, end).trim().toUpperCase() === "GO") {
      last = start;
    }
    start = end + 1;
  }
  return last;
}
/** De una vista o una secuencia solo se lee el nombre: basta con las primeras piezas. */
const MAX_NAMED = 16;
const KEPT_HEADS = new Set(["CREATE", "ALTER", "DROP", "RENAME", "EXEC", "EXECUTE", "DO"]);

/**
 * Qué dice una pieza de si la sentencia es de tablas: `yes`, ya se sabe; `no`; `maybe`, habrá que
 * ver la siguiente; o `name`, crea algo que no es una tabla y solo interesa cómo se llama.
 */
function concerns(head: string, { upper }: Token): "yes" | "no" | "maybe" | "name" {
  if (head === "EXEC" || head === "EXECUTE" || head === "DO") return "yes";
  if (upper === "TABLE" || (head !== "RENAME" && upper === "INDEX")) return "yes";
  if (head === "ALTER" && upper === "TYPE") return "yes";
  if (head === "ALTER" && ALTER_MODIFIERS.has(upper)) return "maybe";
  if (head === "CREATE" && TABLE_MODIFIERS.has(upper)) return "maybe";
  if (head === "CREATE" && (upper === "VIEW" || upper === "SEQUENCE")) return "name";
  if (head === "DROP" && (upper === "SCHEMA" || upper === "DATABASE")) return "yes";
  return head === "DROP" && upper === "TEMPORARY" ? "maybe" : "no";
}

const EXECUTED = new Set(["SP_RENAME", "SP_EXECUTESQL", "SYS"]);

/** Si `token` abre una sentencia nueva aunque la anterior no lleve `;`. */
function startsStatement(head: Token, token: Token, next: Token | null, block: boolean): boolean {
  const { upper, lineStart } = token;
  const wraps = WRAPPERS.has(head.upper) || (block && !KEPT_HEADS.has(head.upper));
  if (wraps && INSIDE_WRAPPER.has(upper)) return true;
  if (!lineStart) return false;
  if (upper === "CREATE") return true;
  // `exec` puede ser una columna: solo corta delante de un procedimiento que se mira o de `(`.
  if (upper === "EXEC" || upper === "EXECUTE") {
    const called = next?.upper ?? "";
    return EXECUTED.has(called) || (next?.kind === "punct" && next.text === "(");
  }
  if (upper === "INSERT") return next?.upper === "INTO";
  if (upper === "ALTER" && ALTER_MODIFIERS.has(next?.upper ?? "")) return true;
  return (upper === "ALTER" || upper === "DROP" || upper === "RENAME") && next?.upper === "TABLE";
}

export interface SplitOptions {
  /** Dónde está el texto dentro del archivo. */
  base?: number;
  /** El cuerpo de un `DO`: cualquier otra sentencia puede llevar una delante sin `;`. */
  block?: boolean;
  /** Algo se ha quedado sin cerrar. */
  unclosed?: (offset: number) => void;
}

/** Las sentencias que pueden tocar las tablas. Cortan `;`, `GO` y el comienzo de otra. */
export function* statements(text: string, options: SplitOptions = {}): Generator<Statement> {
  const { base = 0, block = false, unclosed } = options;
  const lexer = new Lexer(text, base);
  let tokens: Token[] = [];
  let tooLong = false;
  /** Qué se sabe de si es de tablas. Si no lo es, no se guardan más piezas. */
  let about: ReturnType<typeof concerns> = "maybe";
  /** Las piezas vistas, aunque no se guarden. */
  let seen = 0;
  /** `COPY … FROM stdin`: detrás vienen datos. */
  let copies = false;
  /** En un procedimiento de SQL Server: hasta el siguiente `GO` no se corta. */
  let routine = false;
  const finalGo = base + lastGo(text);
  let previous = "";
  let token = lexer.next();

  const take = (): Statement | null => {
    const head = tokens[0];
    const done = head && about !== "no" && KEPT_HEADS.has(head.upper) ? { tokens, tooLong } : null;
    tokens = [];
    tooLong = false;
    about = "maybe";
    seen = 0;
    copies = false;
    routine = false;
    return done;
  };

  while (token) {
    const semicolon = token.kind === "punct" && token.text === ";" && !token.custom;
    const ends = semicolon || token.kind === "end";
    if (ends && copies) lexer.skipData();
    let next = lexer.next();
    const isGo =
      token.upper === "GO" &&
      token.lineStart &&
      (next === null || next.lineStart || isDigit(next.text.charCodeAt(0)));
    if (isGo || token.kind === "end" || (ends && !routine)) {
      const done = take();
      if (done) yield done;
      // La cuenta de `GO 2`.
      if (isGo && next && !next.lineStart) next = lexer.next();
    } else if (routine) {
      // En PostgreSQL el cuerpo es una cadena y la función acaba en su `;`.
      if (token.kind === "string" && previous === "AS") routine = false;
    } else {
      const head = tokens[0];
      // Con `DELIMITER` solo separa el suyo: dentro va el cuerpo de un procedimiento.
      if (head && !token.custom && startsStatement(head, token, next, block)) {
        const done = take();
        if (done) yield done;
      }
      const first = tokens[0];
      seen += 1;
      const starts = first?.upper ?? "";
      copies ||= starts === "COPY" && token.upper === "STDIN";
      // `CREATE OR ALTER PROCEDURE`: la palabra es la cuarta como mucho.
      const isKnown = about === "yes" || about === "name";
      if ((starts === "CREATE" || starts === "ALTER") && !isKnown && seen <= 4) {
        routine = ROUTINES.has(token.upper) && token.start < finalGo;
      }
      if (!first) tokens.push(token);
      else if (about !== "no" && KEPT_HEADS.has(first.upper)) {
        if (about === "maybe") about = concerns(first.upper, token);
        const room = about === "name" ? MAX_NAMED : MAX_TOKENS;
        if (about !== "no" && tokens.length < room) tokens.push(token);
        else if (about !== "no" && about !== "name") tooLong = true;
      }
    }
    previous = token.upper;
    token = next;
  }
  const done = take();
  if (done) yield done;
  if (lexer.unclosed !== null) unclosed?.(lexer.unclosed);
}
