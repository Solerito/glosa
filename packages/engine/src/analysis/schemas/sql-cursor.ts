// Recorre las piezas de una sentencia: palabras clave, nombres, paréntesis, tipos y expresiones. Los
// paréntesis se cuentan, no se baja por ellos con recursión.
import { MAX_NAME } from "./report";
import type { Token } from "./sql-lexer";
import type { Ref } from "./sql-tables";

/** Los esquemas que no hace falta escribir: `public.users` es `users`. */
const DEFAULT_SCHEMAS = new Set(["public", "dbo", "main"]);
/** Con una de estas tras el nombre, la columna no tiene tipo escrito. */
const NO_TYPE = new Set([
  ...["CONSTRAINT", "PRIMARY", "UNIQUE", "NOT", "NULL", "REFERENCES", "CHECK", "DEFAULT"],
  ...["COLLATE", "GENERATED", "AS", "AUTO_INCREMENT", "AUTOINCREMENT", "COMMENT", "IDENTITY"],
  ...["KEY", "ON"],
]);
/** Las que continúan un tipo de varias palabras. */
const TYPE_WORDS = new Set([
  ...["PRECISION", "VARYING", "UNSIGNED", "SIGNED", "ZEROFILL", "WITH", "WITHOUT", "TIME", "ZONE"],
  ...["LOCAL", "ARRAY", "LARGE", "OBJECT", "NATIONAL", "CHARACTER", "CHAR", "VARCHAR", "YEAR"],
  ...["MONTH", "DAY", "HOUR", "MINUTE", "SECOND", "TO"],
]);
/** Las que van delante del tipo al que cambian, como en `UNSIGNED BIG INT`. */
const TYPE_PREFIXES = new Set(["UNSIGNED", "SIGNED", "BIG", "NATIVE", "LONG"]);
/** A las que pueden preceder. */
const BASE_TYPES = new Set([
  ...["BIG", "INT", "INTEGER", "TINYINT", "SMALLINT", "MEDIUMINT", "BIGINT", "INT2", "INT8"],
  ...["DECIMAL", "DEC", "NUMERIC", "FIXED", "FLOAT", "DOUBLE", "REAL", "CHAR", "CHARACTER"],
  ...["VARCHAR", "VARBINARY", "BINARY"],
]);
/** Las que además siguen a `LONG`: `long raw`, `long text`, `long blob`. */
const LONG_TYPES = new Set(["RAW", "TEXT", "BLOB"]);
const OPERATORS = new Set(["+", "-", "*", "/", "%", ".", "|", "<", ">", "=", "!", "&", "^", "~"]);

export const isSign = (token: Token | undefined, sign: string): boolean =>
  token?.kind === "punct" && token.text === sign;

export const isNameToken = (token: Token | undefined): token is Token =>
  token !== undefined &&
  token.text.length > 0 &&
  token.text.length <= MAX_NAME &&
  (token.kind === "name" || (token.kind === "word" && !/^\d/.test(token.text)));

/** Las partes separadas por las comas que no están entre paréntesis ni corchetes. */
export function commaItems(tokens: readonly Token[]): Token[][] {
  const items: Token[][] = [];
  let item: Token[] = [];
  let depth = 0;
  for (const token of tokens) {
    if (isSign(token, "(") || isSign(token, "[")) depth += 1;
    else if (isSign(token, ")") || isSign(token, "]")) depth = Math.max(0, depth - 1);
    else if (depth === 0 && isSign(token, ",")) {
      if (item.length > 0) items.push(item);
      item = [];
      continue;
    }
    item.push(token);
  }
  if (item.length > 0) items.push(item);
  return items;
}

/** El último nombre con su esquema, si no es el de por defecto. */
export function refOf(parts: readonly string[], quoted: boolean): Ref {
  const name = parts.at(-1) ?? "";
  const before = parts.at(-2) ?? "";
  const schema = before === "" || DEFAULT_SCHEMAS.has(before.toLowerCase()) ? null : before;
  return { name: schema === null ? name : `${schema}.${name}`, schema, quoted };
}

export class Cursor {
  private at = 0;
  readonly tokens: readonly Token[];

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  get done(): boolean {
    return this.at >= this.tokens.length;
  }

  peek(offset = 0): Token | undefined {
    return this.tokens[this.at + offset];
  }

  next(): Token | undefined {
    const token = this.tokens[this.at];
    this.at += 1;
    return token;
  }

  rest(): Token[] {
    return this.tokens.slice(this.at);
  }

  is(word: string, offset = 0): boolean {
    const token = this.peek(offset);
    return token?.kind === "word" && token.upper === word;
  }

  sign(sign: string, offset = 0): boolean {
    return isSign(this.peek(offset), sign);
  }

  /** Avanza solo si están todas, seguidas. */
  take(...words: string[]): boolean {
    if (!words.every((word, i) => this.is(word, i))) return false;
    this.at += words.length;
    return true;
  }

