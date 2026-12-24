// Texto del código dentro de Markdown (R21 de la 1.6). Todo se escapa, y solo se deja como Markdown lo
// que aquí se vuelve a construir: código, listas, negrita y enlaces seguros. Se recorre una vez y
// ninguna expresión puede retroceder sin límite.

export interface TextContext {
  /** Los títulos de la página: un enlace `#` a otro sitio se queda en texto. */
  anchors?: ReadonlySet<string>;
  /** En una celda, también las `|` de dentro del código parten la fila. */
  table?: boolean;
}

/** Saltos de línea de un solo tipo y sin caracteres de control. */
export const clean = (text: string): string =>
  text.replace(/\r\n?/g, "\n").replace(/(?![\t\n])\p{Cc}|\p{Cs}/gu, "");

/** En una línea y sin espacios de más: lo que se lee en un título o en una celda. */
export const flat = (text: string): string => clean(text).replace(/\s+/g, " ").trim();

function longestRun(text: string): number {
  let longest = 0;
  for (const [run] of text.matchAll(/`+/g)) longest = Math.max(longest, run.length);
  return longest;
}

export function codeSpan(text: string, table = false): string {
  const content = flat(text);
  if (content === "") return "";
  const fence = "`".repeat(longestRun(content) + 1);
  const pad = content.startsWith("`") || content.endsWith("`") ? " " : "";
  const span = `${fence}${pad}${content}${pad}${fence}`;
  return table ? span.replaceAll("|", "\\|") : span;
}

/** Con una valla más larga que cualquiera que haya dentro. */
export function fenced(content: string, info: string): string {
  const body = clean(content);
  const fence = "`".repeat(Math.max(longestRun(body) + 1, 3));
  return `${fence}${info}\n${body}\n${fence}`;
}

const tableRow = (cells: string[]) => `| ${cells.join(" | ")} |`;

/** Las celdas llegan ya escapadas. */
export function table(headers: string[], rows: string[][]): string {
  return [tableRow(headers), tableRow(headers.map(() => "---")), ...rows.map(tableRow)].join("\n");
}

const encodeName = (name: string) =>
  encodeURIComponent(name).replace(
    /[()'*!]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** Una ruta para un enlace, con cada tramo escapado. Los sustitutos sueltos harían lanzar. */
export const encodePath = (path: string): string =>
  path
    .replace(/\p{Cs}/gu, "\uFFFD")
    .split("/")
    .map(encodeName)
    .join("/");

/** Los que se pueden poner tras la valla. Otros, como `mermaid`, dibujan en vez de enseñar. */
const INFO =
  /^(?:ts|tsx|js|jsx|javascript|typescript|json|sh|bash|shell|html|css|sql|yaml|yml|python|py|csharp|cs|text|diff|md|markdown|xml|toml|ini)$/i;

export const fenceInfo = (info: string): string => (INFO.test(info) ? info : "");

const ESCAPED: Record<string, string> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  "[": "\\[",
  "]": "\\]",
  "\\": "\\\\",
  "|": "\\|",
  $: "\\$",
};

/** Con tope en las dos partes: cada `[` mira como mucho esto. */
const LINK = /\[([^[\]]{1,500})\]\(([^()\s]{1,2000})\)/y;

const encodeChar = (char: string) =>
  `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`;

/** `null` si no es de los que se admiten. */
function safeUrl(url: string, anchors: ReadonlySet<string> | undefined): string | null {
  const isSafe = /^(?:https?:\/\/|mailto:)/i.test(url)
    ? true
    : url.startsWith("#") && anchors?.has(url.slice(1)) === true;
  return isSafe ? url.replace(/[<>\\"'`|]/g, encodeChar) : null;
}

/** Dónde se cierra cada tira de acentos graves: en la siguiente de la misma longitud. */
function codeRuns(line: string) {
  const runs = [...line.matchAll(/`+/g)].map(({ 0: run, index }) => ({
    start: index,
    end: index + run.length,
  }));
  const closers = new Map<number, number>();
  const next = new Map<number, number>();
  for (let at = runs.length - 1; at >= 0; at -= 1) {
    const { start, end } = runs[at] as { start: number; end: number };
    const closer = next.get(end - start);
    if (closer !== undefined) closers.set(start, closer);
    next.set(end - start, end);
  }
  return { runs: new Map(runs.map(({ start, end }) => [start, end])), closers };
}

/** Una línea de texto, sin nada que abra un bloque. */
export function inline(line: string, context: TextContext = {}): string {
  const { runs, closers } = codeRuns(line);
  const parts: string[] = [];
  let at = 0;
  while (at < line.length) {
    const char = line.charAt(at);
    if (char === "`") {
      // Dentro de un enlace ya consumido puede empezar a mitad de una tira.
      const end = runs.get(at) ?? at + 1;
      const closer = closers.get(at);
      if (closer === undefined) {
        parts.push("\\`".repeat(end - at));
        at = end;
      } else {
        const span = line.slice(at, closer);
        parts.push(context.table ? span.replaceAll("|", "\\|") : span);
        at = closer;
      }
      continue;
    }
    if (char === "[") {
      LINK.lastIndex = at;
      const found = LINK.exec(line);
      const url = found && safeUrl(found[2] ?? "", context.anchors);
      if (found && url !== null) {
        // La etiqueta no lleva corchetes: dentro no puede haber otro enlace.
        parts.push(`[${inline(found[1] ?? "", context)}](${url})`);
        at = LINK.lastIndex;
        continue;
      }
    }
    // Delante de un enlace, lo haría imagen.
    if (char === "!" && line.charAt(at + 1) === "[") {
      parts.push("\\!");
      at += 1;
      continue;
    }
    // GitHub enlaza solas también estas direcciones.
    const isScheme = char === ":" && /(?:xmpp|ftp)$/i.test(line.slice(Math.max(at - 4, 0), at));
    parts.push(isScheme ? "&#58;" : (ESCAPED[char] ?? char));
    at += 1;
  }
  return parts.join("");
}

/** Marcas de lista, una o varias seguidas. */
const MARKER = /(?:[-*+]|\d{1,9}[.)])[ \t]+/y;
/** Subrayado de título, raya o separador de tabla. */
const RULE = /^[-=:|*_+ \t]+$/;

/** El principio de una línea, donde unos pocos signos abren un bloque. */
function lineStart(line: string, context: TextContext): string {
  if (RULE.test(line)) return line.replace(/[-=:|*_+]/g, "\\$&");
  const text = inline(line, context);
  return line.startsWith("#") || line.startsWith("~~~") ? `\\${text}` : text;
}

/** Un texto en un párrafo o en un elemento de lista: nada al principio abre un bloque. */
export const paragraph = (text: string): string =>
  lineStart(flat(text), {})
    .replace(/^([-+*])(?= |$)/, "\\$1")
    .replace(/^(\d{1,9})([.)])(?= |$)/, "$1\\$2");

function listItem(line: string, context: TextContext): string | null {
  let end = 0;
  MARKER.lastIndex = 0;
  while (MARKER.test(line)) end = MARKER.lastIndex;
  if (end === 0 || end === line.length) return null;
  return line.slice(0, end) + lineStart(line.slice(end), context);
}

function indentOf(line: string): number {
  let width = 0;
  for (let at = 0; at < line.length; at += 1) {
    const char = line.charAt(at);
    if (char === " ") width += 1;
    else if (char === "\t") width += 4 - (width % 4);
    else break;
  }
  return width;
}

// `[\s\S]` y no `.`: con un separador de línea en medio, `.` no llegaría al final y retrocedería.
const OPENING = /^(?:(`{3,})([^`]*)|(~{3,})([\s\S]*))$/;

/** Sin hasta `width` espacios del principio. */
function dedent(line: string, width: number): string {
  let at = 0;
  while (at < width && (line.charAt(at) === " " || line.charAt(at) === "\t")) at += 1;
  return line.slice(at);
}

/**
 * De cada línea, la valla de cierre más larga de cada signo que hay de ella en adelante: así se sabe
 * si una valla se cierra sin buscarlo.
 */
function longestClosers(lines: readonly string[]): Record<string, Int32Array> {
  const longest = { "`": new Int32Array(lines.length + 1), "~": new Int32Array(lines.length + 1) };
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const line = (lines[at] as string).trim();
    for (const [sign, after] of Object.entries(longest)) {
      after[at] = Math.max(after[at + 1] as number, isFenceOf(line, sign) ? line.length : 0);
    }
  }
  return longest;
}

const isFenceOf = (line: string, sign: string) => line !== "" && line === sign.repeat(line.length);

function closingFence(lines: readonly string[], from: number, open: string): number {
  for (let at = from; at < lines.length; at += 1) {
    const line = (lines[at] as string).trim();
    if (line.length >= open.length && isFenceOf(line, open.charAt(0))) return at;
  }
  return -1;
}

/** Un comentario de varias líneas. */
export function blocks(text: string, context: TextContext = {}): string {
  const lines = clean(text).split("\n");
  const out: string[] = [];
  const closers = longestClosers(lines);
  let inList = false;
  let afterBlank = true;

  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] as string;
    const content = line.trim();
    const indent = indentOf(line);
    const opening = OPENING.exec(content);
    if (opening) {
      const fence = opening[1] ?? opening[3] ?? "";
      if ((closers[fence.charAt(0)]?.[at + 1] ?? 0) >= fence.length) {
        const close = closingFence(lines, at + 1, fence);
        const body = lines.slice(at + 1, close).map((inside) => dedent(inside, indent));
        const info = fenceInfo((opening[2] ?? opening[4] ?? "").trim());
        out.push("", fenced(body.join("\n"), info), "");
        at = close;
        afterBlank = true;
        continue;
      }
    }
    if (content === "") {
      out.push("");
      afterBlank = true;
      continue;
    }
    if (!inList && afterBlank && indent >= 4) {
      let end = at;
      let last = at;
      while (end < lines.length) {
        const inside = lines[end] as string;
        if (inside.trim() !== "") {
          if (indentOf(inside) < 4) break;
          last = end;
        }
        end += 1;
      }
      const body = lines.slice(at, last + 1).map((inside) => dedent(inside, 4));
      out.push(fenced(body.join("\n"), ""), "");
      at = last;
      continue;
    }
    const item = listItem(content, context);
    if (item !== null) {
      out.push(" ".repeat(inList ? Math.min(indent, 8) : 0) + item);
      inList = true;
    } else {
      if (indent === 0 && afterBlank) inList = false;
      out.push((inList && indent >= 2 ? "  " : "") + lineStart(content, context));
    }
    afterBlank = false;
  }

  // Sin líneas en blanco de más fuera del código.
  const joined: string[] = [];
  for (const line of out) {
    if (line === "" && (joined.length === 0 || joined.at(-1) === "")) continue;
    joined.push(line);
  }
  while (joined.at(-1) === "") joined.pop();
  return joined.join("\n");
}
