// Los títulos de un README existente y si se queda algo sin cerrar. Los bloques los lee
// `markdown-it`; aquí queda lo que decide por dónde se puede cortar (R21 y R24).
import MarkdownIt from "markdown-it";

export interface Heading {
  /** Dónde empieza su línea; con subrayado, la primera del título. */
  offset: number;
  level: number;
  /** Tal como está escrito. */
  text: string;
  /** Uno plegado en un `<details>` cuenta como tema, pero no se corta por él. */
  isCuttable: boolean;
}

export interface Scan {
  headings: Heading[];
  /** Queda abierto algo que se tragaría lo que se escriba detrás. */
  isOpen: boolean;
  /** Dónde acaban la cabecera YAML y los comentarios del principio; `0` si no los hay. */
  preambleEnd: number;
}

let built: InstanceType<typeof MarkdownIt> | null = null;

/** Se crea al unir el primer README: importar el motor no lo paga. */
function parser(): InstanceType<typeof MarkdownIt> {
  if (built) return built;
  // Solo los bloques, con las tablas de GitHub: sin ellas, una raya debajo parecería un subrayado.
  // El tope de anidamiento es el de la biblioteca por defecto: con el de `commonmark`, 20, se
  // pierde todo lo que sigue a una lista de diez niveles.
  const created = new MarkdownIt("commonmark", { maxNesting: 100 }).enable("table");
  created.core.ruler.enableOnly(["normalize", "block"]);

  // De una cita no se usa nada de dentro, y cada cita metida en otra vuelve a recorrer sus líneas:
  // 1 MB detrás de cien `>` no cabe en el tiempo de R25. Las hondas no se miran por dentro.
  const tokenize = created.block.tokenize.bind(created.block);
  created.block.tokenize = (state, startLine, endLine) => {
    if (state.parentType === "blockquote" && state.level > 2) state.line = endLine;
    else tokenize(state, startLine, endLine);
  };
  built = created;
  return created;
}

/** Un título que se añade al final: si no sale como tal, algo sigue abierto y se lo traga. */
const SENTINEL = "\n\n# fin";
/** De un título subrayado de varias líneas basta con las primeras. */
const TITLE_LINES = 3;

const DETAILS = /<(\/?)details(?![A-Za-z0-9-])/gi;
const PREFORMATTED = /^[ \t]*<(?:pre|script|style|textarea)(?=[ \t\n>]|$)/i;
const FRONT_MATTER_START = /^---[ \t]*$/;
const FRONT_MATTER_END = /^(?:---|\.\.\.)[ \t]*$/;
/** Una línea en blanco para Markdown: solo espacios y tabuladores. */
const BLANK = /^[ \t]*$/;

