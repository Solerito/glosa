// Las marcas de Sphinx de un docstring (R9 de la 3.5): `:class:`~a.B`` se enseña como `B` en código
// y `:ref:`texto <destino>``, como «texto». Dentro de un ejemplo de código no se toca nada. Se
// cambian antes de separar las secciones, mientras la sangría todavía dice qué es código. Todo en
// pasadas lineales: puede medir 1 MB.
import { type DocText, fieldOf, isUnderline } from "./doc-format";

/** Hace de acento grave hasta separar las secciones: así los tipos salen sin él. */
const MARK = "\u0000";

/** Nombran algo del código: `~`, `!` y el punto de delante no se enseñan. */
const OBJECTS: ReadonlySet<string> = new Set([
  ...["any", "attr", "class", "const", "data", "exc", "func", "meth", "mod", "obj", "type", "var"],
]);
/** Se enseñan en código, tal como están escritas. */
const LITERALS: ReadonlySet<string> = new Set([
  ...["code", "command", "doc", "download", "envvar", "file", "kbd", "keyword", "literal"],
  ...["makevar", "manpage", "math", "mimetype", "newsgroup", "numref", "option", "program", "ref"],
  ...["regexp", "samp", "sub", "sup", "token"],
]);
/** Son texto corriente. */
const PROSE: ReadonlySet<string> = new Set([
  ...["abbr", "dfn", "emphasis", "guilabel", "menuselection", "strong", "term"],
]);
/** Las que se numeran. */
const NUMBERED: ReadonlyMap<string, string> = new Map([
  ["pep", "PEP"],
  ["rfc", "RFC"],
]);

/** Las que apuntan a algo: solo en ellas `texto <destino>` es un texto y su destino. */
const REFERENCES: ReadonlySet<string> = new Set([
  ...OBJECTS,
  ...["doc", "download", "envvar", "keyword", "numref", "option", "pep", "ref", "rfc", "term"],
  "token",
]);

/**
 * El principio de un rol, con o sin dominio y `external` (de intersphinx), o dos o más acentos
 * graves seguidos.
 */
