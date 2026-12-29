// Texto del código dentro de Markdown (R21 de la 1.6). Manda cómo se lee al pintarlo: el comentario se
// parte en bloques y cada párrafo se lee entero, porque un código o un enlace pueden cruzar de línea.
// Todo se escapa, y solo se deja como Markdown lo que aquí se reconoce: código, listas, cursiva y
// negrita escritas a propósito y enlaces seguros. Cada texto se recorre una vez y ninguna expresión
// puede retroceder sin límite.

export interface TextContext {
  /** Los títulos de la página: un enlace `#` a otro sitio se queda en texto. */
  anchors?: ReadonlySet<string>;
  /** En una celda, también las `|` de dentro del código parten la fila. */
  table?: boolean;
  /** Dentro de la etiqueta de un enlace no puede haber otro. */
  isLabel?: boolean;
  /**
   * Un visor puede leer lo de la etiqueta como una dirección y seguir más allá del enlace hasta un
   * acento grave: las de dentro se cortan.
   */
  cutsUrls?: boolean;
  /** Ni cursiva ni negrita: el texto no es un comentario escrito en Markdown. */
  isLiteral?: boolean;
  /**
   * De un comentario XML: un bloque de código pegado a un elemento de lista, sin línea en blanco, es
   * suyo, y lo que lo sigue también.
   */
  isGlued?: boolean;
}

/** Saltos de línea de un solo tipo y sin caracteres de control. */
export const clean = (text: string): string =>
  text.replace(/\r\n?/g, "\n").replace(/(?![\t\n])\p{Cc}|\p{Cs}/gu, "");

/** En una línea y sin espacios de más: lo que se lee en un título o en una celda. */
export const flat = (text: string): string => clean(text).replace(/\s+/g, " ").trim();

/** En una línea, sin tocar los espacios de dentro: en un texto entre comillas, cuentan. */
export const oneLine = (text: string): string =>
  clean(text)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");

