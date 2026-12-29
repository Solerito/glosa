// Lee lo que vale un nombre de clave, esté como esté escrito (R1 de la 3.6): textos sueltos, listas
// y objetos, ramas de un condicional, funciones, trozos sumados o unidos y llamadas. No entiende
// ningún lenguaje entero: sigue los signos que comparten los cuatro. Solo avanza, con tope de
// profundidad y de caracteres, y un corchete sin cerrar no se lleva las líneas siguientes.
import { type Finding, isDone, newGroup } from "./finding";
import { accepts, isFragment, type Mode } from "./judge";
import {
  closesOuter,
  finder,
  isQuote,
  type Literal,
  literalAt,
  newWalk,
  quoteAt,
  skipBlank,
  type Walk,
} from "./literals";
import { ENDS_AS_KEY, ENV_READER, isLookupName } from "./names";

/** Un texto fijo del valor. */
export interface Piece {
  start: number;
  end: number;
  text: string;
  mode: Mode;
  /** Delante, en la misma suma, hay algo que no es un texto fijo. */
  gap: boolean;
  /** La suma de la que sale tiene algo que no es un texto fijo. */
  mixed: boolean;
}

/** Los trozos de una misma clave. */
export type Key = Piece[];

interface Item {
  label: string | null;
  keys: Key[];
}

/** Lo que comparten las lecturas de un mismo texto, para que ninguna repita el trabajo de otra. */
export interface Source {
  text: string;
  extended: boolean;
  /** Los caracteres que todavía se pueden volver a leer entre todos los nombres. */
  budget: number;
  /** Hasta dónde ha llegado alguna lectura: lo que hay más allá es nuevo y no se descuenta. */
  covered: number;
  /** Por comilla, el tramo en el que se sabe que no se cierra ninguna. */
  unclosed: Map<string, readonly [number, number]>;
  /** Dónde están el siguiente fin de línea y el siguiente fin de comentario. */
  lineEnd: (from: number) => number;
  commentEnd: (from: number) => number;
  /** Por dónde ya se ha pasado saltando blancos y comentarios. */
  walk: Walk;
  /** Las siguientes comillas de cada clase. */
  quotes: readonly ((from: number) => number)[];
  /** Los textos ya recogidos sin presupuesto (comilla y dónde sigue), para no releerlos. */
  collected: Map<number, number>;
}

/** Lo que unas lecturas repiten de otras no pasa de una vuelta al texto. */
const BUDGET_PER_CHARACTER = 1;
/** Lo mínimo que se mira al volver sobre algo ya leído. */
const MIN_READ = 512;
/** Con el presupuesto gastado, lo que se mira detrás de cada nombre. */
const SPENT_READ = 64;

export const sourceOf = (text: string, extended: boolean): Source => ({
  text,
  extended,
  budget: BUDGET_PER_CHARACTER * text.length + 4_096,
  covered: 0,
  unclosed: new Map(),
  lineEnd: finder(text, "\n"),
  commentEnd: finder(text, "*/"),
  walk: newWalk(),
  quotes: ['"', "'", "`"].map((quote) => finder(text, quote)),
  collected: new Map(),
});

/** Dónde acaba la línea de `at`, sin pasar de `stop`. */
function endOfLine(source: Source, at: number, stop: number): number {
  const newline = source.lineEnd(at);
  return newline < 0 || newline > stop ? stop : newline;
}

/** La cadena cuya comilla está en `at`; `null` si no se cierra. */
function literalFrom(source: Source, at: number, stop: number): Literal | null {
  const { text, extended, unclosed } = source;
  const quote = text.charAt(at);
  // Solo desde la que falló: las de antes, en otra línea, pueden cerrarse (fallo 27 de la 3.9).
  const known = unclosed.get(quote);
  if (known && at >= known[0] && at < known[1]) return null;
  const found = literalAt(text, at, extended, stop);
  if (!found) {
    // Si lo ha cortado el tope de esta lectura, otra puede llegar más lejos.
    const end = endOfLine(source, at, stop);
    if (end < stop || stop === text.length) unclosed.set(quote, [at, end]);
  }
  return found;
}

const MAX_DEPTH = 8;
const MAX_LABEL = 60;

/** Los campos de un objeto que describen la clave en vez de llevarla. Lista cerrada. */
const DESCRIPTIVE = new Set(
  (
    "type label placeholder format name title description hint help helptext message messages " +
    "errormessage errormessages error errors required minlength maxlength min max pattern regex " +
    "validate validation validator validators rules autocomplete inputtype widget kind id testid " +
    "datatestid classname class style arialabel htmlfor component icon color variant env envvar " +
    "envname header headername in location scheme algorithm algorithms alg encoding url uri path " +
    "route field fields column select ref $ref tooltip caption autofocus as role secretid " +
    "secretname region dbcolumn dbtable verbosename relatedname"
  ).split(" "),
);
/** La suma de comprobación de un paquete, como `sha512-…`, en su campo `integrity` (R12 de la 3.6). */
const CHECKSUM = /^sha\d{1,3}-[A-Za-z0-9+/]{20,}={0,2}$/;
const isChecksum = (keys: readonly Key[]): boolean =>
  keys.every((key) => key.every(({ text }) => CHECKSUM.test(text)));