  /** Lo de dentro de un paréntesis, o `null` si no lo hay. Sin cerrar, hasta el final. */
  group(): Token[] | null {
    if (!this.sign("(")) return null;
    const start = this.at + 1;
    let depth = 0;
    while (this.at < this.tokens.length) {
      const token = this.next();
      if (isSign(token, "(")) depth += 1;
      else if (isSign(token, ")")) {
        depth -= 1;
        if (depth === 0) return this.tokens.slice(start, this.at - 1);
      }
    }
    return this.tokens.slice(start);
  }

  identifier(): string | null {
    const token = this.peek();
    if (!isNameToken(token)) return null;
    this.at += 1;
    return token.text;
  }

  /** `a`, `a.b` o `a.b.c`; en SQL Server, también `db..c`. */
  parts(): { parts: string[]; quoted: boolean } | null {
    let token = this.peek();
    const first = this.identifier();
    if (first === null) return null;
    const parts = [first];
    while (this.sign(".")) {
      while (this.sign(".")) this.at += 1;
      token = this.peek();
      const part = this.identifier();
      if (part === null) return null;
      parts.push(part);
    }
    return { parts, quoted: token?.kind === "name" };
  }

  tableName(): Ref | null {
    const found = this.parts();
    return found && refOf(found.parts, found.quoted);
  }

  /** El tipo escrito, sin las listas de valores. `""` si no lo hay. */
  type(): { name: string; suffix: string } {
    const none = { name: "", suffix: "" };
    const first = this.peek();
    if (!isNameToken(first) || (first.kind === "word" && NO_TYPE.has(first.upper))) return none;
    const name = this.tableName()?.name ?? "";
    let suffix = "";
    let isPrefixed = first.kind === "word" && TYPE_PREFIXES.has(first.upper);
    while (!this.done) {
      const token = this.peek() as Token;
      if (this.sign("(")) suffix += args(this.group() ?? []);
      else if (this.sign("[")) {
        while (!this.done && !isSign(this.next(), "]"));
        suffix += "[]";
      } else if (
        token.kind === "word" &&
        (this.continuesType(token) ||
          (isPrefixed && BASE_TYPES.has(token.upper)) ||
          (suffix === "" && first.upper === "LONG" && LONG_TYPES.has(token.upper)))
      ) {
        suffix += ` ${token.text}`;
        this.at += 1;
        isPrefixed &&= TYPE_PREFIXES.has(token.upper);
      } else break;
      // Un tipo así de largo no es un tipo.
      if (suffix.length > MAX_NAME) return { name, suffix: "" };
    }
    return { name, suffix };
  }

  private continuesType({ upper }: Token): boolean {
    if (upper === "WITH") return this.is("TIME", 1) || this.is("LOCAL", 1);
    if ((upper === "CHARACTER" || upper === "CHAR") && this.is("SET", 1)) return false;
    return TYPE_WORDS.has(upper);
  }

  /** Salta un valor por defecto, sin guardarlo. */
  expression(): void {
    while (!this.done) {
      while (this.isOperator()) this.at += 1;
      if (this.sign("(")) this.group();
      else if (this.is("CASE")) this.caseBlock();
      else {
        this.at += 1;
        if (this.sign("(")) this.group();
        // `N'…'`, `_utf8mb4'…'`, `INTERVAL '…'`.
        else if (this.peek()?.kind === "string") this.at += 1;
      }
      while (this.sign("::")) {
        this.at += 1;
        this.type();
      }
      while (this.sign("[")) this.brackets();
      if (!this.isOperator()) return;
    }
  }

  /** `CASE … END`, con los que lleve dentro. */
  private caseBlock(): void {
    let depth = 0;
    do {
      if (this.is("CASE")) depth += 1;
      else if (this.is("END")) depth -= 1;
      this.at += 1;
    } while (!this.done && depth > 0);
  }

  /** `[ … ]`, también los de dentro. */
  private brackets(): void {
    let depth = 0;
    do {
      const token = this.next();
      if (isSign(token, "[")) depth += 1;
      else if (isSign(token, "]")) depth -= 1;
    } while (!this.done && depth > 0);
  }

  private isOperator(): boolean {
    const token = this.peek();
    return token?.kind === "punct" && OPERATORS.has(token.text);
  }
}

/** `(10,2)` o `(max)`. Con una cadena dentro son valores, y no se escriben. */
function args(tokens: readonly Token[]): string {
  if (tokens.some(({ kind }) => kind === "string" || kind === "name")) return "";
  let text = "";
  let wasWord = false;
  for (const token of tokens) {
    const isWord = token.kind === "word";
    text += isWord && wasWord ? ` ${token.text}` : token.text;
    wasWord = isWord;
    if (text.length > MAX_NAME) return "";
  }
  return `(${text})`;
}