const TOKEN = /``+|:(?:external(?:\+[\w.-]{1,60})?:)?(?:(?:py|c|cpp|js|std|rst):)?([a-z]{1,16}):`/g;
/** Lo que no puede ir pegado delante de un rol. */
const GLUED = /[\p{L}\p{N}_`:\\]/u;
/** Ni detrás de su cierre. */
const WORD = /[\p{L}\p{N}_`]/u;
const SPACE = /\s/;
const NUMBER = /^\d{1,6}(?:#[\w-]{1,80})?$/;

/** Lo escrito en varias líneas, en una: un nombre partido tras un punto se junta. */
function oneLine(text: string): string {
  const lines = text.split("\n").map((line) => line.trim());
  // Se mira la línea de antes, no lo ya unido: mirarlo en cada vuelta sería cuadrático.
  return lines
    .map((line, at) => (at === 0 || lines[at - 1]?.endsWith(".") ? line : ` ${line}`))
    .join("");
}

/** Lo que se enseña de un rol, o `null` si se queda como está escrito. */
function shown(role: string, content: string): string | null {
  const isObject = OBJECTS.has(role);
  const isNumbered = NUMBERED.has(role);
  if (!isObject && !isNumbered && !LITERALS.has(role) && !PROSE.has(role)) return null;
  // `texto <destino>`: solo el texto, con o sin espacio. `\<` es un `<` del nombre.
  if (REFERENCES.has(role) && content.endsWith(">")) {
    const open = content.lastIndexOf("<");
    if (open === 0) return null;
    if (open > 0 && content[open - 1] !== "\\") return content.slice(0, open).trimEnd();
  }
  if (isNumbered) return NUMBER.test(content) ? `${NUMBERED.get(role)} ${content}` : null;
  if (PROSE.has(role)) return content;
  let name = oneLine(content);
  if (isObject) {
    const isShort = name.startsWith("~");
    if (isShort || name.startsWith("!")) name = name.slice(1);
    if (name.startsWith(".")) name = name.slice(1);
    if (isShort) name = name.slice(name.lastIndexOf(".") + 1).trim();
  }
  return name === "" ? null : `${MARK}${name}${MARK}`;
}

/** Un párrafo, sin código en bloque. Lo que va entre dobles acentos graves se salta. */
function convert(text: string): string {
  let out = "";
  let copied = 0;
  let hasLiteralEnd = true;
  TOKEN.lastIndex = 0;
  for (let found = TOKEN.exec(text); found; found = TOKEN.exec(text)) {
    const role = found[1];
    let next = TOKEN.lastIndex;
    if (role === undefined) {
      if (!hasLiteralEnd || SPACE.test(text[next] ?? " ")) continue;
      let close = text.indexOf("``", next);
      while (close > 0 && SPACE.test(text[close - 1] as string)) {
        close = text.indexOf("``", close + 2);
      }
      // Si desde aquí no hay cierre, tampoco lo habrá más adelante.
      if (close < 0) hasLiteralEnd = false;
      else TOKEN.lastIndex = close + 2;
      continue;
    }
    // Vacía: sus dos acentos no abren un código.
    if (text[next] === "`") {
      while (text[next] === "`") next += 1;
      TOKEN.lastIndex = next;
      continue;
    }
    if (GLUED.test(text[found.index - 1] ?? "")) continue;
    const close = text.indexOf("`", next);
    if (close < 0) break;
    const content = text.slice(next, close);
    if (SPACE.test(content[0] as string) || SPACE.test(content.at(-1) as string)) continue;
    if (WORD.test(text[close + 1] ?? "")) continue;
    const replacement = shown(role, content);
    if (replacement === null) continue;
    out += text.slice(copied, found.index) + replacement;
    copied = close + 1;
    TOKEN.lastIndex = close + 1;
  }
  return out + text.slice(copied);
}

const indentOf = (line: string) => line.length - line.trimStart().length;

/** Las directivas cuyo contenido es código. */
const CODE_DIRECTIVES: ReadonlySet<string> = new Set([
  ...["code", "code-block", "doctest", "ipython", "jupyter-execute", "math", "parsed-literal"],
  ...["plot", "prompt", "sourcecode", "testcode", "testoutput", "testsetup"],
]);
const DIRECTIVE = /^\.\. ([a-z-]{1,20})::/;
/** Las cabeceras de una sección de ejemplos. */
const EXAMPLES: ReadonlySet<string> = new Set(["Example", "Examples"]);

/** Dónde acaba lo que, desde `from`, va más sangrado que `indent`. */
function indentedEnd(lines: readonly string[], from: number, indent: number): number {
  let at = from;
  while (at < lines.length && (lines[at] === "" || indentOf(lines[at] as string) > indent)) at += 1;
  return at;
}

function fenceEnd(lines: readonly string[], from: number): number {
  let at = from + 1;
  while (at < lines.length && !(lines[at] as string).trimStart().startsWith("```")) at += 1;
  return Math.min(at + 1, lines.length);
}

/** Como lo corta quien lee las secciones: en blanco, con menos sangría o en un campo. */
function doctestEnd(lines: readonly string[], from: number): number {
  const indent = indentOf(lines[from] as string);
  let at = from + 1;
  for (; at < lines.length; at += 1) {
    const line = lines[at] as string;
    if (line === "" || indentOf(line) < indent || (indentOf(line) === 0 && fieldOf(line))) break;
  }
  return at;
}

/** Una sección `Examples` subrayada llega hasta la siguiente. */
function underlinedEnd(lines: readonly string[], from: number): number {
  let at = from;
  for (; at < lines.length; at += 1) {
    const line = lines[at] as string;
    if (line.startsWith(".. ") || fieldOf(line)) break;
    if (line !== "" && indentOf(line) === 0 && isUnderline(lines[at + 1])) break;
  }
  return at;
}

