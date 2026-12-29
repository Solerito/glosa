// El texto de un comentario, leído también sin lo que Markdown o el margen ponen: la sangría, las
// marcas de lista, de casilla, de cita y de título, las barras de escape y el énfasis pegado a un
// nombre de clave (fallo 180 de la 3.9). Solo añade hallazgos, y no se usa con el código, donde `*` y `>` son operadores.
import { NUMBERED_WORD, SIGNS } from "./assignments";
import { isCodeShaped } from "./code-shape";
import { trimmed } from "./commands";
import { type Finding, MASK } from "./finding";
import { accepts, isSecret, looksLikeKey } from "./judge";
import { KEY_NAME, namesPassword } from "./names";

const MARGIN = /^[ \t]*(?:(?:[*+•·-]|\d{1,9}[.)]|>|#{1,6})[ \t]*(?:\[[ xX]\][ \t]*)?)*/;
/** `\_`: en Markdown, la barra delante de un signo no se ve. */
const ESCAPE = /\\([!-/:-@[-`{-~])/g;
const NAMES = new RegExp(`(?:${KEY_NAME})(?:s?[_-]?\\d{1,4})?s?`, "gi");
/** Un nombre de clave con su signo al final de la línea, sin su valor. */
const DANGLING = new RegExp(`(${KEY_NAME})(?:s?[_-]?\\d{1,4})?s?["']?[ \\t]{0,4}[:=]$`, "i");
/** Un nombre de clave que abre su línea, con su signo (fallo 216 de la 3.9). */
const LEADING = new RegExp(
  `^[\\w.-]{0,60}?(${KEY_NAME})(?:s?[_-]?\\d{1,4})?s?["']?[ \\t]{0,4}[:=][ \\t]{0,8}`,
  "i",
);
/** Lo que sigue hasta un blanco o una comilla. */
const TERM = /[^\s"'`]{1,8192}/y;
/** Una marca de tapado suelta: no es énfasis, y sin ella lo de detrás pasaría por el valor. */
const MASKED = new RegExp(`${MASK.replaceAll("*", "\\*")}(?!\\S)`, "y");
const WORD = /[A-Za-z0-9_-]/;
const EMPHASIS = /[*`]/;
/** Cuánto se mira a cada lado de un nombre. */
const AROUND = 80;
const MAX_MARKS = 3;
const WRAPPING = "*_`\"'";

/** Las posiciones del énfasis pegado a los nombres de clave de una línea. */
function emphasisOf(line: string): number[] {
  const found = new Set<number>();
  /** Los signos seguidos desde `at`, hacia delante. */
  const run = (at: number, part: RegExp) => {
    let to = at;
    while (to - at < MAX_MARKS && part.test(line.charAt(to))) to += 1;
    for (let each = at; each < to; each += 1) found.add(each);
    return to;
  };
  const skip = (at: number) => {
    let to = at;
    while (to - at < 4 && (line.charAt(to) === " " || line.charAt(to) === "\t")) to += 1;
    return to;
  };
  for (const { 0: name, index } of line.matchAll(NAMES)) {
    let start = index;
    while (index - start < AROUND && start > 0 && WORD.test(line.charAt(start - 1))) start -= 1;
    let end = index + name.length;
    while (end - index < AROUND && WORD.test(line.charAt(end))) end += 1;
    for (let at = start - 1; at >= start - MAX_MARKS && EMPHASIS.test(line.charAt(at)); at -= 1) {
      found.add(at);
    }
    // `__password__`: los guiones bajos de los lados son énfasis.
    if (line.startsWith("__", start)) found.add(start).add(start + 1);
    if (line.startsWith("__", end - 2)) found.add(end - 2).add(end - 1);
    // `_password_` y `~~password~~`: solo si lo rodean por los dos lados.
    const isWhole = !WORD.test(line.charAt(start - 1)) && !WORD.test(line.charAt(end));
    if (isWhole && line.charAt(start) === "_" && line.charAt(end - 1) === "_") {
      found.add(start).add(end - 1);
    }
    let close = end;
    if (line.startsWith("~~", start - 2) && line.startsWith("~~", end)) {
      found.add(start - 2).add(start - 1);
      found.add(end).add(end + 1);
      for (let at = start - 3; at >= start - 2 - MAX_MARKS; at -= 1) {
        if (!EMPHASIS.test(line.charAt(at))) break;
        found.add(at);
      }
      close += 2;
    }
    const after = skip(run(close, EMPHASIS));
    MASKED.lastIndex = after + 1;
    const isSigned = line.charAt(after) === ":" || line.charAt(after) === "=";
    // Con énfasis delante del nombre, esos signos son su cierre: `***Password:*** x`.
    const isMask = MASKED.test(line) && !EMPHASIS.test(line.charAt(start - 1));
    if (isSigned && !isMask) run(after + 1, /[*_`]/);
  }
  return [...found].sort((a, b) => a - b);
}

/** Los trozos que se quitan de una línea, en orden y sin pisarse. */
function marksOf(line: string): [start: number, end: number][] {
  /** Dónde hay una barra, contado ya sin las anteriores. */
  const escapes: number[] = [];
  const bare = line.replace(ESCAPE, (_, sign: string, at: number) => {
    escapes.push(at - escapes.length);
    return sign;
  });
  const margin = MARGIN.exec(bare)?.[0].length ?? 0;
  let passed = 0;
  /** En la línea tal como está; las posiciones se piden en orden. */
  const original = (at: number) => {
    while (passed < escapes.length && (escapes[passed] as number) <= at) passed += 1;
    return at + passed;
  };
  const found: [number, number][] = [];
  if (margin > 0) found.push([0, original(margin - 1) + 1]);
  for (const at of emphasisOf(bare)) {
    if (at >= margin) found.push([original(at), original(at) + 1]);
  }
  for (const [index, at] of escapes.entries()) found.push([at + index, at + index + 1]);
  found.sort(([a], [b]) => a - b);
  // Una barra del margen ya va dentro de él.
  let done = 0;
  return found.filter(([start, end]) => {
    if (start < done) return false;
    done = end;
    return true;
  });
}

/** El texto sin las marcas, y dónde estaba en el original cada posición suya. */
function unmarked(text: string): { text: string; place: (at: number) => number } | null {
  const parts: string[] = [];
  /** Por cada trozo que se queda, dónde empieza en cada uno de los dos textos. */
  const starts: number[] = [];
  const origins: number[] = [];
  let length = 0;
  let from = 0;
  const cut = (start: number, end: number) => {
    if (start > from) {
      starts.push(length);
      origins.push(from);
      parts.push(text.slice(from, start));
      length += start - from;
    }
    from = end;
  };
  let lineStart = 0;
  let isMarked = false;
  /** Las marcas solo dependen de la línea: las de una igual a la anterior ya se saben. */
  let previous: string | null = null;
  let marks: ReturnType<typeof marksOf> = [];
  for (const line of text.split("\n")) {
    if (line !== previous) {
      previous = line;
      marks = marksOf(line);
    }
    for (const [start, end] of marks) {
      cut(lineStart + start, lineStart + end);
      isMarked = true;
    }
    lineStart += line.length + 1;
  }
  if (!isMarked) return null;
  cut(text.length, text.length);
  const place = (at: number) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((starts[middle] as number) <= at) low = middle;
      else high = middle - 1;
    }
    return (origins[low] ?? 0) + at - (starts[low] ?? 0);
  };
  return { text: parts.join(""), place };
}

/** `password:` al final de una línea y, en la siguiente, un solo término con forma de clave. */
function below(text: string): Finding[] {
  const found: Finding[] = [];
  const lines = text.split("\n");
  let start = 0;
  for (let at = 0; at + 1 < lines.length; at += 1) {
    const line = lines[at] as string;
    start += line.length + 1;
    const name = DANGLING.exec(line.slice(-AROUND).trimEnd())?.[1];
    if (name === undefined) continue;
    const next = lines[at + 1] as string;
    let from = 0;
    let to = next.length;
    while (from < to && (WRAPPING.includes(next.charAt(from)) || next.charAt(from).trim() === "")) {
      from += 1;
    }
    while (
      to > from &&
      (WRAPPING.includes(next.charAt(to - 1)) || ".,;".includes(next.charAt(to - 1)))
    )
      to -= 1;
    const value = next.slice(from, to).trimEnd();
    if (!looksLikeKey(value) || !isSecret(value, namesPassword(name))) continue;
    found.push({ start: start + from, end: start + from + value.length, group: null });
  }
  return found;
}

/** Una letra o una cifra: detrás del valor hay algo más que signos. */
const TEXT = /[\p{L}\p{N}]/u;

/** El valor es código, o el principio de una llamada con blancos tras sus comas. */
function isCode(value: string, rest: string): boolean {
  const call = rest.slice(0, rest.indexOf(")") + 1).replace(/,[ \t]{1,4}/g, ",");
  return isCodeShaped(value) || isCodeShaped(call);
}

/**
 * `password: x (solo en desarrollo)`: el nombre abre la línea y detrás del valor hay más texto. Puede
 * ser prosa, así que el valor tiene que tener forma de clave y no ser un tipo ni una llamada.
 */
function leading(text: string): Finding[] {
  const found: Finding[] = [];
  let start = 0;
  for (const line of text.split("\n")) {
    const at = start;
    start += line.length + 1;
    const match = LEADING.exec(line.slice(0, AROUND * 2));
    if (!match) continue;
    const [head, name = ""] = match;
    TERM.lastIndex = head.length;
    const written = TERM.exec(line)?.[0] ?? "";
    const after = head.length + written.length;
    // Con una comilla pegada detrás, no se sabe dónde acaba.
    if (after < line.length && line.charAt(after).trim() !== "") continue;
    const value = trimmed(written);
    // Sin texto detrás, la línea ya la leen las reglas de siempre.
    if (!TEXT.test(line.slice(head.length + value.length))) continue;
    if (!accepts(value, "call", namesPassword(name)) || NUMBERED_WORD.test(value)) continue;
    if (SIGNS.test(value) && isCode(value, line.slice(head.length))) continue;
    found.push({ start: at + head.length, end: at + head.length + value.length, group: null });
  }
  return found;
}

/** Lo que además hay que tapar en un comentario. `read`: las reglas de siempre sobre un texto. */
export function commentKeys(text: string, read: (view: string) => readonly Finding[]): Finding[] {
  const view = unmarked(text);
  const seen = view?.text ?? text;
  const inView = [...(view ? read(seen) : []), ...below(seen), ...leading(seen)];
  return inView.map(({ start, end, group }) => ({
    start: view ? view.place(start) : start,
    end: view ? view.place(end - 1) + 1 : end,
    group,
    added: true,
  }));
}