const DEFAULT_LABEL = /^(?:default|defaultvalue|defaultfactory|fallback)$/;
const SILENT_LABEL = /^(?:encoding|algorithm|algorithms|alias)$/;

/** Las funciones que solo envuelven su primer argumento. */
const WRAPPERS = /^(?:str|bytes|String|Secret|SecretStr|SecretBytes|SecureString)$/;
/** Las que descodifican lo que se les escribe: su primer argumento es la clave. */
const DECODERS = /^(?:atob|b64decode|urlsafe_b64decode|b32decode|fromhex|FromBase64String)$/;
const FIELDS = /^(?:Field|field|Query|Header|Form|Cookie|Body)$/;
/** Las que guardan todos sus argumentos. */
const CONTAINERS =
  /^(?:set|frozenset|list|tuple|dict|freeze|of|Set|Map|List|HashSet|Array|Dictionary)$/;
/** Las que leen algo por su nombre: el primer texto es el nombre y los demás, el respaldo. */
const READERS =
  /^(?:getenv|environ|env|config|get|getItem|getattr|setdefault|pop|require|import|ref|has|GetValue|GetSection|GetEnvironmentVariable|GetConnectionString|getElementById|querySelector|querySelectorAll|getByTestId|getByLabelText|getByPlaceholderText|getByRole|getByText|findByTestId|locator)$/;
/**
 * De estas, el nombre es el primer argumento, sea o no un texto: en `get(ENV_VAR, "x")`, lo escrito
 * es el respaldo. De `getattr`, los dos primeros. De las demás, el primer texto.
 */
const NAMED_FIRST =
  /^(?:getenv|environ|env|str|config|get|getItem|setdefault|pop|GetValue|GetEnvironmentVariable|GetConnectionString)$/;
/** Lo que envuelve a un tipo anotado. */
const ANNOTATED = /(?:^|\.)Annotated$/;
/** Cuánto se mira dentro de unos corchetes para saber si hay un tipo anotado. */
const ANNOTATED_REACH = 200;
const JOINERS = /^(?:join|Join|concat|Concat)$/;