function longestRun(text: string): number {
  let longest = 0;
  for (const [run] of text.matchAll(/`+/g)) longest = Math.max(longest, run.length);
  return longest;
}

export function codeSpan(text: string, table = false): string {
  const content = oneLine(text);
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
/** `<https://…>`: ya es un enlace. */
const AUTOLINK = /<((?:https?:\/\/|mailto:)[^\s<>`\\]*)>/iy;
/** Una dirección suelta, hasta el primer signo que habría que escapar. */
const URL_AT = /(?:https?:\/\/|mailto:|www\.)[^\s<>`\\[\]|$*]*/iy;
/** Blancos y controles: hasta aquí puede llegar lo que un visor con `linkify` toma por dirección. */
const URL_BREAK = /[\p{Z}\p{Cc}]/gu;
/** Lo que un visor leería como otro signo: `&copy;`, `&#35;`. */
const ENTITY = /&(?=(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});)/g;
/** Lo que va entre el `&` y el `;` de una entidad. */
const ENTITY_NAME = /^(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31})$/;
const MAX_ENTITY = 34;
/** Un `_` que no está entre letras o cifras puede abrir o cerrar cursiva. */
const LOOSE_UNDERSCORE = /(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/u;
/** Subrayado de título, raya o separador de tabla. */
const RULE = /^[-=:|*_+ \t]+$/;

const encodeChar = (char: string) =>
  `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`;

/** Se ve igual, pero corta lo que un visor tomaría por una dirección. */
const encodeEntity = (char: string) => `&#${char.charCodeAt(0)};`;

/** `null` si no es de los que se admiten. */
function safeUrl(url: string, anchors: ReadonlySet<string> | undefined): string | null {
  const isSafe = /^(?:https?:\/\/|mailto:)/i.test(url)
    ? true
    : url.startsWith("#") && anchors?.has(url.slice(1)) === true;
  // Un `!` ante `[` se leería como el principio de una imagen.
  return isSafe ? url.replace(/[<>\\"'`|]|!(?=\[)/g, encodeChar) : null;
}

/** Dónde se cierra cada tira de acentos graves: en la siguiente de la misma longitud. */
function codeRuns(text: string) {
  const runs = [...text.matchAll(/`+/g)].map(({ 0: run, index }) => ({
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

/** El carácter que empieza en `at`, o el que acaba justo antes; `""` si no hay. */
const charAt = (text: string, at: number) => {
  const code = text.codePointAt(at);
  return code === undefined ? "" : String.fromCodePoint(code);
};
const charBefore = (text: string, at: number) => {
  if (at === 0) return "";
  const low = text.charCodeAt(at - 1);
  return charAt(text, low >= 0xdc00 && low <= 0xdfff && at > 1 ? at - 2 : at - 1);
};

const isSpace = (char: string) => char === "" || /\s/u.test(char);
const isWord = (char: string) => /[\p{L}\p{N}]/u.test(char);
const isOneOf = (char: string, signs: string) => char !== "" && signs.includes(char);

const QUOTES = "\"'«“‘";

/** Si, sin escapar, Markdown podría abrir o cerrar algo con ellos (CommonMark). */
function flanking(sign: string, before: string, after: string) {
  const isPunct = (char: string) => /[\p{P}\p{S}]/u.test(char);
  const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
  const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
  if (sign === "*") return { canOpen: left, canClose: right };
  return {
    canOpen: left && (!right || isPunct(before)),
    canClose: right && (!left || isPunct(after)),
  };
}

/**
 * Si unos `*` o `_` pueden abrir o cerrar cursiva o negrita escritas a propósito. Más estrecho que
 * Markdown: `2*pi`, `lib/*`, `'*'` o `(***)` no lo son.
 */
function intent(sign: string, length: number, before: string, after: string) {
  const other = sign === "*" ? "_" : "*";
  const opens =
    (isSpace(before) || isOneOf(before, `([{-—–:;,>¿¡${QUOTES}`) || before === other) &&
    (isWord(after) ||
      isOneOf(after, `([{<$#@¿¡\`${QUOTES}`) ||
      after === other ||
      (length > 1 && after === ".")) &&
    (!isOneOf(after, QUOTES) || isSpace(before));
  const closes =
    (isWord(before) || isOneOf(before, ".,;:!?)]}\"'»”’…%+-`>#") || before === other) &&
    (isSpace(after) ||
      isOneOf(after, ".,;:!?([{)]}\"'»”’-—–…<") ||
      after === other ||
      (length > 1 && isWord(after)));
  return { opens, closes };
}

interface Delimiter {
  /** Su trozo en la salida. */
  part: number;
  sign: string;
  length: number;
  opens: boolean;
  closes: boolean;
  canOpen: boolean;
  canClose: boolean;
  /** Los blancos vistos antes: dos `__` sin ninguno en medio rodean un nombre, como `__init__`. */
  spaces: number;
}

/**
 * Empareja lo escrito a propósito y escapa lo demás que Markdown emparejaría: lo que puede abrir y
 * tiene después quien lo cierre, y lo que cerraría antes de tiempo un par de los que se quedan. Uno
 * suelto, como el `-p***` de una clave tapada, se queda como está.
 */
function settle(parts: string[], delimiters: readonly Delimiter[]): void {
  const openers = new Set<number>();
  const closers = new Set<number>();
  /** De cada signo y longitud, los que esperan cierre. */
  const open = new Map<string, number[]>();
  delimiters.forEach((delimiter, at) => {
    const { sign, length, opens, closes, spaces } = delimiter;
    if (length > 3) return;
    const key = sign + length;
    const stack = open.get(key) ?? [];
    open.set(key, stack);
    const from = closes ? stack.at(-1) : undefined;
    if (from !== undefined) {
      stack.pop();
      if (sign === "_" && length > 1 && delimiters[from]?.spaces === spaces) return;
      openers.add(from);
      closers.add(at);
      // Lo que quedó abierto dentro ya no puede cerrarse fuera.
      for (const others of open.values()) {
        while ((others.at(-1) ?? -1) > from) others.pop();
      }
    } else if (opens) stack.push(at);
  });

  const escaped = new Set<number>();
  /** Cuántos pares de cada signo están abiertos. */
  const inside = new Map<string, number>();
  delimiters.forEach(({ sign, canClose }, at) => {
    const depth = inside.get(sign) ?? 0;
    if (openers.has(at)) inside.set(sign, depth + 1);
    else if (closers.has(at)) inside.set(sign, depth - 1);
    else if (canClose && depth > 0) escaped.add(at);
  });
  const closable = new Set<string>();
  for (let at = delimiters.length - 1; at >= 0; at -= 1) {
    const { sign, canOpen, canClose } = delimiters[at] as Delimiter;
    if (canOpen && closable.has(sign) && !openers.has(at) && !closers.has(at)) escaped.add(at);
    if (canClose) closable.add(sign);
  }
  for (const at of escaped) {
    const { part, sign, length } = delimiters[at] as Delimiter;
    parts[part] = `\\${sign}`.repeat(length);
  }
}

/** Los tramos sin blancos con una barra ante una letra o una cifra: rutas o expresiones regulares. */
function pathWords(text: string): { start: number; end: number }[] {
  if (!text.includes("\\")) return [];
  return [...text.matchAll(/\S+/g)].flatMap(({ 0: word, index }) =>
    /\\[\p{L}\p{N}]/u.test(word) ? [{ start: index, end: index + word.length }] : [],
  );
}

/**
 * Si hay un acento grave entre `at` y el siguiente blanco: un visor que enlaza solo puede
 * llevárselo con la dirección, y lo que iba como código quedaría suelto. Las preguntas llegan en
 * orden, así que en total es una pasada.
 */
function tickAhead(text: string): (at: number) => boolean {
  let tick = -1;
  let gap = -1;
  return (at) => {
    if (tick < at) {
      tick = text.indexOf("`", at);
      if (tick < 0) tick = Number.POSITIVE_INFINITY;
    }
    if (gap < at) {
      URL_BREAK.lastIndex = at;
      gap = URL_BREAK.exec(text)?.index ?? Number.POSITIVE_INFINITY;
    }
    return tick < gap;
  };
}

/** Un enlace cuyo texto es la propia dirección, para la que no se puede escribir suelta. */
function selfLink(url: string, context: TextContext): string | null {
  const target = safeUrl(url, context.anchors);
  if (target === null) return null;
  const escaped = target.replace(ENTITY, "&amp;").replace(/[()]/g, encodeChar);
  return `[${write(url, { ...context, isLabel: true }, null)}](${escaped})`;
}

/** Dónde empieza la entidad que acaba en el `;` de `at`; `-1` si no acaba ninguna. */
function entityStart(text: string, at: number): number {
  let from = at - 1;
  while (from > at - MAX_ENTITY && /[#0-9A-Za-z]/.test(text.charAt(from))) from -= 1;
  return text.charAt(from) === "&" && ENTITY_NAME.test(text.slice(from + 1, at)) ? from : -1;
}

/** Los signos del final de una frase no son de la dirección, ni las entidades. */
function urlEnd(url: string, isWrapped: boolean): string {
  let opened = 0;
  for (const char of url) opened += char === "(" ? 1 : char === ")" ? -1 : 0;
  let end = url.length;
  while (end > 0) {
    const char = url.charAt(end - 1);
    const entity = char === ";" ? entityStart(url, end - 1) : -1;
    if (entity >= 0) {
      end = entity;
      continue;
    }
    if (char === ")" && opened < 0) opened += 1;
    else if (!".,;:!?'\"".includes(char) && !(char === "_" && isWrapped)) break;
    end -= 1;
  }
  return url.slice(0, end);
}

/**
 * El texto de un párrafo o de una línea. Con `prefixes`, cada línea puede abrir un bloque: se vigila
 * su principio y se le pone delante el suyo.
 */
function write(text: string, context: TextContext, prefixes: readonly string[] | null): string {
  const { runs, closers } = codeRuns(text);
  const paths = pathWords(text);
  const isGluedAt = tickAhead(text);
  const parts: string[] = [];
  const delimiters: Delimiter[] = [];
  let at = 0;
  let line = 0;
  let spaces = 0;
  let path = 0;
  let isStart = prefixes !== null;

  /** El único sitio que añade enlaces: con un `!` delante serían imágenes. */
  const addLink = (markdown: string) => {
    if (parts.at(-1) === "!") parts[parts.length - 1] = "\\!";
    parts.push(markdown);
  };

  /** Lo que se consume de una vez, ya en una sola línea. */
  const skip = (end: number) => {
    for (; at < end; at += 1) if (text.charAt(at) === "\n") line += 1;
  };

  while (at < text.length) {
    const char = text.charAt(at);
    if (isStart) {
      isStart = false;
      const next = text.indexOf("\n", at);
      const source = text.slice(at, next < 0 ? text.length : next);
      if (RULE.test(source)) {
        parts.push(source.replace(/[-=:|*_+]/g, "\\$&"));
        at += source.length;
        continue;
      }
      if (source.startsWith("#")) parts.push("\\");
      // Seguido de su párrafo, un `2)` detrás de una lista abre otra, y su `#` sería un título.
      const marked = markerLength(source);
      if (marked > 0 && source.charAt(marked) === "#") {
        parts.push(`${source.slice(0, marked)}\\`);
        at += marked;
        continue;
      }
    }
    if (char === "\n") {
      line += 1;
      spaces += 1;
      parts.push(`\n${prefixes?.[line] ?? ""}`);
      isStart = prefixes !== null;
      at += 1;
      continue;
    }
    if (char === "`") {
      // Dentro de un enlace ya consumido puede empezar a mitad de una tira.
      const end = runs.get(at) ?? at + 1;
      const closer = closers.get(at);
      if (closer === undefined) {
        parts.push("\\`".repeat(end - at));
        at = end;
      } else {
        const span = text.slice(at, closer).replaceAll("\n", " ");
        parts.push(context.table ? span.replaceAll("|", "\\|") : span);
        skip(closer);
      }
      continue;
    }
    if (char === "\\") {
      const sign = text.charAt(at + 1);
      while ((paths[path]?.end ?? Number.POSITIVE_INFINITY) <= at) path += 1;
      const isPath = (paths[path]?.start ?? Number.POSITIVE_INFINITY) <= at;
      const isGlob =
        isWord(charBefore(text, at)) && text.charAt(at + 2) === "." && isWord(charAt(text, at + 3));
      // `\*` y `\_` son el signo, como en Markdown; en una ruta o en un ejemplo, la barra es de verdad.
      if ((sign === "*" || sign === "_") && !isPath && !isGlob && !context.isLiteral) {
        parts.push(`\\${sign}`);
        at += 2;
        continue;
      }
    }
    if (char === "[") {
      LINK.lastIndex = at;
      const found = LINK.exec(text);
      const url = found && safeUrl(found[2] ?? "", context.anchors);
      if (found && url !== null) {
        // La etiqueta no lleva corchetes: dentro no puede haber otro enlace.
        const label = (found[1] ?? "").replaceAll("\n", " ");
        const cutsUrls = isGluedAt(at + 1 + label.length);
        addLink(`[${write(label, { ...context, isLabel: true, cutsUrls }, null)}](${url})`);
        skip(LINK.lastIndex);
        continue;
      }
    }
    // Una dirección se escribe tal cual: un visor que la enlaza solo se llevaría un `&amp;` detrás.
    if (char === "<" && !context.isLabel) {
      AUTOLINK.lastIndex = at;
      const found = AUTOLINK.exec(text);
      const cutsUrls = !!found && isGluedAt(at);
      const link = found && selfLink(found[1] ?? "", { ...context, cutsUrls });
      if (link) {
        addLink(link);
        at = AUTOLINK.lastIndex;
        continue;
      }
    }
    if (!context.isLabel && isOneOf(char.toLowerCase(), "hmw") && !isWord(charBefore(text, at))) {
      URL_AT.lastIndex = at;
      const found = URL_AT.exec(text)?.[0];
      if (found) {
        const url = urlEnd(found, charBefore(text, at) === "_");
        const isGlued = isGluedAt(at);
        // Con un `_` suelto, fuera de un enlace podría ser cursiva.
        const link =
          (isGlued || LOOSE_UNDERSCORE.test(url)) && !/^www\./i.test(url)
            ? selfLink(url, { ...context, cutsUrls: isGlued })
            : null;
        const plain = url.replace(ENTITY, "&amp;");
        if (link) addLink(link);
        // Dentro puede haber otra dirección: se cortan todas.
        else parts.push(isGlued ? plain.replace(/:|(?<=www)\./gi, encodeEntity) : plain);
        at += url.length;
        continue;
      }
    }
    // GitHub y otros visores tachan con `~`: nada se tacha a propósito.
    if (char === "~") {
      let end = at + 1;
      while (text.charAt(end) === "~") end += 1;
      const { canOpen, canClose } = flanking("*", charBefore(text, at), charAt(text, end));
      // Tres o más al principio de una línea abrirían además una valla.
      const isFence =
        prefixes !== null && end - at > 2 && (at === 0 || text.charAt(at - 1) === "\n");
      parts.push(canOpen || canClose || isFence ? "\\~".repeat(end - at) : text.slice(at, end));
      at = end;
      continue;
    }
    if (char === "*" || char === "_") {
      let end = at + 1;
      while (text.charAt(end) === char) end += 1;
      const before = charBefore(text, at);
      const after = charAt(text, end);
      delimiters.push({
        part: parts.length,
        sign: char,
        length: end - at,
        ...(context.isLiteral
          ? { opens: false, closes: false }
          : intent(char, end - at, before, after)),
        ...flanking(char, before, after),
        spaces,
      });
      parts.push(text.slice(at, end));
      at = end;
      continue;
    }
    if (/\s/.test(char)) spaces += 1;
    // GitHub enlaza solas también estas direcciones. Y la que no se ha reconocido, como la que va
    // detrás de una letra, se corta si le sigue un acento grave.
    const isScheme =
      char === ":" &&
      (/(?:xmpp|ftp)$/i.test(text.slice(Math.max(at - 4, 0), at)) ||
        (text.startsWith("//", at + 1) &&
          (context.cutsUrls === true || (!context.isLabel && isGluedAt(at)))));
    parts.push(isScheme ? "&#58;" : (ESCAPED[char] ?? char));
    at += 1;
  }
  settle(parts, delimiters);
  return parts.join("");
}

/** Una línea de texto, sin nada que abra un bloque. */
export const inline = (line: string, context: TextContext = {}): string =>
  write(line, context, null);

/** Un texto en un párrafo o en un elemento de lista: nada al principio abre un bloque. */
export const paragraph = (text: string): string =>
  write(flat(text), {}, [""])
    .replace(/^([-+*])(?= |$)/, "\\$1")
    .replace(/^(\d{1,9})([.)])(?= |$)/, "$1\\$2");

/** Marcas de lista, una o varias seguidas. */
const MARKER = /(?:[-*+]|\d{1,9}[.)])[ \t]+/y;
/** Las que pueden cortar un párrafo: las demás son parte de él. */
const INTERRUPTS = /^(?:[-*+]|1[.)])/;

function markerLength(line: string): number {
  let end = 0;
  MARKER.lastIndex = 0;
  while (MARKER.test(line)) end = MARKER.lastIndex;
  return end === line.length ? 0 : end;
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

/** Sin hasta `width` columnas de sangría. */
function dedent(line: string, width: number): string {
  let at = 0;
  for (let column = 0; column < width; at += 1) {
    const char = line.charAt(at);
    if (char === " ") column += 1;
    else if (char === "\t") column += 4 - (column % 4);
    else break;
  }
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

/** Una directiva de reStructuredText: `.. note::`, `.. code-block:: python`. */
const DIRECTIVE = /^\.\.[ \t]+([a-z][a-z-]{0,30})::(?:[ \t]+([\s\S]*))?$/;
/** Las que llevan código debajo, con la sangría que sea. */
const CODE_DIRECTIVES: ReadonlySet<string> = new Set(
  "code code-block sourcecode math parsed-literal testcode testsetup testoutput doctest".split(" "),
);
/** Las que llevan prosa debajo. */
const PROSE_DIRECTIVES: ReadonlySet<string> = new Set(
  (
    "admonition attention caution danger error hint important note tip warning seealso todo " +
    "versionadded versionchanged deprecated rubric"
  ).split(" "),
);
/** Las cabeceras del estilo Google bajo las que lo sangrado es prosa. */
const PROSE_SECTIONS: ReadonlySet<string> = new Set([
  ...["Attention", "Caution", "Danger", "Error", "Hint", "Important", "Note", "Notes", "Tip"],
  ...["Todo", "Warning", "Warnings", "Warns", "References", "See Also", "See also"],
  ...["Attributes", "Methods", "Receives"],
]);
/** Una opción de una directiva, como `:linenos:`. */
const OPTION = /^:[\w-]+:/;

interface TextBlock {
  kind: "text";
  isItem: boolean;
  lines: string[];
  /** Lo que va delante de cada línea al escribirla. */
  prefixes: string[];
}
type Block =
  | TextBlock
  /** `under`: la sangría del elemento de lista en el que está. */
  | { kind: "code"; body: string; info: string; isFence: boolean; under: string }
  | { kind: "blank" };

/** Lo que se espera debajo de un `::` o de una directiva de código. */
interface Literal {
  indent: number;
  info: string;
  needsBlank: boolean;
}

/** Un comentario de varias líneas, en bloques. `info` es el de las vallas que no dicen el suyo. */
function parse(text: string, info = "", isGlued = false): Block[] {
  const lines = clean(text).split("\n");
  const found: Block[] = [];
  const closers = longestClosers(lines);
  /** Las sangrías desde las que se mide, dentro de una nota o de una sección. */
  const bases: number[] = [];
  let open: TextBlock | null = null;
  // Con `as`: se asigna dentro de `announce`, y el compilador no lo ve.
  let literal = null as Literal | null;
  let inList = false;
  /** Dónde empieza el texto del último elemento de la lista. */
  let column = 0;
  /** La sangría de lo que sigue pegado a un bloque de código que es de un elemento. */
  let held = "";
  let afterBlank = true;

  /** La última línea, desde `from`, que no está en blanco y sigue sangrada más de `indent`. */
  const lastDeeper = (from: number, indent: number) => {
    let last = from;
    for (let at = from; at < lines.length; at += 1) {
      const line = lines[at] as string;
      if (line.trim() === "") continue;
      if (indentOf(line) <= indent) break;
      last = at;
    }
    return last;
  };

  const code = (body: string[], codeInfo: string, isFence: boolean, under = "") => {
    found.push({ kind: "code", body: body.join("\n"), info: codeInfo, isFence, under });
    open = null;
    afterBlank = true;
  };

  /** Lo que abre una línea de texto para las que vengan debajo. */
  const announce = (content: string, at: number, indent: number) => {
    const directive = DIRECTIVE.exec(content);
    const name = directive?.[1] ?? "";
    if (CODE_DIRECTIVES.has(name)) {
      const argument = fenceInfo((directive?.[2] ?? "").trim());
      literal = { indent, info: argument, needsBlank: false };
      return;
    }
    const isSection = content.endsWith(":") && PROSE_SECTIONS.has(content.slice(0, -1));
    if (PROSE_DIRECTIVES.has(name) || isSection) {
      let next = at + 1;
      // Tras una cabecera, lo sangrado va pegado; tras una directiva puede haber líneas en blanco.
      while (!isSection && next < lines.length && (lines[next] as string).trim() === "") next += 1;
      const line = lines[next] ?? "";
      const deeper = indentOf(line);
      if (line.trim() !== "" && deeper > indent) {
        bases.push(deeper);
        inList = false;
      }
    } else if (content.endsWith("::")) {
      literal = { indent: indent + markerLength(content), info: "", needsBlank: true };
    }
  };

  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] as string;
    const content = line.trim();
    const indent = indentOf(line);
    if (content === "") {
      found.push({ kind: "blank" });
      held = "";
      open = null;
      afterBlank = true;
      continue;
    }
    const expected = literal;
    if (expected) {
      const isDeeper = indent > expected.indent;
      // Las opciones van pegadas a su directiva, antes del código.
      const isOption = isDeeper && !afterBlank && !expected.needsBlank && OPTION.test(content);
      if (!isOption) literal = null;
      if (isDeeper && !isOption && (afterBlank || !expected.needsBlank)) {
        const last = lastDeeper(at, expected.indent);
        const body = lines.slice(at, last + 1);
        let margin = indent;
        for (const inside of body) {
          if (inside.trim() !== "") margin = Math.min(margin, indentOf(inside));
        }
        code(
          body.map((inside) => dedent(inside, margin)),
          expected.info,
          false,
        );
        at = last;
        continue;
      }
    }
    while (bases.length > 0 && indent < (bases.at(-1) as number)) {
      bases.pop();
      inList = false;
    }
    const base = bases.at(-1) ?? 0;
    const opening = OPENING.exec(content);
    if (opening) {
      const fence = opening[1] ?? opening[3] ?? "";
      if ((closers[fence.charAt(0)]?.[at + 1] ?? 0) >= fence.length) {
        const close = closingFence(lines, at + 1, fence);
        const body = lines.slice(at + 1, close).map((inside) => dedent(inside, indent));
        const isAttached = isGlued && inList && (lines[at - 1] ?? "").trim() !== "";
        held = isAttached ? " ".repeat(column) : "";
        code(body, fenceInfo((opening[2] ?? opening[4] ?? "").trim()) || info, true, held);
        at = close;
        continue;
      }
    }
    if (!inList && afterBlank && indent >= base + 4) {
      const last = lastDeeper(at, base + 3);
      code(
        lines.slice(at, last + 1).map((inside) => dedent(inside, base + 4)),
        "",
        false,
      );
      at = last;
      continue;
    }
    const marker = markerLength(content);
    if (marker > 0 && (!open || inList || INTERRUPTS.test(content))) {
      const nesting = " ".repeat(inList ? Math.min(Math.max(indent - base, 0), 8) : 0);
      open = {
        kind: "text",
        isItem: true,
        lines: [content.slice(marker)],
        prefixes: [nesting + content.slice(0, marker)],
      };
      found.push(open);
      inList = true;
      column = nesting.length + marker;
      held = "";
    } else {
      if (indent === base && afterBlank && held === "") inList = false;
      const prefix = held || (inList && indent >= base + 2 ? "  " : "");
      const current: TextBlock | null = open;
      if (current) {
        current.lines.push(content);
        current.prefixes.push(prefix);
      } else {
        open = { kind: "text", isItem: false, lines: [content], prefixes: [prefix] };
        found.push(open);
      }
    }
    afterBlank = false;
    announce(content, at, indent);
  }
  return found;
}

/** Los bloques en Markdown, sin líneas en blanco de más fuera del código. */
function render(found: readonly Block[], context: TextContext): string {
  const out = found.flatMap((block) => {
    if (block.kind === "blank") return [""];
    if (block.kind === "code") {
      const { under } = block;
      const painted = fenced(block.body, block.info);
      if (under === "") return ["", painted, ""];
      const lines = painted.split("\n").map((line) => (line === "" ? "" : under + line));
      return ["", lines.join("\n"), ""];
    }
    const { lines, prefixes } = block;
    return [(prefixes[0] ?? "") + write(lines.join("\n"), context, prefixes)];
  });
  const joined: string[] = [];
  for (const line of out) {
    if (line === "" && (joined.length === 0 || joined.at(-1) === "")) continue;
    joined.push(line);
  }
  while (joined.at(-1) === "") joined.pop();
  return joined.join("\n");
}

/** Un comentario de varias líneas. */
export const blocks = (text: string, context: TextContext = {}, info = ""): string =>
  render(parse(text, info, context.isGlued), context);

/** Un acento grave suelto, sin barra delante. */
const LONE_BACKTICK = /(?<![\\`])`(?!`)/g;

/**
 * Si este código deja abierto un texto de varias líneas: comillas triples, `@"` de C# o una
 * plantilla entre acentos graves.
 */
function leavesStringOpen(code: string): boolean {
  const isOdd = (quote: string) => (code.split(quote).length - 1) % 2 === 1;
  if (isOdd('"""') || isOdd("'''")) return true;
  const verbatim = code.lastIndexOf('@"');
  if (verbatim >= 0 && (code.slice(verbatim + 2).split('"').length - 1) % 2 === 0) return true;
  return (code.match(LONE_BACKTICK)?.length ?? 0) % 2 === 1;
}

/** Si hay algo entre vallas. Una que va dentro de un texto del código de encima no lo es. */
export function hasFence(text: string): boolean {
  const lines = clean(text).split("\n");
  const first = lines.findIndex((line) => /^(?:```|~~~)/.test(line.trim()));
  if (first < 0 || leavesStringOpen(lines.slice(0, first).join("\n"))) return false;
  return parse(text).some((block) => block.kind === "code" && block.isFence);
}

/**
 * El primer párrafo, en una línea para ir detrás de una etiqueta, y lo demás en sus bloques. Si no
 * empieza por un párrafo, todo va en bloques.
 */
export function leadAndRest(text: string, context: TextContext = {}) {
  const found = parse(text, "", context.isGlued);
  const at = found.findIndex((block) => block.kind !== "blank");
  const first = found[at];
  if (first?.kind !== "text" || first.isItem) return { lead: "", rest: render(found, context) };
  return {
    lead: write(first.lines.join(" "), context, null),
    rest: render(found.slice(at + 1), context),
  };
}

/** Lo que no es código, en una línea y sin escapar: para recortarlo en una lista. */
export const prose = (text: string): string =>
  parse(text)
    .flatMap((block) =>
      block.kind === "text" ? [`${block.prefixes[0]}${block.lines.join(" ")}`.trim()] : [],
    )
    .join(" ");
