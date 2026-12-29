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
}

const ALIASES: readonly Alias[] = [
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
  // `DB_PASS`, `_PASS_2` y `pass` solo. Seguido de un paréntesis es una función, como `test.pass()`.
  {
    pattern:
      /(?:(?<=_)pass(?=(?:[_-]?\d{1,4})?(?![\w$-]))|(?<![\w$-])pass(?![\w$-]))(?![ \t]{0,2}\()/gi,
    write: ([found]) => cased(found, "password"),
  },
];

/** `<n|0>{` se lee como un tipo; sin un `(` detrás, no lo es. */
const NOT_GENERIC = /<(?:[\w.?, [\]<>]|(?<!\|)\|(?!\|)){0,80}>(?=[ \t\r\n]{0,40}[{[])/g;

interface Change {
  start: number;
  end: number;
  text: string;
}

export interface Aliased {
  text: string;
  /** Dónde está en el original un tramo de la copia. */
  place: (start: number, end: number) => [number, number];
}

function changesOf(text: string): Change[] {
  const changes: Change[] = [];
  for (const { pattern, write } of ALIASES) {
    for (const match of text.matchAll(pattern)) {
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
  return {
    text: parts.join(""),
    place: (start, end) => [original(start, false), original(end, true)],
  };
}
