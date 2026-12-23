// El `wildmatch` de Git sobre bytes (un carácter por byte), sin expresiones regulares ni vuelta
// atrás: se avanzan a la vez todos los estados posibles del patrón, y cada uno cuenta un paso.

/** Trabajo gastado, compartido entre todas las comparaciones. */
export interface Work {
  steps: number;
}

const LITERAL = 0;
const ONE = 1;
const CLASS = 2;
/** `*`: cualquier cosa menos `/`. */
const STAR = 3;
/** `**` entre barras o al final: también `/`. */
const ANY = 4;
/** Delante de `ANY` y `/`, permite saltarse los dos: `**​/` es cero o más carpetas. */
const DIRS = 5;
const SLASH = 47;
const MAX_NEEDLE = 8;

export interface Glob {
  kinds: Uint8Array;
  /** El byte de un literal, o qué clase es. */
  values: Int32Array;
  classes: Uint32Array[];
  /** El literal del principio, el del final, el más largo y los bytes mínimos: descartan antes. */
  head: string;
  tail: string;
  required: string;
  minLength: number;
  marks: Int32Array | null;
  generation: number;
}

/** `null` si el patrón está mal escrito: en Git no casa con nada. */
export function compileGlob(pattern: string): Glob | null {
  const kinds: number[] = [];
  const values: number[] = [];
  const classes: Uint32Array[] = [];
  const push = (kind: number, value = 0) => {
    kinds.push(kind);
    values.push(value);
  };
  const closing = closingBracketFinder(pattern);
  let head = "";
  let tail = "";
  let required = "";
  let run = "";
  let minLength = 0;
  // Se llama antes de añadir lo que corta el tramo.
  const endRun = () => {
    if (run.length === kinds.length) head = run;
    if (run.length > required.length) required = run;
    tail = run;
    run = "";
  };
  const literal = (char: string) => {
    push(LITERAL, char.charCodeAt(0));
    run += char;
    minLength += 1;
  };

  for (let i = 0; i < pattern.length; ) {
    const char = pattern.charAt(i);
    if (char === "*") {
      let end = i + 1;
      while (pattern.charAt(end) === "*") end += 1;
      const crosses =
        end > i + 1 &&
        (i === 0 || pattern.charAt(i - 1) === "/") &&
        (end === pattern.length || pattern.charAt(end) === "/" || pattern.startsWith("\\/", end));
      endRun();
      if (crosses && pattern.charAt(end) === "/") {
        push(DIRS);
        push(ANY);
        push(LITERAL, SLASH);
        end += 1;
      } else {
        push(crosses ? ANY : STAR);
      }
      i = end;
    } else if (char === "?") {
      endRun();
      push(ONE);
      minLength += 1;
      i += 1;
    } else if (char === "[") {
      const parsed = parseClass(pattern, i, closing);
      if (parsed === null) return null;
      endRun();
      push(CLASS, classes.push(parsed.bits) - 1);
      minLength += 1;
      i = parsed.end + 1;
    } else if (char === "\\") {
      // Una barra invertida suelta al final no casa con nada.
      if (i + 1 >= pattern.length) return null;
      literal(pattern.charAt(i + 1));
      i += 2;
    } else {
      literal(char);
      i += 1;
    }
  }
  endRun();
  return {
    kinds: Uint8Array.from(kinds),
    values: Int32Array.from(values),
    classes,
    head,
    tail,
    required,
    minLength,
    marks: null,
    generation: 0,
  };
}

/** Recuerda el último `]` encontrado: un patrón lleno de `[:` no se recorre una vez por cada uno. */
function closingBracketFinder(pattern: string): (from: number) => number {
  let found = -1;
  return (from) => {
    if (found < from) found = pattern.indexOf("]", from);
    return found;
  };
}

// Las clases `[[:nombre:]]`, como las ve Git: solo ASCII.
const DIGIT = [48, 57];
const UPPER = [65, 90];
const LOWER = [97, 122];
const POSIX = new Map<string, number[][]>([
  ["alnum", [DIGIT, UPPER, LOWER]],
  ["alpha", [UPPER, LOWER]],
  [
    "blank",
    [
      [9, 9],
      [32, 32],
    ],
  ],
  [
    "cntrl",
    [
      [0, 31],
      [127, 127],
    ],
  ],
  ["digit", [DIGIT]],
  ["graph", [[33, 126]]],
  ["lower", [LOWER]],
  ["print", [[32, 126]]],
  [
    "punct",
    [
      [33, 47],
      [58, 64],
      [91, 96],
      [123, 126],
    ],
  ],
  [
    "space",
    [
      [9, 10],
      [13, 13],
      [32, 32],
    ],
  ],
  ["upper", [UPPER]],
  ["xdigit", [DIGIT, [65, 70], [97, 102]]],
]);

