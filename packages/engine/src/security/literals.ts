// Un texto escrito entre comillas: dónde empieza, dónde acaba y qué parte de él es fija.

export const isQuote = (char: string): boolean => char === '"' || char === "'" || char === "`";

/** Lo que puede ir delante de la comilla: `b"…"` o `rf"…"`, y en C#, `@"…"` o `$"…"`. */
const PREFIX = /(?:[rRbBuUfF]{1,2})?(?=["'`])/y;
const EXTENDED_PREFIX = /(?:[rRbBuUfF]{1,2}|[@$]{1,4})?(?=["'`])/y;
/** Una cadena de tres comillas puede ocupar varias líneas; más larga que esto no es una clave. */
const MAX_TRIPLE = 4_000;

export interface Literal {
  quote: string;
  /** Lo de dentro. */
  start: number;
  end: number;
  /** Lo que queda al quitar lo que se rellena al ejecutar. */
  fixed: string;
  /** Detrás de la comilla que cierra. */
  next: number;
}

/** La siguiente aparición desde `from`, sin volver a buscar lo que ya se ha recorrido. */
export function finder(text: string, needle: string): (from: number) => number {
  let searched = Number.POSITIVE_INFINITY;
  let found = -1;
  return (from) => {
    if (from < searched || (found >= 0 && found < from)) {
      searched = from;
      found = text.indexOf(needle, from);
    }
    return found;
  };
}

/** `// …` y `# …`. Una almohadilla pegada a algo es parte de lo escrito. */
export const isLineComment = (text: string, at: number): boolean =>
  text.charAt(at) === "#"
    ? /\s/.test(text.charAt(at - 1))
    : text.charAt(at) === "/" && text.charAt(at + 1) === "/";

/**
 * De cada salto de línea recorrido entre blancos y comentarios, hasta qué otro salto se llegó desde
 * él. Se salta de una vez hasta allí: ante un bloque de comentarios, lo que hay tras cada valor de
 * dentro lo volvería a recorrer entero.
 */
export type Walk = Map<number, number>;

export const newWalk = (): Walk => new Map();

/**
 * Apunta un recorrido, sin acortar lo que ya se sabía de cada salto. No se descarta ninguno: la
 * lectura de fuera de unos corchetes borraba lo aprendido dentro y se volvía a recorrer (fallo 176).
 */
function remember(walk: Walk, walked: readonly number[]): void {
  const last = walked.at(-1) as number;
  for (const line of walked) if ((walk.get(line) ?? -1) < last) walk.set(line, last);
}

export interface Blank {
  /** También líneas y comentarios de línea. */
  lines: boolean;
  stop: number;
  commentEnd: (from: number) => number;
  lineEnd: (from: number) => number;
  /** Lo que se salta al empezar cada línea. */
  leader?: RegExp;
  /** La memoria de lo recorrido: solo entre llamadas con el mismo texto, buscadores y `leader`. */
  walk?: Walk;
}

/**
 * Salta blancos, comentarios y `\` con su salto, que es lo que puede haber entre un nombre y su
 * valor, o entre dos trozos, sin ser nada de ellos. Devuelve dónde sigue el texto.
 */
export function skipBlank(text: string, from: number, blank: Blank): number {
  const { lines, stop, commentEnd, lineEnd, leader, walk } = blank;
  let walked: number[] | null = null;
  let at = from;
  while (at < stop) {
    const char = text.charAt(at);
    const next = text.charAt(at + 1);
    if (char === " " || char === "\t" || char === "\r") at += 1;
    else if (char === "\\" && (next === "\n" || next === "\r")) {
      at += text.startsWith("\r\n", at + 1) ? 3 : 2;
    } else if (char === "\n" && lines) {
      if (walk) {
        walked ??= [];
        walked.push(at);
        const known = walk.get(at) ?? at;
        // Desde un salto se llega igual, así que se va directo al último que se conoce.
        if (known > at && known < stop) {
          at = known;
          continue;
        }
      }
      at += 1;
      if (leader) {
        leader.lastIndex = at;
        if (leader.test(text)) at = leader.lastIndex;
      }
    } else if (char === "/" && next === "*") {
      const close = commentEnd(at + 2);
      if (close < 0 || close >= stop) break;
      at = close + 2;
    } else if (lines && isLineComment(text, at)) {
      const end = lineEnd(at);
      at = end < 0 || end > stop ? stop : end;
    } else break;
  }
  if (walk && walked) remember(walk, walked);
  return at;
}

/** `sentinel`, `string.Empty`, `Options.Default` o `default!`. */
const BARE_NAME = /^[A-Za-z_$][\w$]{0,80}(?:(?:\?\.|!\.|\.|::)[A-Za-z_$][\w$]{0,80}){0,8}[!?]?$/;
export const isBareName = (value: string): boolean => BARE_NAME.test(value);

/** Cuántos blancos y comentarios se miran tras un valor. */
const MAX_TAIL = 200;

/** La siguiente aparición de `needle`, sin buscar más allá de lo que se salta. */
export const nearest =
  (text: string, needle: string) =>
  (from: number): number => {
    const at = text.slice(from, from + MAX_TAIL).indexOf(needle);
    return at < 0 ? -1 : from + at;
  };

/** Si tras `at` se cierra lo que envuelve a un valor por defecto: `)`, `]` o `}`. */
export function closesList(text: string, at: number): boolean {
  const next = skipBlank(text, at, {
    lines: true,
    stop: Math.min(text.length, at + MAX_TAIL),
    commentEnd: nearest(text, "*/"),
    lineEnd: nearest(text, "\n"),
  });
  return /[)\]}]/.test(text.charAt(next));
}

/** Cuánto se mira para saber si desde una comilla hay un texto. */
const MAX_CONTENT = 2_000;
/** Por aquí empieza lo que sigue a una cadena que se cierra, no un valor. */
const AFTER_STRING = /^[),+;.\]}]/;