/** El texto sin sus códigos en línea, que se cierran con tantos acentos como los abren. */
function withoutCode(text: string): string {
  const runs = [...text.matchAll(/`+/g)];
  const closers: (number | undefined)[] = [];
  const next = new Map<number, number>();
  for (let at = runs.length - 1; at >= 0; at -= 1) {
    const length = (runs[at] as RegExpExecArray)[0].length;
    closers[at] = next.get(length);
    next.set(length, at);
  }
  const kept: string[] = [];
  let from = 0;
  for (let at = 0; at < runs.length; at += 1) {
    const closer = closers[at];
    if (closer === undefined) continue;
    const end = runs[closer] as RegExpExecArray;
    kept.push(text.slice(from, (runs[at] as RegExpExecArray).index));
    from = end.index + end[0].length;
    at = closer;
  }
  kept.push(text.slice(from));
  return kept.join(" ");
}

/** Con una barra delante que no es de otra barra: en un párrafo es un signo, no HTML. */
function isEscaped(text: string, at: number): boolean {
  let from = at;
  while (text.charAt(from - 1) === "\\") from -= 1;
  return (at - from) % 2 === 1;
}

/** Sin los comentarios que se cierran. `isProse`: ahí las barras escapan. */
function withoutComments(text: string, isProse = false): string {
  const kept: string[] = [];
  let at = 0;
  let from = 0;
  for (;;) {
    const open = text.indexOf("<!--", from);
    if (open >= 0 && isProse && isEscaped(text, open)) {
      from = open + 1;
      continue;
    }
    // `<!-->` ya es un comentario entero.
    const close = open < 0 ? -1 : text.indexOf("-->", open + 2);
    if (close < 0) break;
    kept.push(text.slice(at, open));
    at = close + 3;
    from = at;
  }
  kept.push(text.slice(at));
  return kept.join(" ");
}

/** Cuántos `<details>` quedan abiertos tras este texto. */
function detailsDepth(text: string, before: number, isProse = false): number {
  let depth = before;
  for (const match of text.matchAll(DETAILS)) {
    const isText = isProse ? isEscaped(text, match.index) : text.charAt(match.index - 1) === "\\";
    if (isText) continue;
    depth = match[1] === "/" ? Math.max(depth - 1, 0) : depth + 1;
  }
  return depth;
}

/** Dónde empieza cada línea, con los saltos que cuenta `markdown-it`: U+2028 no corta. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (const { 0: end, index } of text.matchAll(/\r\n?|\n/g)) starts.push(index + end.length);
  return starts;
}

export function scanMarkdown(source: string): Scan {
  const bom = source.startsWith("\uFEFF") ? 1 : 0;
  const length = source.length - bom;
  const text = source.slice(bom) + SENTINEL;
  const starts = lineStarts(text);
  const offsetOf = (line: number) => starts[line] ?? text.length;
  // Solo sin su salto: `trim` quitaría también U+FEFF o el espacio que no separa.
  const lineAt = (line: number) =>
    text.slice(offsetOf(line), offsetOf(line + 1)).replace(/(?:\r\n|\r|\n)$/, "");

  /** La primera línea que no es de la cabecera YAML. */
  function afterFrontMatter(): number {
    // Con una línea en blanco debajo, `---` es una raya.
    if (!FRONT_MATTER_START.test(lineAt(0)) || BLANK.test(lineAt(1))) return 0;
    for (let line = 1; offsetOf(line) < length; line += 1) {
      if (FRONT_MATTER_END.test(lineAt(line))) return line + 1;
    }
    return 0;
  }

  const first = afterFrontMatter();
  const tokens = parser().parse(text.slice(offsetOf(first)), {});

  let preamble = first;
  for (const { type, level, content, map } of tokens) {
    const isComment =
      type === "html_block" && level === 0 && withoutComments(content).trim() === "";
    if (!isComment || !map) break;
    preamble = first + map[1];
  }
  // Las líneas en blanco de detrás van con ellos.
  while (preamble > 0 && offsetOf(preamble) < length && BLANK.test(lineAt(preamble))) preamble += 1;

  const headings: Heading[] = [];
  let isEndSeen = false;
  /** Hasta dónde llega un comentario que un bloque de HTML deja abierto. */
  let hiddenUntil = -1;
  let quotes = 0;
  let details = 0;
  for (const [at, { type, tag, level, content, map }] of tokens.entries()) {
    if (type === "blockquote_open") quotes += 1;
    else if (type === "blockquote_close") quotes -= 1;
    else if (type === "heading_open" && level === 0 && map) {
      const offset = offsetOf(first + map[0]);
      if (offset > length) isEndSeen = true;
      // Un título de subrayado puede empezar en el propio `-->`: cortar allí lo dejaría dentro.
      else if (offset > hiddenUntil) {
        const title = tokens[at + 1]?.content.split("\n", TITLE_LINES).join(" ") ?? "";
        const isCuttable = details === 0;
        headings.push({
          offset: bom + offset,
          level: Number(tag.slice(1)),
          text: title,
          isCuttable,
        });
      }
    } else if (quotes > 0 || !content.includes("<")) {
      // Lo de una cita se cierra con ella.
    } else if (type === "inline") {
      details = detailsDepth(withoutComments(withoutCode(content), true), details, true);
    } else if (type === "html_block" && !PREFORMATTED.test(content)) {
      const visible = withoutComments(content);
      const open = visible.indexOf("<!--");
      details = detailsDepth(open < 0 ? visible : visible.slice(0, open), details);
      // Acaba el bloque y no el comentario: en la página sigue hasta el próximo `-->`. Lo que ya
      // se ha buscado no se vuelve a mirar, para que no sea cuadrático.
      if (open >= 0 && map && hiddenUntil < offsetOf(first + map[1])) {
        const close = text.indexOf("-->", offsetOf(first + map[1]));
        hiddenUntil = close < 0 ? Number.POSITIVE_INFINITY : close;
      }
    }
  }

  return {
    headings,
    isOpen: !isEndSeen || hiddenUntil === Number.POSITIVE_INFINITY || details > 0,
    preambleEnd: preamble > 0 ? bom + Math.min(offsetOf(preamble), length) : 0,
  };
}
