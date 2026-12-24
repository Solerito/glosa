/** De un archivo y sus tonos a las líneas que pinta `AnnotatedCode`. */
import type { CodeLine } from "../components/annotated-code";

export interface Token {
  start: number;
  end: number;
  /** La captura de `highlights.scm`, sin la arroba. */
  name: string;
}

/** Una línea más larga no se pinta entera: maquetarla dejaría la página parada. */
export const MAX_LINE = 5000;

const STRONG = new Set(["keyword", "string", "number", "boolean", "constant", "escape"]);

/** Tres tonos: comentario, palabra clave o literal, y el resto. */
export function toneOf(name: string): "plain" | "quiet" | "strong" {
  const [kind = "", detail] = name.split(".");
  if (kind === "comment") return "quiet";
  // `constant` a secas es cualquier nombre en mayúsculas; solo las del lenguaje son literales.
  if (kind === "constant") return detail === "builtin" ? "strong" : "plain";
  return STRONG.has(kind) ? "strong" : "plain";
}

/** Dónde empieza cada línea, en posiciones de la cadena. */
export function lineStarts(source: string): number[] {
  const starts = [0];
  for (let at = source.indexOf("\n"); at !== -1; at = source.indexOf("\n", at + 1)) {
    starts.push(at + 1);
  }
  return starts;
}

type Tone = CodeLine["segments"][number]["tone"];

/** El primer token que acaba después de `position`. */
function firstAfter(tokens: readonly Token[], position: number): number {
  let low = 0;
  let high = tokens.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((tokens[middle]?.end ?? 0) <= position) low = middle + 1;
    else high = middle;
  }
  return low;
}

function segmentsOf(
  source: string,
  start: number,
  end: number,
  tokens: readonly Token[],
  cut: (left: number) => string,
): CodeLine["segments"] {
  const shown = Math.min(end, start + MAX_LINE);
  const segments: CodeLine["segments"] = [];
  let at = start;
  const push = (to: number, tone: Tone) => {
    if (to <= at) return;
    const previous = segments.at(-1);
    const text = source.slice(at, to);
    if (previous?.tone === tone) previous.text += text;
    else segments.push({ text, tone });
    at = to;
  };
  for (let index = firstAfter(tokens, start); index < tokens.length; index += 1) {
    const token = tokens[index] as Token;
    if (token.start >= shown) break;
    push(token.start, "plain");
    push(Math.min(token.end, shown), toneOf(token.name));
  }
  push(shown, "plain");
  if (shown < end) segments.push({ text: cut(end - shown), tone: "quiet" });
  return segments;
}

/**
 * Las líneas `first` a `last`, desde 1 y ambas incluidas. Los trozos de cada una se calculan al
 * pintarla: de un archivo largo solo se pinta lo que se ve.
 */
export function codeLines(
  source: string,
  starts: readonly number[],
  first: number,
  last: number,
  tokens: readonly Token[],
  cut: (left: number) => string,
): CodeLine[] {
  const lines: CodeLine[] = [];
  for (let number = first; number <= Math.min(last, starts.length); number += 1) {
    const start = starts[number - 1] as number;
    const next = starts[number];
    let end = next === undefined ? source.length : next - 1;
    if (end > start && source[end - 1] === "\r") end -= 1;
    let segments: CodeLine["segments"] | undefined;
    lines.push({
      length: Math.min(end - start, MAX_LINE),
      get segments() {
        segments ??= segmentsOf(source, start, end, tokens, cut);
        return segments;
      },
    });
  }
  return lines;
}