/**
 * Una comilla igual que la de la cadena en la que se está la cierra, salvo que desde ella haya un
 * texto que parece contenido: entonces lo de estar dentro era una suposición equivocada, por una
 * comilla suelta en una expresión regular o en un comentario.
 */
export function closesOuter(text: string, at: number): boolean {
  const quote = text.charAt(at);
  if (AFTER_STRING.test(text.charAt(at + 1))) return true;
  const stop = Math.min(text.length, at + MAX_CONTENT);
  for (let next = at + 1; next < stop; next += 1) {
    const char = text.charAt(next);
    if (char === quote) return false;
    if (/\s/.test(char)) return true;
    if (char === "\\") next += 1;
  }
  return true;
}

/** Dónde está la comilla de una cadena que empieza en `at`, o `-1`. */
export function quoteAt(text: string, at: number, extended: boolean): number {
  const prefix = extended ? EXTENDED_PREFIX : PREFIX;
  prefix.lastIndex = at;
  return prefix.test(text) ? prefix.lastIndex : -1;
}

/** La comilla que cierra, en la misma línea y antes de `stop`; `-1` si no está. */
export function closingOf(
  text: string,
  from: number,
  quote: string,
  verbatim: boolean,
  stop: number,
): number {
  for (let at = from; at < stop; at += 1) {
    const char = text.charAt(at);
    if (char === "\n") return -1;
    // En `@"…"`, de C#, la barra no escapa y la comilla se escribe dos veces.
    if (verbatim && char === quote && text.charAt(at + 1) === quote) at += 1;
    else if (char === "\\" && !verbatim) at += 1;
    else if (char === quote) return at;
  }
  return -1;
}

export const isTriple = (text: string, at: number): boolean => {
  const quote = text.charAt(at);
  if (quote !== '"' && quote !== "'") return false;
  // Las otras dos, sin crear las tres juntas: se pregunta por cada comilla.
  return text.charAt(at + 1) === quote && text.charAt(at + 2) === quote;
};