/** El bloque de sangría que abre un `::`, si la línea que sigue va más adentro. */
function literalEnd(lines: readonly string[], opener: string, from: number): number {
  let at = from;
  while (lines[at] === "") at += 1;
  const first = lines[at];
  const indent = indentOf(opener);
  if (first === undefined || indentOf(first) <= indent) return from;
  // El texto de un campo sigue sangrado: su bloque es lo que no sale de la sangría del código.
  const isField = opener.startsWith(":") || opener.startsWith("@");
  return indentedEnd(lines, at, isField ? indentOf(first) - 1 : indent);
}

/** Si en `at` empieza código, dónde acaba; si no, `at`. */
function codeEnd(lines: readonly string[], at: number): number {
  const line = lines[at] as string;
  const text = line.trimStart();
  if (text.startsWith("```")) return fenceEnd(lines, at);
  if (text.startsWith(">>>")) return doctestEnd(lines, at);
  if (CODE_DIRECTIVES.has(DIRECTIVE.exec(text)?.[1] ?? "")) {
    return indentedEnd(lines, at + 1, indentOf(line));
  }
  return at;
}

/** El código que sigue a una línea de texto: tras `::` o una cabecera de ejemplos. */
function followingCodeEnd(lines: readonly string[], at: number): number {
  const line = lines[at] as string;
  const text = line.trimStart();
  if (text.endsWith("::") && !text.startsWith(".. ")) return literalEnd(lines, line, at + 1);
  if (text.endsWith(":") && EXAMPLES.has(text.slice(0, -1))) {
    return indentedEnd(lines, at + 1, indentOf(line));
  }
  if (EXAMPLES.has(text) && isUnderline(lines[at + 1])) return underlinedEnd(lines, at + 2);
  return at + 1;
}

function mark(lines: readonly string[]): string[] {
  const out: string[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length === 0) return;
    for (const line of convert(paragraph.join("\n")).split("\n")) out.push(line);
    paragraph = [];
  };
  let at = 0;
  while (at < lines.length) {
    let end = codeEnd(lines, at);
    if (end === at) {
      const line = lines[at] as string;
      // Un párrafo o un campo nuevo: una marca sin cerrar no llega hasta él.
      if (line === "" || fieldOf(line)) flush();
      end = followingCodeEnd(lines, at);
      if (line === "") out.push(line);
      else paragraph.push(line);
      at += 1;
      if (end === at) continue;
    }
    flush();
    for (; at < end; at += 1) out.push(lines[at] as string);
  }
  flush();
  return out;
}

const asCode = (text: string): string => text.replaceAll(MARK, "`");
/** Un tipo o un nombre: sin nada que los marque como código. */
const asName = (text: string): string => text.replaceAll(MARK, "");

/** Lo que `parse` saca de un docstring, sin marcas de Sphinx: en el texto, como código. */
export function readSphinx(
  lines: readonly string[],
  parse: (lines: readonly string[]) => DocText,
): DocText {
  // Con un carácter nulo ya dentro no se sabría cuál es la marca: se deja como está.
  if (lines.some((line) => line.includes(MARK)) || !lines.some((line) => line.includes(":`"))) {
    return parse(lines);
  }
  const text = parse(mark(lines));
  return {
    summary: asCode(text.summary),
    description: asCode(text.description),
    params: text.params.map(({ name, text, type }) => ({
      name: asName(name),
      text: asCode(text),
      type: type === null ? null : asName(type),
    })),
    returns: asCode(text.returns),
    returnType: text.returnType === null ? null : asName(text.returnType),
    returnTypeInText: text.returnTypeInText === null ? null : asName(text.returnTypeInText),
    throws: text.throws.map(({ type, text }) => ({ type: asName(type), text: asCode(text) })),
    examples: text.examples.map(asCode),
    deprecated: text.deprecated === null ? null : asCode(text.deprecated),
  };
}
