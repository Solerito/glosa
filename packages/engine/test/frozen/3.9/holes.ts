// Lo escrito dentro de un hueco: el respaldo de `${X:-…}`, el de una plantilla `{{ … }}` y el de las
// llaves de una cadena interpolada. Si el propio hueco dice que es una clave, se tapa. Si no, cada
// hueco se cambia por su respaldo, el resultado se lee como cualquier otro texto y lo que se tape de
// ese respaldo se tapa donde está escrito. Todo lo que se busca lleva tope.
import { type Finding, newGroup } from "./finding";
import { isDisplayed, isNamedKey, isSecret, looksLikeKey } from "./judge";
import { isQuote } from "./literals";
import { endsAsKey } from "./names";
import { sourceOf, ValueReader } from "./values";

/** Un hueco `${…}` sin otros dentro. */
const DOLLAR = /\$\{([^{}\n]{1,360})\}/g;
/** `${X:-…}` de una consola o de `compose`, y `${x:…}` de Spring. */
const COLON = /^([A-Za-z_][\w.-]{0,60})(:[-=?+]?)([\s\S]*)$/;
/** `${X-…}`, sin los dos puntos. */
const BARE = /^([A-Za-z_]\w{0,60})([-=?+])([\s\S]*)$/;
/** Sin los dos puntos, solo es de consola un nombre de variable de entorno. */
const VARIABLE = /^[A-Z_][A-Z0-9_]*$/;
/** `${env:X}` o `${ssm:/ruta}` dicen de dónde leer, no lo que vale si falta. */
const RESOLVERS = /^(?:env|opt|self|ssm|cf|sls|file|aws|s3|git|param|var|vault|secrets?|sm)$/i;
/** `{{ … }}` de Ansible, Helm y GitHub Actions. */
const TEMPLATE = /\$?\{\{((?:[^{}\n]|\{\}){0,300})\}\}/g;
/** Donde un texto de una plantilla es lo que vale si no hay otra cosa. */
const DEFAULTED =
  /(?:(?<![\w.])(?:default|d)(?:[ \t]{0,4}\([ \t]{0,4}|[ \t]{1,4})|(?:default|fallback)[ \t]{0,4}=[ \t]{0,4}|(?:\|\||\?\?|(?<![\w.])(?:or|else)(?![\w]))[ \t]{0,4})(["'])([^"'\n]{1,200})\1/dg;
/** `{{ "…" | b64enc }}`. */
const PIPED = /^-?[ \t]{0,4}(["'])([^"'\n]{1,200})\1[ \t]{0,4}\|(?!\|)/d;
const WORD = /[A-Za-z_][\w-]{0,60}/g;
/** Lo que va delante de la comilla de una `f"…"` o una `$"…"`. */
const INTERPOLATED = /(?<![\w$])(?:[rR]?[fF]|[fF][rR]|\$@?|@\$)(?=["'])/g;
const BRACES = /\{([^{}\n]{1,300})\}/y;
/** Una cadena interpolada más larga no se recorre. */
const MAX_STRING = 2_000;
/** Cuánto de cada lado de un hueco se vuelve a leer. */
const BEHIND = 300;
const AHEAD = 200;
/** Huecos dentro de huecos. */
const MAX_DEPTH = 3;

interface Span {
  start: number;
  value: string;
}

interface Hole {
  start: number;
  end: number;
  /** Los textos que pueden acabar siendo su valor. */
  literals: Span[];
  /** El nombre de clave que lleva dentro, si lo lleva. */
  name: string | null;
}

/** Sin las comillas, que en `${X:-"…"}` son de la consola. */
function unquoted(value: string, start: number): Span {
  const isQuoted = value.length > 1 && isQuote(value.charAt(0)) && value.endsWith(value.charAt(0));
  return isQuoted ? { start: start + 1, value: value.slice(1, -1) } : { start, value };
}

/** El hueco de `match` leído como de consola; `null` si es de otra cosa. */
function shellHole(match: RegExpExecArray): Hole | null {
  const [whole, content = ""] = match;
  const colon = COLON.exec(content);
  const parts = colon ?? BARE.exec(content);
  if (!parts) return null;
  const [, name = "", operator = "", written = ""] = parts;
  if (!colon && !VARIABLE.test(name)) return null;
  if (operator === ":") {
    const isKnown = VARIABLE.test(name) || /[._]/.test(name) || endsAsKey(name);
    if (RESOLVERS.test(name) || !isKnown) return null;
  }
  // `${a?.b}` y `${a ?? b}` son de JavaScript; `${X:-${Y}}` no lleva nada escrito.
  if ((operator === "?" && /^[.?]/.test(written)) || written.includes("$")) return null;
  const literal = unquoted(written, match.index + whole.length - 1 - written.length);
  return {
    start: match.index,
    end: match.index + whole.length,
    literals: literal.value ? [literal] : [],
    name: endsAsKey(name) ? name : null,
  };
}

/** Los textos que puede valer la expresión de un hueco, leída como cualquier otro valor. */
function expressionHole(
  start: number,
  end: number,
  content: string,
  at: number,
  extended: boolean,
) {
  const reader = new ValueReader(sourceOf(content, extended), 0, null);
  const literals: Span[] = [];
  for (const key of reader.expression(0, true)) {
    for (const piece of key) {
      // De lo que se pasa a una función cualquiera, solo lo que tiene pinta de clave.
      if (piece.mode === "call" && !looksLikeKey(piece.text)) continue;
      literals.push({ start: at + piece.start, value: content.slice(piece.start, piece.end) });
    }
  }
  return { start, end, literals, name: null };
}

function templateHole(match: RegExpExecArray): Hole {
  const [whole, content = ""] = match;
  const from = match.index + whole.indexOf("{{") + 2;
  const literals: Span[] = [];
  const add = (found: RegExpMatchArray) => {
    const [at] = found.indices?.[2] ?? [0];
    literals.push({ start: from + at, value: found[2] ?? "" });
  };
  const piped = PIPED.exec(content.trimStart());
  if (piped) {
    const lead = content.length - content.trimStart().length;
    literals.push({ start: from + lead + (piped.indices?.[2]?.[0] ?? 0), value: piped[2] ?? "" });
  }
  for (const found of content.matchAll(DEFAULTED)) add(found);
  // Los nombres de lo que se lee, sin contar lo que vale si falta.
  let rest = content;
  for (const { value } of literals) rest = rest.replace(value, " ");
  const name = (rest.match(WORD) ?? []).find((word) => endsAsKey(word)) ?? null;
  return { start: match.index, end: match.index + whole.length, literals, name };
}

/** Las llaves de cada `f"…"` o `$"…"`. */
function interpolatedHoles(text: string, holes: Hole[], extended: boolean): void {
  let done = 0;
  for (const match of text.matchAll(INTERPOLATED)) {
    const open = match.index + match[0].length;
    if (open < done) continue;
    const quote = text.charAt(open);
    const isTriple = text.startsWith(quote.repeat(3), open);
    const stop = Math.min(text.length, open + MAX_STRING);
    let at = open + (isTriple ? 3 : 1);
    while (at < stop) {
      const char = text.charAt(at);
      if (char === quote && (!isTriple || text.startsWith(quote.repeat(3), at))) break;
      if (char === "\n" && !isTriple) break;
      if (char === "\\") at += 2;
      else if (char === "{" && text.charAt(at + 1) === "{") at += 2;
      else if (char === "{") {
        BRACES.lastIndex = at;
        const content = BRACES.exec(text)?.[1];
        if (content === undefined) at += 1;
        else {
          const end = BRACES.lastIndex;
          if (/["'`]/.test(content)) {
            holes.push(expressionHole(at, end, content, at + 1, extended));
          }
          at = end;
        }
      } else at += 1;
    }
    done = at + 1;
  }
}

/** Los huecos con algo escrito dentro, en orden y sin pisarse. */
function holesOf(text: string, extended: boolean): Hole[] {
  const holes: Hole[] = [];
  if (text.includes("${")) {
    for (const match of text.matchAll(DOLLAR)) {
      const [whole, content = ""] = match;
      const shell = shellHole(match);
      if (shell) holes.push(shell);
      // El de una plantilla de JavaScript, si lleva algo escrito dentro.
      else if (/["'`]/.test(content)) {
        const end = match.index + whole.length;
        holes.push(expressionHole(match.index, end, content, match.index + 2, extended));
      }
    }
  }
  if (text.includes("{{")) {
    for (const match of text.matchAll(TEMPLATE)) holes.push(templateHole(match));
  }
  if (text.includes("{")) interpolatedHoles(text, holes, extended);
  holes.sort((a, b) => a.start - b.start);
  let end = 0;
  return holes.filter((hole) => {
    if (hole.literals.length === 0 || hole.start < end) return false;
    end = hole.end;
    return true;
  });
}

/** Un respaldo dentro del texto que se vuelve a leer. */
interface Copy {
  at: number;
  length: number;
  span: Span;
  hole: Hole;
}

/** Lo de alrededor de cada hueco: su línea y la de antes, sin pasar de los topes. */
function windowsOf(text: string, holes: readonly Hole[]): [number, number][] {
  const windows: [number, number][] = [];
  for (const { start, end } of holes) {
    const behind = text.slice(Math.max(0, start - BEHIND), start);
    const newline = behind.lastIndexOf("\n");
    const before = newline > 0 ? behind.lastIndexOf("\n", newline - 1) : -1;
    const from = start - behind.length + before + 1;
    const ahead = text.slice(end, end + AHEAD);
    const next = ahead.indexOf("\n");
    const to = end + (next < 0 ? ahead.length : next);
    const last = windows.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else windows.push([from, to]);
  }
  return windows;
}

/** Los huecos pegados, con algo escrito o sin ello: `${Y}` o `${Y:-z}` junto al de la clave. */
const GLUED_BEFORE = /(?:\$\{[^{}\n]{0,100}\}){1,8}$/;
const GLUED_AFTER = /(?:\$\{[^{}\n]{0,100}\}){1,8}/y;

/**
 * El texto de alrededor con cada hueco cambiado por su respaldo más largo. Los `${…}` pegados a él
 * se quitan: el valor con el respaldo sería ilegible, que un hueco suelto parece de relleno.
 */
function collapsed(text: string, holes: readonly Hole[]): { text: string; copies: Copy[] } {
  const parts: string[] = [];
  const copies: Copy[] = [];
  let length = 0;
  let next = 0;
  const write = (part: string) => {
    parts.push(part);
    length += part.length;
  };
  for (const [from, to] of windowsOf(text, holes)) {
    let at = from;
    for (let hole = holes[next]; hole && hole.start < to; hole = holes[next]) {
      next += 1;
      write(text.slice(at, hole.start).replace(GLUED_BEFORE, ""));
      const [first, ...others] = hole.literals as [Span, ...Span[]];
      let span = first;
      for (const other of others) if (other.value.length > span.value.length) span = other;
      copies.push({ at: length, length: span.value.length, span, hole });
      write(span.value);
      GLUED_AFTER.lastIndex = hole.end;
      // Sin llegar al siguiente hueco con respaldo, que se cambia en su turno.
      const glued = GLUED_AFTER.exec(text)?.[0].length ?? 0;
      at = Math.min(hole.end + glued, holes[next]?.start ?? Number.POSITIVE_INFINITY);
    }
    write(text.slice(at, to));
    write("\n");
  }
  return { text: parts.join(""), copies };
}

/** Lee un texto como se lee este; `depth`, cuántos huecos hay ya por fuera. */
export type Reread = (text: string, depth: number) => Finding[];

export function holeKeys(
  text: string,
  found: Finding[],
  extended: boolean,
  depth: number,
  reread: Reread,
): void {
  if (depth >= MAX_DEPTH) return;
  const holes = holesOf(text, extended);
  if (holes.length === 0) return;
  const take = (spans: readonly Span[], accepts: (value: string) => boolean) => {
    const taken = spans.filter(({ value }) => accepts(value));
    const group = taken.length > 1 ? newGroup() : null;
    for (const { start, value } of taken) {
      found.push({ start, end: start + value.length, group });
    }
  };
  /** Los que no dicen por sí mismos que lleven una clave. */
  const unknown: Hole[] = [];
  for (const hole of holes) {
    const { name, literals } = hole;
    if (name !== null) {
      take(literals, (value) => !isDisplayed(value) && isNamedKey(name, value));
    } else {
      // Lo que no puede ser una clave no se lee: unido a lo de alrededor, pasaría por una.
      const possible = literals.filter(({ value }) => isSecret(value, true));
      if (possible.length > 0) unknown.push({ ...hole, literals: possible });
    }
  }
  if (unknown.length === 0) return;

  const { text: read, copies } = collapsed(text, unknown);
  const inside = reread(read, depth + 1).sort((a, b) => a.start - b.start);
  let next = 0;
  for (const { at, length, span, hole } of copies) {
    while ((inside[next]?.end ?? Number.POSITIVE_INFINITY) <= at) next += 1;
    let isKey = false;
    for (let index = next; (inside[index]?.start ?? at + length) < at + length; index += 1) {
      const { start, end, group } = inside[index] as Finding;
      if (end <= at) continue;
      isKey = true;
      const from = span.start + Math.max(0, start - at);
      found.push({ start: from, end: span.start + Math.min(length, end - at), group });
    }
    // Con uno tapado, los demás respaldos del mismo hueco también son la clave.
    if (isKey) {
      take(
        hole.literals.filter((other) => other !== span),
        (value) => isSecret(value, true),
      );
    }
  }
}