const WORD = /[A-Za-z_$][\w$]*/y;
const NUMBER = /\d[\w.]*/y;
// El `ref` de Vue puede llevar su tipo, `ref<string | null>("…")`: va con él.
const UNARY =
  /(?:!(?!=)|\.\.\.|[-+*&~]{1,3}(?![=/])|ref<[\w.?, [\]<>|]{0,80}>(?=\()|(?:await|async|not|ref|yield|typeof)(?![\w$]))/y;
/**
 * Al principio de una línea dentro de un corchete puede ir la marca de un comentario. Se salta si
 * lo que sigue parece parte del valor, como en una lista escrita dentro de un comentario; si no, la
 * línea entera es un comentario.
 */
const LEADER =
  /[ \t]{0,200}(?:(?:\/{2,6}|#{1,6}|\*(?!\/)|>>>|\.\.\.)(?=[ \t]{0,40}(?:[\]["'`(){},]|[rRbBuU]{1,2}["']|[\w$]{1,60}[ \t]{0,4}(?:=|:(?![ \t]*(?:\r|\n|$))))))?/y;
/** Con esto, la línea siguiente sigue siendo el mismo valor. */
const CONTINUES =
  /(?:\+(?![+=])|\?(?![?.=])|:(?!:)|\.(?=[A-Za-z_])|\|\||\?\?|&&|(?:if|else|or|and)\b)/y;
/** Una tira sin nada que pueda abrir, cerrar o separar algo: se salta de una vez. */
const PLAIN = /[^"'`()[\]{}\\\n/#,;]+/y;
const WORD_CHAR = /\w/;
const QUOTE_LETTER = /[rRbBuUfF]/;
/**
 * Delante de una comilla que abre una cadena no va una palabra, salvo su letra. Sin cortar el texto:
 * se pregunta por cada comilla de uno enorme.
 */
function opensAt(text: string, at: number): boolean {
  for (let back = at - 1; back >= at - 3; back -= 1) {
    const char = text.charAt(back);
    if (back < 0 || !WORD_CHAR.test(char)) return true;
    if (!QUOTE_LETTER.test(char)) return false;
  }
  return false;
}
/** El `:` que convierte lo anterior en el nombre de un campo. */
const FIELD_SIGN = /[ \t]{0,20}:/y;
/** Detrás de esto, al final de una línea, el valor sigue en la siguiente. */
const UNFINISHED = /[+\-*%|&?:=(,<>]/;
/** Lo que separa un respaldo de lo anterior: cada lado es una clave. */
const ALTERNATIVE = /(?:\|\|(?!=)|\?\?(?!=)|&&(?!=)|(?:or|and)(?![\w$]))/y;
/** Lo que acaba el valor (R13: cualquier otro signo se consume y se sigue leyendo). */
const TERMINATOR = /[,;)\]}]|:(?![:=])|<\/|\*\//y;
/** Lo que se compara no es lo que vale. */
const COMPARISON =
  /(?:===|!==|==|!=|<=>|<=|>=|<(?![<=/])|>(?![>=])|(?:instanceof|is[ \t]+not|is|not[ \t]+in|in)(?![\w$]))/y;
/** Cualquier otro signo. Con `//` empieza un comentario. */
const SIGN = /(?:>>>=?|<<=?|>>=?|\*\*=?|&&=|\|\|=|\?\?=|->|::|:=|\/(?!\/)=?|[-+*%^&|~!@.]=?)/y;
const GENERIC = /<(?:[\w.?, [\]<>]|(?<!\|)\|(?!\|)){0,80}>(?=[ \t\r\n]{0,40}[({[])/y;
const CAST = /[ \t]{0,10}(?:const|[A-Za-z_$][\w.$]{0,60}(?:<[^<>\n]{0,60}>)?(?:\[\]){0,4})/y;
const UNION = /[ \t]{0,10}(?:["'`(]|(?:null|undefined|string|number)\b)/y;

const matches = (pattern: RegExp, text: string, at: number): string | null => {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? null;
};

/** Una suma que se va formando, y las alternativas que ya están cerradas. */
class Chain {
  private readonly done: Key[] = [];
  private current: Key = [];
  private gap = false;
  private mixed = false;

  /** Otro sumando. */
  add(keys: readonly Key[]): void {
    if (keys.length === 0) {
      this.gap = true;
      this.mixed = true;
      return;
    }
    for (const [index, key] of keys.entries()) {
      if (index > 0) this.close();
      if (index === 0 && this.gap && key[0]) key[0].gap = true;
      for (const piece of key) this.current.push(piece);
    }
    this.gap = false;
  }

  /** No ha salido ningún texto: lo leído eran nombres. */
  get isBare(): boolean {
    return this.done.length === 0 && this.current.length === 0;
  }

  /** Lo que sigue es otra clave: un respaldo. */
  close(): void {
    if (this.current.length > 0) {
      if (this.mixed) for (const piece of this.current) piece.mixed = true;
      this.done.push(this.current);
    }
    this.current = [];
    this.gap = false;
    this.mixed = false;
  }

  keys(): Key[] {
    this.close();
    return this.done;
  }
}

/** Sin añadir de golpe: miles de textos no caben en la pila. */
function append<T>(into: T[], from: readonly T[]): T[] {
  for (const each of from) into.push(each);
  return into;
}

const isLookup = (keys: readonly Key[]): boolean =>
  keys.every((key) => isLookupName(key.map(({ text }) => text).join("")));

const keysOf = (items: readonly Item[]): Key[] => {
  const keys: Key[] = [];
  for (const item of items) append(keys, item.keys);
  return keys;
};

const inMode = (keys: Key[], mode: Mode, only?: Mode): Key[] => {
  for (const key of keys) {
    for (const piece of key) if (!only || piece.mode === only) piece.mode = mode;
  }
  return keys;
};

/** Todos los trozos como una sola clave, sin los separadores. */
function joined(keys: Key[]): Key[] {
  const all: Key = [];
  for (const key of keys) {
    for (const piece of key) {
      if (!/[A-Za-z0-9]/.test(piece.text)) continue;
      piece.gap = false;
      all.push(piece);
    }
  }
  return all.length > 0 ? [all] : [];
}

export class ValueReader {
  at: number;
  /** No se ha podido leer entero: un corchete sin cerrar o un tope. */
  isBroken = false;
  /** La comilla del último texto leído, si es lo último que se ha leído. */
  private lastQuote = "";
  private readonly source: Source;
  private readonly text: string;
  private readonly from: number;
  /** La comilla de la cadena en la que está el nombre: la cierra, no abre otra. */
  private readonly enclosing: string | null;
  private readonly stop: number;
  /** Volver sobre lo leído con el presupuesto gastado: solo pasa con un texto hostil. */
  private readonly isSpent: boolean;
  /**
   * Los textos recogidos por debajo del tope de niveles. No suben con el valor: se juzgan como
   * elementos de lista, sin que cada nivel los vuelva a copiar.
   */
  private readonly beyond: Key[] = [];

  constructor(source: Source, at: number, enclosing: string | null) {
    this.source = source;
    this.text = source.text;
    this.from = at;
    this.at = at;
    this.enclosing = enclosing;
    const { length } = source.text;
    // Lo nuevo se lee entero; volver a leer, solo lo que quede de presupuesto.
    const isNew = at >= source.covered;
    this.isSpent = !isNew && source.budget <= 0;
    const reread = this.isSpent ? SPENT_READ : Math.max(MIN_READ, source.budget);
    this.stop = isNew ? length : Math.min(length, at + reread);
  }

  /**
   * Las claves del valor que empieza aquí. De uno que no se ha podido leer entero solo quedan las
   * de su primera línea.
   */
  private finish(keys: Key[]): Key[] {
    const { source } = this;
    source.budget -= Math.max(0, Math.min(this.at, source.covered) - this.from);
    source.covered = Math.max(source.covered, this.at);
    return this.firstLine(keys);
  }

  private firstLine(keys: Key[]): Key[] {
    // Sin claves no hay nada que recortar.
    if (!this.isBroken || keys.length === 0) return keys;
    const limit = endOfLine(this.source, this.from, this.stop);
    return keys.map((key) => key.filter((piece) => piece.start < limit)).filter((key) => key[0]);
  }

  private get isNearQuote(): boolean {
    // Sin `some`: se pregunta por cada nombre y la función que pide sería una nueva cada vez.
    for (const next of this.source.quotes) {
      const quote = next(this.from);
      // Con el presupuesto gastado, la comilla tiene que estar cerca.
      if (quote >= 0 && quote < this.stop) return true;
    }
    return false;
  }

  /** Sin una comilla a su alcance no hay nada que tapar, y no se lee. */
  value(): Key[] {
    if (!this.isNearQuote) return [];
    // Sin presupuesto no se entiende el valor: se recogen sus textos (R13).
    if (this.isSpent) return this.firstLine(this.collect(true, false));
    return this.finish(append(this.expression(0, false), this.beyond));
  }

  /** Solo el operando de aquí, sin lo que se le sume o lo siga: lo que se compara. */
  single(): Key[] {
    return this.added(() => this.operand(0, false));
  }

  /** Lo que sigue a un operando ya leído: su respaldo o sus ramas. */
  rest(): Key[] {
    return this.added(() => this.expression(0, false, false));
  }

  /** Un argumento de una llamada: acaba en su coma o en el paréntesis. */
  argument(): Key[] {
    return this.added(() => this.expression(0, true));
  }

  /** Para las formas que solo añaden: sin presupuesto, no vuelven a leer. */
  private added(read: () => Key[]): Key[] {
    if (this.isSpent || !this.isNearQuote) return [];
    return this.finish(append(read(), this.beyond));
  }

  private get isOver(): boolean {
    return this.at >= this.stop;
  }

  private char(offset = 0): string {
    return this.text.charAt(this.at + offset);
  }

  private take(pattern: RegExp): string | null {
    const found = matches(pattern, this.text, this.at);
    if (found !== null) this.at += found.length;
    return found;
  }

  /** Como `take`, cuando no se mira lo hallado: sin crear su texto. */
  private skip(pattern: RegExp): boolean {
    pattern.lastIndex = this.at;
    if (!pattern.test(this.text)) return false;
    this.at = pattern.lastIndex;
    return true;
  }

  private word(word: string): boolean {
    if (!this.text.startsWith(word, this.at)) return false;
    return !/[\w$]/.test(this.char(word.length)) && !/[\w$.]/.test(this.char(-1));
  }

  /** Salta blancos y comentarios; dentro de un corchete, también líneas. */
  private blank(multiline: boolean): void {
    const { commentEnd, lineEnd, walk } = this.source;
    const { stop } = this;
    this.at = skipBlank(this.text, this.at, {
      lines: multiline,
      stop,
      commentEnd,
      lineEnd,
      leader: LEADER,
      walk,
    });
  }

  /** La cadena que empieza aquí; `null` si no hay ninguna, o si es la que cierra la de fuera. */
  private literal(): Literal | "unclosed" | null {
    const quote = quoteAt(this.text, this.at, this.source.extended);
    if (quote < 0 || this.closes(quote)) return null;
    const found = literalFrom(this.source, quote, this.stop);
    if (!found) {
      this.at = quote + 1;
      return "unclosed";
    }
    this.at = found.next;
    return found;
  }

  private closes(quote: number): boolean {
    return this.text.charAt(quote) === this.enclosing && closesOuter(this.text, quote);
  }

  private skipLiteral(): void {
    this.at = literalFrom(this.source, this.at, this.stop)?.next ?? this.at + 1;
  }

  /** Lo último escrito antes de `at`, sin contar los blancos. */
  private before(at: number): number {
    let back = at - 1;
    while (back > this.from && /[ \t\r]/.test(this.text.charAt(back))) back -= 1;
    return back;
  }

  /**
   * Un texto de lo que se salta, juzgado como un elemento de lista. Ni el nombre de un campo ni lo
   * que se compara son un valor.
   */
  private collectLiteral(keys: Key[]): void {
    const quote = this.at;
    const seen = this.isSpent ? this.source.collected.get(quote) : undefined;
    if (seen !== undefined) {
      this.at = seen;
      return;
    }
    const found = literalFrom(this.source, quote, this.stop);
    if (!found) {
      this.at += 1;
      return;
    }
    this.at = found.next;
    if (this.isSpent) this.source.collected.set(quote, found.next);
    const { start, end, fixed: text } = found;
    const sign = this.before(quote);
    const isCompared = this.text.charAt(sign) === "=" && /[=!]/.test(this.text.charAt(sign - 1));
    FIELD_SIGN.lastIndex = found.next;
    const before = this.text.charAt(sign);
    const isField = (before === "{" || before === ",") && FIELD_SIGN.test(this.text);
    if (end <= start || isCompared || isField) return;
    keys.push([{ start, end, text, mode: "item", gap: false, mixed: false }]);
  }

  /**
   * Salta lo que no se entiende, hasta el cierre de este nivel o, fuera de un corchete, el final del
   * valor, y devuelve sus textos: ante la duda, se tapan (R13).
   */
  private collect(stopsAtComma: boolean, inside: boolean): Key[] {
    const keys: Key[] = [];
    let depth = 0;
    while (!this.isOver) {
      if (this.skip(PLAIN)) continue;
      const char = this.char();
      if (depth === 0 && (char === ")" || char === "]" || char === "}")) return keys;
      if (depth === 0 && stopsAtComma && (char === "," || char === ";")) return keys;
      // `don't` y `12"` no abren una cadena; `b"…"`, sí.
      if (isQuote(char) && opensAt(this.text, this.at)) {
        if (this.closes(this.at)) return keys;
        this.collectLiteral(keys);
        continue;
      }
      if (char === "(" || char === "[" || char === "{") depth += 1;
      else if (char === ")" || char === "]" || char === "}") depth -= 1;
      else if (char === "\\") this.at += 1;
      else if (char === "\n" && depth === 0 && !inside) {
        const unfinished = UNFINISHED.test(this.text.charAt(this.before(this.at)));
        const back = this.at;
        this.blank(true);
        if (unfinished || matches(CONTINUES, this.text, this.at) !== null) continue;
        this.at = back;
        return keys;
      } else if (char === "/" || char === "#" || char === "\n") {
        const from = this.at;
        this.blank(true);
        if (this.at > from) continue;
      }
      this.at += 1;
    }
    this.isBroken = true;
    return keys;
  }

  private skipIndex(): void {
    this.at += 1;
    this.collect(false, true);
    this.at += 1;
  }

  /** Los elementos de lo que se abre aquí. */
  private elements(close: string, depth: number): Item[] {
    this.at += 1;
    const items: Item[] = [];
    while (true) {
      this.blank(true);
      if (this.isOver) break;
      const char = this.char();
      if (char === close) {
        this.at += 1;
        return items;
      }
      if (char === "," || char === ";") {
        this.at += 1;
        continue;
      }
      if (char === ")" || char === "]" || char === "}") break;
      const start = this.at;
      const keys = this.expression(depth + 1, true);
      this.blank(true);
      const sign = this.char();
      const next = this.char(1);
      if ((sign === ":" && next !== ":") || (sign === "=" && next !== "=" && next !== ">")) {
        const label = this.labelOf(start, this.at);
        this.at += 1;
        this.blank(true);
        const value = this.expression(depth + 1, true);
        if (!DESCRIPTIVE.has(label) && !(label === "integrity" && isChecksum(value))) {
          items.push({ label, keys: value });
        }
        this.blank(true);
      } else items.push({ label: null, keys });
      if (this.char() !== close && this.char() !== ",") this.collect(true, true);
      if (this.at === start) this.at += 1;
    }
    this.isBroken = true;
    return items;
  }

  private labelOf(from: number, to: number): string {
    return this.text
      .slice(from, Math.min(to, from + MAX_LABEL))
      .toLowerCase()
      .replace(/[^a-z0-9$]/g, "");
  }

  /** Lo que devuelve un bloque: solo cuenta lo que sigue a `return`. */
  private block(depth: number): Key[] {
    this.at += 1;
    const keys: Key[] = [];
    let open = 0;
    while (true) {
      this.blank(true);
      if (this.isOver) break;
      const char = this.char();
      if (char === "}" && open === 0) {
        this.at += 1;
        return keys;
      }
      if (this.word("return")) {
        this.at += 6;
        this.blank(false);
        append(keys, this.expression(depth + 1, false));
      } else if (isQuote(char) && !/\w/.test(this.char(-1))) {
        this.skipLiteral();
      } else if (this.take(WORD) === null) {
        if (char === "(" || char === "[" || char === "{") open += 1;
        else if (char === ")" || char === "]" || char === "}") open -= 1;
        this.at += 1;
      }
    }
    this.isBroken = true;
    return keys;
  }

  /** El cuerpo de una función. Con parámetros es un validador: una palabra suelta es su mensaje. */
  private body(depth: number, hasParameters: boolean, inside: boolean): Key[] {
    this.blank(true);
    const keys = this.char() === "{" ? this.block(depth) : this.expression(depth + 1, inside);
    return hasParameters ? inMode(keys, "word") : keys;
  }

  private lambda(depth: number, inside: boolean): Key[] {
    this.at += "lambda".length;
    const defaults: Key[] = [];
    let hasParameters = false;
    while (!this.isOver) {
      this.blank(inside);
      const char = this.char();
      if (char === ":" || char === "\n") break;
      hasParameters = true;
      if (char === "=") {
        this.at += 1;
        this.blank(inside);
        append(defaults, this.expression(depth + 1, inside));
      } else if (char === "(" || char === "[" || char === "{") this.skipIndex();
      else if (this.take(WORD) === null) this.at += 1;
    }
    if (this.char() !== ":") return defaults;
    this.at += 1;
    return append(defaults, this.body(depth, hasParameters, inside));
  }

  /** `new Tipo(…) { … }`, `new[] { … }` y `new() { … }`. */
  private creation(depth: number): Key[] {
    this.at += "new".length;
    this.blank(true);
    let type = "";
    for (let part = this.take(WORD); part !== null; part = this.take(WORD)) {
      type = part;
      if (this.char() === ".") this.at += 1;
      else break;
    }
    this.take(GENERIC);
    while (this.char() === "[" && this.char(1) === "]") this.at += 2;
    this.blank(true);
    const keys: Key[] = [];
    if (this.char() === "(") {
      const found = keysOf(this.elements(")", depth));
      append(keys, CONTAINERS.test(type) ? found : inMode(found, "call"));
      this.blank(true);
    }
    const open = this.char();
    if (open === "{" || open === "[") {
      append(
        keys,
        inMode(keysOf(this.elements(open === "{" ? "}" : "]", depth)), "item", "direct"),
      );
    }
    return keys;
  }

  /**
   * Añade a `receiver` lo que aporta la llamada, sin copiarlo: en `a().b().c()…` copiar en cada
   * paso es cuadrático. Devuelve si al final hay que unir los trozos.
   */
  private call(name: string, receiver: Key[], depth: number, isTyped = false): boolean {
    const items = this.elements(")", depth);
    const last = name.slice(name.lastIndexOf(".") + 1);
    const owner = name.slice(0, Math.max(0, name.lastIndexOf(".")));
    const positional = items.filter((item) => item.label === null);
    const defaults = keysOf(
      items.filter((item) => item.label !== null && DEFAULT_LABEL.test(item.label)),
    );
    if (JOINERS.test(last) && !/path$/i.test(owner)) {
      append(receiver, keysOf(items));
      return true;
    }
    const arguments_: Key[] = [];
    if (/(?:^|\.)env\.str$/.test(name)) {
      append(arguments_, this.fallbacks(name, items, defaults));
    } else if (
      WRAPPERS.test(last) ||
      FIELDS.test(last) ||
      DECODERS.test(last) ||
      name === "Buffer.from"
    ) {
      append(arguments_, positional[0]?.keys ?? []);
      append(arguments_, defaults);
    } else if (CONTAINERS.test(last)) append(arguments_, inMode(keysOf(items), "item", "direct"));
    else if (READERS.test(last)) {
      append(arguments_, this.fallbacks(name, items, defaults, isTyped));
    } else if (last === "default") append(arguments_, keysOf(items));
    else {
      for (const item of items) {
        if (item.label !== null && SILENT_LABEL.test(item.label)) continue;
        const isDefault = item.label !== null && DEFAULT_LABEL.test(item.label);
        append(arguments_, isDefault ? item.keys : inMode(item.keys, "call"));
      }
    }
    append(receiver, arguments_);
    return false;
  }

  /** De una lectura por nombre, todo menos el nombre. */
  private fallbacks(
    called: string,
    items: readonly Item[],
    defaults: readonly Key[],
    isTyped = false,
  ): Key[] {
    const reader = called.slice(called.lastIndexOf(".") + 1);
    // Solo en `get(sección, "nombre")` puede no ser el respaldo lo que sigue al nombre: con un tipo,
    // en `GetValue` o `setdefault` lo es siempre, y en una variable de entorno también.
    const isOption = reader === "get" && !isTyped && !ENV_READER.test(called);
    const keys: Key[] = [];
    let names = reader === "getattr" ? 2 : NAMED_FIRST.test(reader) ? 1 : 0;
    let named = names > 0;
    let isWritten = false;
    for (const item of items) {
      if (item.label !== null) continue;
      // Hasta la 3.9, el primer texto era el nombre: si además lo parece, no es un respaldo.
      const isFirst = !isWritten && item.keys.length > 0;
      isWritten ||= item.keys.length > 0;
      if (names > 0) names -= 1;
      else if (!named && item.keys.length > 0) named = true;
      else if (!(isFirst && isOption && isLookup(item.keys))) append(keys, item.keys);
    }
    return append(keys, defaults);
  }

  /**
   * Los corchetes de detrás de un nombre. En `Annotated[str, Field("x")]`, lo que sigue al tipo es
   * parte del valor; en los demás, un índice.
   */
  private subscript(name: string, keys: Key[], depth: number): void {
    const isAnnotated = ANNOTATED.test(name);
    const inside = this.text.slice(this.at, this.at + ANNOTATED_REACH);
    if (depth >= MAX_DEPTH || !(isAnnotated || inside.includes("Annotated["))) {
      this.skipIndex();
      return;
    }
    const items = this.elements("]", depth + 1);
    append(keys, keysOf(isAnnotated ? items.slice(1) : items));
  }

  /** Lo que sigue a un operando: campos, llamadas, índices y conversiones de tipo. */
  private postfix(keys: Key[], written: string, depth: number, inside: boolean): Key[] {
    let name = written;
    let joins = false;
    let isTyped = false;
    const done = () => (joins ? joined(keys) : keys);
    while (!this.isOver) {
      const back = this.at;
      this.blank(inside);
      if (!inside && this.char() === "\n") {
        this.blank(true);
        if (this.char() !== "." || !/[A-Za-z_]/.test(this.char(1))) {
          this.at = back;
          return done();
        }
      }
      const isAttached = this.at === back;
      const char = this.char();
      const dots = char === "." ? 1 : char === "?" && this.char(1) === "." ? 2 : 0;
      if (dots > 0 && this.char(dots) !== ".") {
        this.at += dots;
        const member = this.take(WORD);
        // Solo importa el final: entero, en una cadena de llamadas crece sin parar.
        if (member !== null) name = `${name}.${member}`.slice(-MAX_LABEL);
      } else if (char === "<" && isAttached && this.skip(GENERIC)) {
        isTyped = true;
      } else if (char === "(" && isAttached) {
        joins = this.call(name, keys, depth, isTyped) || joins;
        isTyped = false;
        name = `${name}()`.slice(-MAX_LABEL);
        this.lastQuote = "";
      } else if (char === "[" && isAttached) this.subscript(name, keys, depth);
      else if (char === "!" && this.char(1) !== "=") this.at += 1;
      else if (this.word("as") || this.word("satisfies")) {
        this.at += this.word("as") ? 2 : 9;
        this.take(CAST);
      } else if (this.word("switch")) {
        this.at += 6;
        this.blank(true);
        // Cada rama se juzga como lo que vale, no como lo que devuelve una función.
        if (this.char() === "{") return inMode(keysOf(this.elements("}", depth)), "item", "word");
      } else {
        this.at = back;
        return done();
      }
    }
    return done();
  }

  private collection(close: string, depth: number, inside: boolean): Key[] {
    const items = this.elements(close, depth);
    const keys = keysOf(items);
    // `("a")` es el mismo texto; con varios elementos es una tupla.
    if (close !== ")" || items.length > 1) inMode(keys, "item", "direct");
    return this.postfix(keys, "", depth, inside);
  }

  private operand(depth: number, inside: boolean): Key[] {
    this.lastQuote = "";
    while (this.skip(UNARY)) this.blank(inside);
    if (this.isOver) return [];
    const found = this.literal();
    if (found === "unclosed") return [];
    if (found) {
      const { start, end, fixed, quote } = found;
      this.lastQuote = quote;
      const piece: Piece = { start, end, text: fixed, mode: "direct", gap: false, mixed: false };
      return this.postfix(end > start ? [[piece]] : [], "", depth, inside);
    }
    const char = this.char();
    if (char === "(") {
      const from = this.at;
      const keys = this.collection(")", depth, inside);
      const after = this.at;
      this.blank(inside);
      if (this.text.startsWith("=>", this.at)) {
        this.at += 2;
        const hasParameters = !/^\([ \t\r\n]{0,40}\)/.test(this.text.slice(from, from + 44));
        return this.body(depth, hasParameters, inside);
      }
      this.at = after;
      return keys;
    }
    if (char === "[") return this.collection("]", depth, inside);
    if (char === "{") return this.collection("}", depth, inside);
    if (this.word("lambda")) return this.lambda(depth, inside);
    if (this.word("new")) return this.postfix(this.creation(depth), "new", depth, inside);
    if (this.word("function")) {
      this.at += "function".length;
      this.blank(true);
      this.take(WORD);
      this.blank(true);
      const hasParameters = !/^\([ \t\r\n]{0,40}\)/.test(this.text.slice(this.at, this.at + 44));
      if (this.char() === "(") this.skipIndex();
      // Un tipo escrito entre los parámetros y el cuerpo.
      while (!this.isOver && this.char() !== "{" && this.char() !== "\n") this.at += 1;
      return this.body(depth, hasParameters, inside);
    }
    const name = this.take(WORD);
    if (name !== null) return this.postfix([], name, depth, inside);
    this.take(NUMBER);
    return [];
  }

  /** Fuera de un corchete, una línea nueva solo sigue el valor si empieza por un operador. */
  private continues(inside: boolean): boolean {
    this.blank(inside);
    if (inside || this.char() !== "\n") return !this.isOver;
    const back = this.at;
    this.blank(true);
    if (matches(CONTINUES, this.text, this.at) !== null) return true;
    this.at = back;
    return false;
  }

  /** Lo que sigue a un signo; si no hay nada que leer, no cuenta. */
  private addOperand(chain: Chain, depth: number, inside: boolean): void {
    this.blank(true);
    const from = this.at;
    const keys = this.operand(depth, inside);
    if (this.at > from) chain.add(keys);
  }

  /**
   * Un valor entero: cada elemento es una clave. Acaba en lo que separa (`, ; ) ] } :` o `</`) o al
   * final de la línea; cualquier otro signo se consume con lo que le sigue, porque ante la duda se
   * tapa (R13).
   */
  expression(depth: number, inside: boolean, hasFirst = true): Key[] {
    if (depth > MAX_DEPTH) {
      append(this.beyond, this.collect(true, inside));
      return [];
    }
    const chain = new Chain();
    if (hasFirst) chain.add(this.operand(depth, inside));
    while (true) {
      const back = this.at;
      if (!this.continues(inside)) break;
      const char = this.char();
      const next = this.char(1);
      // Dos textos seguidos son uno. Un acento grave no: cierra lo que envuelve al valor.
      const quote = quoteAt(this.text, this.at, this.source.extended);
      const opening = this.text.charAt(quote);
      const isAdjacent =
        (this.lastQuote === '"' || this.lastQuote === "'") &&
        (opening === '"' || opening === "'") &&
        !this.closes(quote);
      if (isAdjacent) {
        chain.add(this.operand(depth, inside));
      } else if (char === "+" && next !== "+" && next !== "=") {
        this.at += 1;
        this.addOperand(chain, depth, inside);
      } else if (this.skip(ALTERNATIVE)) {
        chain.close();
        this.addOperand(chain, depth, inside);
      } else if (this.skip(COMPARISON)) {
        this.blank(true);
        this.operand(depth, inside);
      } else if (char === "?" && next !== "." && next !== "?") {
        return this.ternary(chain, depth, inside);
      } else if (this.word("if")) {
        // `a if condición else b`: la condición no es un valor.
        this.at += 2;
        this.blank(true);
        this.expression(depth + 1, inside);
        if (!this.continues(inside) || !this.word("else")) break;
        this.at += 4;
        this.blank(true);
        return append(chain.keys(), this.expression(depth + 1, inside));
      } else if (char === "=" && next === ">") {
        // Lo leído eran los parámetros, o el patrón de un `switch`.
        this.at += 2;
        return this.body(depth, chain.isBare, inside);
      } else if (char === "=") {
        // Dentro de un corchete, lo de antes era el nombre de un campo. Si es el de una clave, ya
        // se lee por sí mismo: seguir aquí recorrería la misma línea una vez por cada nombre.
        const name = this.text.slice(Math.max(0, back - MAX_LABEL), back);
        if (inside || ENDS_AS_KEY.test(name)) {
          this.at = back;
          break;
        }
        this.at += 1;
        chain.close();
        this.addOperand(chain, depth, inside);
      } else if (char === "|" && matches(UNION, this.text, this.at + 1) !== null) {
        // `"a" | "b"` es un tipo, no un valor.
        return [];
      } else if (matches(TERMINATOR, this.text, this.at) === null && this.take(SIGN) !== null) {
        this.addOperand(chain, depth, inside);
      } else {
        this.at = back;
        break;
      }
    }
    return chain.keys();
  }

  private ternary(chain: Chain, depth: number, inside: boolean): Key[] {
    this.at += 1;
    this.blank(true);
    const yes = this.expression(depth + 1, inside);
    const back = this.at;
    // Sin los dos puntos no era un condicional: una pregunta en un comentario.
    this.blank(true);
    if (this.char() !== ":") {
      this.at = back;
      return append(chain.keys(), yes);
    }
    this.at += 1;
    this.blank(true);
    return append(yes, this.expression(depth + 1, inside));
  }

  /** Lo que hay dentro del corchete que se abre aquí, elemento a elemento, sin nombres. */
  arguments(close: string): Key[][] {
    if (this.isSpent) return [];
    const items = this.elements(close, 0);
    this.finish([]);
    const keys = items.map((item) => (item.label === null ? item.keys : []));
    // Lo de más allá del tope, si lo hay, va con la contraseña, que es el segundo.
    const password = keys[1];
    if (password) append(password, this.beyond);
    return keys;
  }
}

/** Cuánto exige cada forma de juzgar. */
const STRICTNESS: Record<Mode, number> = { direct: 0, item: 1, word: 2, token: 3, call: 4 };
const strictest = (pieces: readonly Piece[], override: Mode | undefined): Mode => {
  let mode: Mode = override ?? "direct";
  for (const piece of pieces) if (STRICTNESS[piece.mode] > STRICTNESS[mode]) mode = piece.mode;
  return mode;
};

/** Los trozos seguidos de una clave: entre dos puede haber una variable. */
function runsOf(key: Key): Key[] {
  const runs: Key[] = [];
  for (const piece of key) {
    const last = runs.at(-1);
    if (last && !piece.gap) last.push(piece);
    else runs.push([piece]);
  }
  return runs;
}

/** Los trozos de una clave que hay que tapar; con `isPassword`, los de tras una contraseña. */
function takenOf(
  key: Key,
  override: Mode | undefined,
  isExcluded: (value: string) => boolean,
  isPassword: boolean,
): Piece[] {
  const taken: Piece[] = [];
  // Casi todas las claves son de un solo trozo, y en un texto enorme son miles.
  const [first] = key;
  if (key.length === 1 && first) {
    const { text, mixed } = first;
    if (isDone(text) || (mixed && isFragment(text))) return taken;
    const mode = strictest(key, override);
    if (!isExcluded(text) && accepts(text, mode, isPassword)) taken.push(first);
    return taken;
  }
  for (const run of runsOf(key)) {
    const pieces = run.filter((piece) => !isDone(piece.text));
    const whole = pieces.map((piece) => piece.text).join("");
    const mode = strictest(pieces, override);
    if (pieces.length > 1 && !isExcluded(whole) && accepts(whole, mode, isPassword)) {
      append(taken, pieces);
      continue;
    }
    for (const piece of pieces) {
      const { text, mixed } = piece;
      if (mixed && isFragment(text)) continue;
      const own = strictest([piece], override);
      if (!isExcluded(text) && accepts(text, own, isPassword)) taken.push(piece);
    }
  }
  return taken;
}

/** `pass`, `secret` o `token`, aunque lleven `_` o `-` en medio. */
const RELAXED =
  /p[_-]*a[_-]*s[_-]*s|s[_-]*e[_-]*c[_-]*r[_-]*e[_-]*t|t[_-]*o[_-]*k[_-]*e[_-]*n|^my/i;
const mayBeRelaxed = (key: Key): boolean =>
  RELAXED.test(key.length === 1 ? (key[0] as Piece).text : key.map((piece) => piece.text).join(""));

/**
 * De cada clave, los trozos que hay que tapar. Los seguidos se juzgan juntos, que es como se leen
 * al ejecutar, y todos los de una clave cuentan como una.
 */
export function findKeys(
  keys: readonly Key[],
  found: Finding[],
  override?: Mode,
  isExcluded: (value: string) => boolean = () => false,
  isPassword = false,
): void {
  for (const key of keys) {
    const taken = takenOf(key, override, isExcluded, false);
    let added: Piece[] = [];
    // Juzgar otra vez se nota en un texto enorme: solo cambia algo si queda algo por tapar y hay
    // una de las palabras con las que un texto de solo letras es una clave.
    if (isPassword && taken.length < key.length && mayBeRelaxed(key)) {
      const already = new Set(taken);
      added = takenOf(key, override, isExcluded, true).filter((piece) => !already.has(piece));
    }
    const group = taken.length + added.length > 1 ? newGroup() : null;
    for (const { start, end } of taken) found.push({ start, end, group });
    for (const { start, end } of added) found.push({ start, end, group, added: true });
  }
}
