// Una copia del texto para las reglas de la 3.10, en la que lo que las de antes no entienden se
// escribe como algo que sí: los nombres de clave nuevos (R3) se cambian por los de siempre, y el `|`
// de `i<n|0>{}`, que no es un tipo (R7), por otro signo. Lo hallado en la copia se lleva a su sitio
// del original. `KEY_NAME` no cambia: de él cuelgan excepciones que dejan textos a la vista.

/** Lo que escribe `word` con las mayúsculas de `like`. */
function cased(like: string, word: string): string {
  if (like === like.toUpperCase()) return word.toUpperCase();
  const first = like.charAt(0);
  return first === first.toUpperCase() ? word.charAt(0).toUpperCase() + word.slice(1) : word;
}

interface Alias {
  pattern: RegExp;
  write: (match: RegExpExecArray) => string;
  /** Si se da, solo se cambia donde diga. */
  where?: (text: string) => (match: RegExpExecArray) => boolean;
}

/** Lo escrito tras `pass`, con pinta: seis caracteres o más, con letras y cifras. */
const PASS_VALUE =
  /["']?[ \t]{0,4}(?::=|=>|[:=])?[ \t]{0,8}["'`]?(?=[^\s"'`,;)}\]]{0,200}?[A-Za-z])(?=[^\s"'`,;)}\]]{0,200}?\d)[^\s"'`,;)}\]]{6}/y;
/** El nombre de quien entra, que acompaña a su contraseña: `auth: { user: "a", pass: "x" }`. */
const WHO = /(?<![\w$-])(?:user|username|auth)["']?[ \t]{0,4}[:=]/gi;
/** Hasta dónde se busca alrededor de `pass`, en una línea sin fin. */
const WHO_BEHIND = 300;
const WHO_AHEAD = 200;

/** `pass` a secas es una palabra corriente: hace falta que algo diga que es una contraseña. */
function barePass(text: string): (match: RegExpExecArray) => boolean {
  const names = Array.from(text.matchAll(WHO), (match) => match.index);
  /** El primero que no va delante de `pass`; los hallazgos llegan en orden. */
  let next = 0;
  return (match) => {
    PASS_VALUE.lastIndex = match.index + match[0].length;
    if (PASS_VALUE.test(text)) return true;
    while (next < names.length && (names[next] as number) < match.index) next += 1;
    // En las dos líneas de antes o en la misma, delante.
    const before = names[next - 1];
    if (before !== undefined && match.index - before <= WHO_BEHIND) {
      if (text.slice(before, match.index).split("\n", 4).length <= 3) return true;
    }
    // En la misma línea, detrás.
    const after = names[next];
    if (after === undefined || after - match.index > WHO_AHEAD) return false;
    return !text.slice(match.index, after).includes("\n");
  };
}

/** Las usan también los nombres bajo los que Compose no lee un `$`: `holdsKey`. */
export const ALIASES: readonly Alias[] = [
  { pattern: /pass_word/gi, write: ([found]) => cased(found.slice(0, 4), "password") },
  // `SECRET_KEY_BASE`, de Rails.
  { pattern: /(secret[_-]?key)[_-]?base/gi, write: ([, stem = ""]) => stem },
  // `secretOrKey`, de Passport.
  { pattern: /(secret)[_-]?or([_-]?key)/gi, write: ([, secret, rest]) => `${secret}${rest}` },
  {
    pattern: /(encryption|signing|private)([_-]?key)/gi,
    write: ([, word = "", rest = ""]) => `${cased(word, "secret")}${rest}`,
  },
  { pattern: /(api)[ \t](key)/gi, write: ([, api, key]) => `${api}_${key}` },
  { pattern: /contraseña/gi, write: ([found]) => cased(found, "password") },
  // `DB_PASS` y `_PASS_2`.
  {
    pattern: /(?<=_)pass(?=(?:[_-]?\d{1,4})?(?![\w$-]))(?![ \t]{0,2}\()/gi,
    write: ([found]) => cased(found, "password"),
  },
  // `pass` solo. Seguido de un paréntesis es una función, como `test.pass()`.
  {
    pattern: /(?<![\w$-])pass(?![\w$-])(?![ \t]{0,2}\()/gi,
    write: ([found]) => cased(found, "password"),
    where: barePass,
  },
];

/** `<n|0>{` se lee como un tipo; sin un `(` detrás, no lo es. */
const NOT_GENERIC = /<(?:[\w.?, [\]<>]|(?<!\|)\|(?!\|)){0,80}>(?=[ \t\r\n]{0,40}[{[])/g;

interface Change {
  start: number;
  end: number;
  text: string;
}

/** Lo que rodea a un nombre nuevo: lo que la segunda lectura tiene que mirar. */
const LINES_BEFORE = 5;
const CHARS_BEFORE = 1000;
const LINES_AFTER = 5;
const CHARS_AFTER = 20_000;
/** A esta distancia del final de un tramo ya medido no se mide otro. */
const SLACK = 2000;
/** Una línea que acaba así, o que empieza así la siguiente, sigue la expresión. */
const GOES_ON = /[\\+=?:|&,.(-]/;
const GOES_ON_AHEAD = /[ \t\r\n]{0,80}[+|&?:.]/y;
/** Un elemento de una lista de YAML, que puede ir sin sangrar bajo su nombre. */
const LIST_ITEM = /[ \t]{0,200}-[ \t]/y;

function indentOf(text: string, at: number): number {
  let end = at;
  while (end - at < 200 && (text.charAt(end) === " " || text.charAt(end) === "\t")) end += 1;
  return end - at;
}

/**
 * El tramo de un nombre: unas líneas antes y, detrás, las que puede ocupar su valor, que sigue
 * mientras quede un corchete abierto, la línea vaya más adentro o la expresión no haya acabado.
 */
function windowAt(text: string, at: number): [number, number] {
  let start = at;
  const floor = Math.max(0, at - CHARS_BEFORE);
  const behind = text.slice(floor, at);
  let cut = behind.length;
  for (let count = 0; count <= LINES_BEFORE && cut >= 0; count += 1) {
    cut = cut === 0 ? -1 : behind.lastIndexOf("\n", cut - 1);
    if (count === 0) start = floor + cut + 1;
  }
  const base = indentOf(text, start);
  start = floor + cut + 1;
  const limit = Math.min(text.length, at + CHARS_AFTER);
  let depth = 0;
  let lines = 0;
  /** Lo último escrito que no es un blanco. */
  let tail = "";
  for (let end = at; end < limit; end += 1) {
    const char = text.charAt(end);
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth -= 1;
    else if (char === "\n") {
      lines += 1;
      const indent = indentOf(text, end + 1);
      if (lines < LINES_AFTER || depth > 0 || indent > base) continue;
      LIST_ITEM.lastIndex = end + 1;
      if (indent >= base && LIST_ITEM.test(text)) continue;
      GOES_ON_AHEAD.lastIndex = end + 1;
      if (!GOES_ON.test(tail) && !GOES_ON_AHEAD.test(text)) return [start, end];
    }
    if (char !== " " && char !== "\t" && char !== "\r" && char !== "\n") tail = char;
  }
  return [start, limit];
}

/** Lo que no abre ni cierra una comilla o un comentario: fuera de los tramos no hace falta. */
const NOT_STRUCTURE = /[^"'`\\/*#<!>\n-]+/g;

export interface Focused {
  /** Los tramos de los nombres nuevos y, entre ellos, solo comillas, comentarios y líneas. */
  text: string;
  /** Dónde está en la copia entera un tramo de esta; `null` si no es de un nombre nuevo. */
  place: (start: number, end: number) => [number, number] | null;
}

/**
 * La segunda lectura solo tiene que ver lo que rodea a los nombres nuevos. De lo demás quedan las
 * comillas, las marcas de comentario y los saltos de línea, para que cada tramo se lea como lo que
 * es: una cadena, un comentario o código.
 */
function focus(text: string, spots: readonly number[]): Focused {
  const near: [number, number][] = [];
  for (const at of spots) {
    const last = near.at(-1);
    if (last && at < last[1] - SLACK) continue;
    const [start, end] = windowAt(text, at);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else near.push([start, end]);
  }
  const parts: string[] = [];
  /** Por cada tramo, dónde empieza en la copia corta. */
  const starts: number[] = [];
  let from = 0;
  let length = 0;
  for (const [start, end] of near) {
    const between = text.slice(from, start).replace(NOT_STRUCTURE, " ");
    parts.push(between, text.slice(start, end));
    starts.push(length + between.length);
    length += between.length + (end - start);
    from = end;
  }
  parts.push(text.slice(from).replace(NOT_STRUCTURE, " "));
  return {
    text: parts.join(""),
    place: (start, end) => {
      // El último tramo que empieza antes de que acabe el hallazgo.
      let low = 0;
      let high = starts.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if ((starts[middle] as number) < end) low = middle + 1;
        else high = middle;
      }
      if (low === 0) return null;
      const [first, last] = near[low - 1] as [number, number];
      const shift = first - (starts[low - 1] as number);
      const placed: [number, number] = [
        Math.max(start + shift, first),
        Math.min(end + shift, last),
      ];
      return placed[0] < placed[1] ? placed : null;
    },
  };
}

export interface Aliased {
  text: string;
  focus: () => Focused;
  /** Dónde está en el original un tramo de la copia. */
  place: (start: number, end: number) => [number, number];
}

function changesOf(text: string): Change[] {
  const changes: Change[] = [];
  for (const { pattern, write, where } of ALIASES) {
    let applies: ((match: RegExpExecArray) => boolean) | undefined;
    for (const match of text.matchAll(pattern)) {
      // Lo que mira `where` se prepara solo si hay algún hallazgo.
      applies ??= where?.(text);
      if (applies && !applies(match)) continue;
      changes.push({ start: match.index, end: match.index + match[0].length, text: write(match) });
    }
  }
  if (text.includes("|")) {
    for (const match of text.matchAll(NOT_GENERIC)) {
      const [found] = match;
      if (!found.includes("|")) continue;
      const end = match.index + found.length;
      changes.push({ start: match.index, end, text: found.replaceAll("|", "^") });
    }
  }
  changes.sort((a, b) => a.start - b.start);
  let done = 0;
  return changes.filter(({ start, end }) => {
    if (start < done) return false;
    done = end;
    return true;
  });
}

/** `null` si no hay nada que cambiar. */
export function aliased(text: string): Aliased | null {
  const changes = changesOf(text);
  if (changes.length === 0) return null;
  const parts: string[] = [];
  /** Por cada cambio, dónde empieza en la copia. */
  const starts: number[] = [];
  let from = 0;
  let shift = 0;
  for (const change of changes) {
    parts.push(text.slice(from, change.start), change.text);
    starts.push(change.start + shift);
    shift += change.text.length - (change.end - change.start);
    from = change.end;
  }
  parts.push(text.slice(from));
  /** `isEnd`: dentro de un cambio, el final se lleva al final de lo cambiado. */
  const original = (at: number, isEnd: boolean): number => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((starts[middle] as number) < at + (isEnd ? 0 : 1)) low = middle + 1;
      else high = middle;
    }
    if (low === 0) return at;
    const change = changes[low - 1] as Change;
    const start = starts[low - 1] as number;
    const after = start + change.text.length;
    if (isEnd ? at <= after : at < after) return isEnd ? change.end : change.start;
    return change.end + (at - after);
  };
  const view = parts.join("");
  return {
    text: view,
    focus: () => focus(view, starts),
    place: (start, end) => [original(start, false), original(end, true)],
  };
}