/** Desde el `[` de `start`; `end` es su `]`. Sigue paso a paso a `wildmatch.c`. */
function parseClass(
  pattern: string,
  start: number,
  closing: (from: number) => number,
): { bits: Uint32Array; end: number } | null {
  const bits = new Uint32Array(8);
  const add = (from: number, to: number) => {
    for (let code = from; code <= to; code += 1) {
      bits[code >>> 5] = (bits[code >>> 5] ?? 0) | (1 << (code & 31));
    }
  };
  let i = start + 1;
  const negated = pattern.charAt(i) === "!" || pattern.charAt(i) === "^";
  if (negated) i += 1;

  /** El último carácter suelto, desde el que puede empezar un rango; 0 si no hay. */
  let previous = 0;
  do {
    if (i >= pattern.length) return null;
    let code = pattern.charCodeAt(i);
    const char = pattern.charAt(i);
    const next = pattern.charAt(i + 1);
    if (char === "\\") {
      i += 1;
      if (i >= pattern.length) return null;
      code = pattern.charCodeAt(i);
      add(code, code);
    } else if (char === "-" && previous !== 0 && next !== "" && next !== "]") {
      i += next === "\\" ? 2 : 1;
      if (i >= pattern.length) return null;
      add(previous, pattern.charCodeAt(i));
      code = 0;
    } else if (char === "[" && next === ":") {
      const end = closing(i + 2);
      if (end < 0) return null;
      if (end > i + 2 && pattern.charAt(end - 1) === ":") {
        const ranges = POSIX.get(pattern.slice(i + 2, end - 1));
        if (!ranges) return null;
        for (const [from = 0, to = 0] of ranges) add(from, to);
        i = end;
        code = 0;
      } else {
        // Sin `:]` es un `[` corriente.
        add(code, code);
      }
    } else {
      add(code, code);
    }
    previous = code;
    i += 1;
  } while (pattern.charAt(i) !== "]");

  if (negated) for (let word = 0; word < 8; word += 1) bits[word] = ~(bits[word] ?? 0);
  return { bits, end: i };
}

export function matchGlob(glob: Glob, subject: string, work: Work, limit: number): boolean {
  const { kinds, head, tail, required } = glob;
  if (subject.length < glob.minLength) return false;
  // Comparar mil caracteres no cuesta lo que comparar tres: se cobra antes de hacerlo.
  work.steps += (head.length + tail.length) >> 4;
  // `startsWith` compara carácter a carácter; la igualdad de textos, de golpe y mucho antes.
  if (subject.slice(0, head.length) !== head) return false;
  if (subject.slice(subject.length - tail.length) !== tail) return false;

  // Los dos casos corrientes, sin recorrer estados: un nombre tal cual y `*.ext`.
  if (head.length === kinds.length) return subject.length === head.length;
  if (kinds[0] === STAR && tail.length === kinds.length - 1) {
    const slash = subject.indexOf("/");
    work.steps += (slash < 0 ? subject.length : slash) >> 4;
    return slash < 0 || slash >= subject.length - tail.length;
  }
  if (required !== head && required !== tail) {
    // Buscar en medio recorre la ruta entera: se cobra.
    work.steps += subject.length >> 3;
    // Basta un trozo corto: buscar un literal largo puede costar su largo en cada posición.
    if (!subject.includes(required.slice(0, MAX_NEEDLE))) return false;
  }
  return run(glob, subject, work, limit);
}

function run(glob: Glob, subject: string, work: Work, limit: number): boolean {
  const { kinds, values, classes } = glob;
  glob.marks ??= new Int32Array(kinds.length + 1);
  const marks = glob.marks;
  const pending: number[] = [];
  let current: number[] = [];
  let next: number[] = [];

  /** Añade un estado y los que se alcanzan desde él sin leer nada. */
  const add = (state: number, states: number[]) => {
    pending.push(state);
    while (pending.length > 0) {
      const at = pending.pop() ?? 0;
      if (marks[at] === glob.generation) continue;
      marks[at] = glob.generation;
      states.push(at);
      work.steps += 1;
      const kind = kinds[at];
      if (kind === STAR || kind === ANY) pending.push(at + 1);
      else if (kind === DIRS) pending.push(at + 1, at + 3);
    }
  };

  glob.generation += 1;
  add(0, current);
  for (let i = 0; i < subject.length && work.steps <= limit; i += 1) {
    const code = subject.charCodeAt(i);
    glob.generation += 1;
    next.length = 0;
    work.steps += current.length;
    for (const state of current) {
      const kind = kinds[state];
      const value = values[state] ?? 0;
      if (kind === LITERAL) {
        if (value === code) add(state + 1, next);
      } else if (kind === ANY) {
        add(state, next);
      } else if (code !== SLASH) {
        if (kind === STAR) add(state, next);
        else if (kind === ONE) add(state + 1, next);
        else if (kind === CLASS && ((classes[value]?.[code >>> 5] ?? 0) >>> (code & 31)) & 1) {
          add(state + 1, next);
        }
      }
    }
    if (next.length === 0) return false;
    [current, next] = [next, current];
  }
  return work.steps <= limit && marks[kinds.length] === glob.generation;
}
