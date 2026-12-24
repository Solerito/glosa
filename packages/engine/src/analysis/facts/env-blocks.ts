// Lo que en un `.env` sigue abierto al acabar una línea: comillas, llaves, un documento en línea, un
// PEM o una barra final. Mientras algo lo esté, ninguna línea es un nombre. Ante la duda, sigue
// abierto.

export interface Block {
  quote: string | null;
  /** Lo entrecomillado empieza como un JSON; `null` mientras no se haya visto. */
  isJson: boolean | null;
  /** Las llaves de ese JSON, para no cerrar en una comilla suya sin escapar. */
  jsonDepth: number;
  triple: string | null;
  /** Los cierres que faltan fuera de comillas, el de dentro al final. */
  closers: string[];
  heredoc: string | null;
  isPem: boolean;
  isContinued: boolean;
}

export const newBlock = (): Block => ({
  quote: null,
  isJson: null,
  jsonDepth: 0,
  triple: null,
  closers: [],
  heredoc: null,
  isPem: false,
  isContinued: false,
});

export const isOpen = (block: Block): boolean =>
  block.quote !== null ||
  block.triple !== null ||
  block.closers.length > 0 ||
  block.heredoc !== null ||
  block.isPem ||
  block.isContinued;

export const BEGIN = "-----BEGIN";
const END = "-----END";
/** `<<EOF`, `<<-'EOF'`. */
const HEREDOC = /<<-?[ \t]*(["']?)([A-Za-z_]\w*)\1/y;

/** El cierre de cada apertura. Uno que no casa no cierra nada. */
const CLOSER = new Map([
  ["{", "}"],
  ["[", "]"],
  ["(", ")"],
]);

const isBlank = (char: string) => char === " " || char === "\t";

/** Detrás de la comilla que cierra un valor no queda más que un comentario. */
function endsValue(line: string, from: number, isNested: boolean): boolean {
  let at = from;
  while (isBlank(line.charAt(at)) || (isNested && ")]}".includes(line.charAt(at) || " "))) at += 1;
  return at >= line.length || line.charAt(at) === "#";
}

/** Busca el final de lo entrecomillado. Devuelve dónde sigue la línea, o -1. */
function closeQuote(block: Block, line: string, from: number): number {
  for (let at = from; at < line.length; at += 1) {
    const char = line.charAt(at);
    if (block.isJson === null && !isBlank(char)) block.isJson = char === "{" || char === "[";
    if (char === "\\") at += 1;
    else if (block.isJson && (char === "{" || char === "[")) block.jsonDepth += 1;
    else if (block.isJson && (char === "}" || char === "]")) block.jsonDepth -= 1;
    else if (char === block.quote && block.jsonDepth <= 0) {
      if (!endsValue(line, at + 1, block.closers.length > 0)) continue;
      block.quote = null;
      return at + 1;
    }
  }
  return -1;
}

/** La pareja de una comilla que no abre un valor, como las de `a "b" c`. */
function pairOf(line: string, from: number, quote: string): number {
  for (let at = from; at < line.length; at += 1) {
    if (line.charAt(at) === "\\") at += 1;
    else if (line.charAt(at) === quote) return at;
  }
  return -1;
}

/** En prosa los paréntesis no abren nada; en `$(…)` y `=(…)`, sí. */
const opens = (block: Block, char: string, before: string): boolean =>
  CLOSER.has(char) &&
  (char !== "(" || block.closers.length > 0 || before === "$" || before === "=");

/** Lo que no está entrecomillado, desde `from`. `valueAt` es donde empieza el valor. */
function scanBare(block: Block, line: string, from: number, valueAt: number): void {
  const lastEnd = line.lastIndexOf(END);
  for (let at = from; at < line.length; at += 1) {
    const char = line.charAt(at);
    if (char === "\\") {
      if (at === line.length - 1) block.isContinued = true;
      at += 1;
    } else if (char === "#" && (at === 0 || isBlank(line.charAt(at - 1)))) return;
    else if (char === '"' || char === "'" || char === "`") {
      const triple = char.repeat(3);
      if (char !== "`" && line.startsWith(triple, at)) {
        const end = line.indexOf(triple, at + 3);
        if (end < 0) {
          block.triple = triple;
          return;
        }
        at = end + 2;
        continue;
      }
      const pair = at === valueAt ? -1 : pairOf(line, at + 1, char);
      if (pair >= 0) {
        at = pair;
        continue;
      }
      Object.assign(block, { quote: char, isJson: null, jsonDepth: 0 });
      const end = closeQuote(block, line, at + 1);
      if (end < 0) return;
      at = end - 1;
    } else if (char === "<" && line.charAt(at + 1) === "<") {
      HEREDOC.lastIndex = at;
      // `<<<` es otra cosa: no abre nada.
      const found = line.charAt(at + 2) === "<" ? null : HEREDOC.exec(line);
      if (found) block.heredoc = found[2] ?? null;
      at = found ? HEREDOC.lastIndex - 1 : at + 2;
    } else if (char === "-" && line.startsWith(BEGIN, at)) {
      const end = at < lastEnd ? line.indexOf(END, at) : -1;
      if (end < 0) {
        block.isPem = true;
        return;
      }
      at = end + END.length - 1;
    } else if (char === block.closers.at(-1)) block.closers.pop();
    else if (opens(block, char, line.charAt(at - 1))) block.closers.push(CLOSER.get(char) ?? "");
  }
}

/** Lee `line` desde `from` y deja en `block` lo que quede abierto. */
export function scanLine(block: Block, line: string, from: number, valueAt: number): void {
  block.isContinued = false;
  if (block.heredoc !== null) {
    if (line.trim() === block.heredoc) block.heredoc = null;
    return;
  }
  if (block.isPem) {
    block.isPem = !line.includes(END);
    return;
  }
  let at = from;
  if (block.quote !== null) at = closeQuote(block, line, at);
  if (at >= 0 && block.triple !== null) {
    const end = line.indexOf(block.triple, at);
    if (end >= 0) block.triple = null;
    at = end < 0 ? -1 : end + 3;
  }
  if (at >= 0) scanBare(block, line, at, valueAt);
}