/** Lo de dentro de una cadena de tres comillas, sin los blancos ni las barras de los extremos. */
export function tripleContent(text: string, at: number): [number, number, number] | null {
  let from = at + 3;
  const close = text.slice(from, from + MAX_TRIPLE).indexOf(text.slice(at, from));
  if (close < 0) return null;
  let to = from + close;
  const next = to + 3;
  while (from < to && /[\s\\]/.test(text.charAt(from))) from += 1;
  while (to > from && /[\s\\]/.test(text.charAt(to - 1))) to -= 1;
  return [from, to, next];
}

/** Lo mismo de una plantilla que sigue en otras líneas. */
function templateContent(text: string, at: number, stop: number): [number, number, number] | null {
  const limit = Math.min(stop, at + MAX_TRIPLE);
  let close = -1;
  for (let next = at + 1; next < limit && close < 0; next += 1) {
    if (text.charAt(next) === "\\") next += 1;
    else if (text.charAt(next) === "`") close = next;
  }
  if (close < 0) return null;
  let from = at + 1;
  let to = close;
  while (from < to && /[\s\\]/.test(text.charAt(from))) from += 1;
  while (to > from && /[\s\\]/.test(text.charAt(to - 1))) to -= 1;
  return [from, to, close + 1];
}

export const isVerbatim = (text: string, at: number): boolean =>
  text.charAt(at - 1) === "@" || (text.charAt(at - 1) === "$" && text.charAt(at - 2) === "@");

/** De una `f"…"`, una `$"…"` o una plantilla, solo es fijo lo que no va entre llaves. */
function fixedPart(text: string, at: number, value: string, extended: boolean): string {
  // Sin una llave no hay nada que quitar.
  if (!value.includes("{")) return value;
  if (text.charAt(at) === "`") return value.replace(/\$\{[^{}]{0,80}\}/g, "");
  const interpolated = extended ? /[fF$]/ : /[fF]/;
  return interpolated.test(text.slice(Math.max(0, at - 2), at))
    ? value.replace(/\{[^{}]{0,80}\}/g, "")
    : value;
}

/** La cadena que empieza en `at`, con su letra delante si la lleva, mirando a lo sumo `reach`. */
export function stringAt(text: string, at: number, reach: number): Literal | null {
  const quote = quoteAt(text, at, true);
  return quote < 0 ? null : literalAt(text, quote, true, Math.min(text.length, quote + reach));
}

/** La cadena de una línea que se cierra justo antes de `end`, leída hacia atrás. */
export function stringBefore(
  text: string,
  end: number,
  reach: number,
): { start: number; end: number } | null {
  const quote = text.charAt(end - 1);
  if (!isQuote(quote)) return null;
  for (let at = end - 2; at >= Math.max(0, end - reach); at -= 1) {
    const char = text.charAt(at);
    if (char === "\n") return null;
    if (char === quote && text.charAt(at - 1) !== "\\") return { start: at + 1, end: end - 1 };
  }
  return null;
}

/** La cadena cuya comilla está en `at`; `null` si no se cierra. */
export function literalAt(
  text: string,
  at: number,
  extended: boolean,
  stop: number,
): Literal | null {
  const quote = text.charAt(at);
  let start = at + 1;
  let end: number;
  let next: number;
  if (isTriple(text, at)) {
    const content = tripleContent(text, at);
    if (!content) return null;
    [start, end, next] = content;
  } else {
    const verbatim = extended && isVerbatim(text, at);
    end = closingOf(text, start, quote, verbatim, stop);
    next = end + 1;
    if (end < 0) {
      const content = quote === "`" ? templateContent(text, at, stop) : null;
      if (!content) return null;
      [start, end, next] = content;
    }
  }
  const fixed = fixedPart(text, at, text.slice(start, end), extended);
  return { quote, start, end, fixed, next };
}
