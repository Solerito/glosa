// Los estilos Google, NumPy, reST y Epytext (R13 a R15). Lo que no se reconoce se queda en la
// descripción, donde estaba: no se pierde texto. Todo en pasadas lineales: puede medir 1 MB.
import { fences, paragraphs } from "../shared/blocks";

export interface DocParam {
  name: string;
  text: string;
  /** El que escribe el autor en el docstring. */
  type: string | null;
}

export interface DocText {
  summary: string;
  description: string;
  params: DocParam[];
  returns: string;
  /** El tipo de retorno escrito aparte, que ya no está en `returns`. */
  returnType: string | null;
  /** El que sigue dentro de `returns`. */
  returnTypeInText: string | null;
  throws: { type: string; text: string }[];
  examples: string[];
  deprecated: string | null;
}

type Section = "params" | "returns" | "yields" | "raises" | "examples" | "deprecated";

const GOOGLE: ReadonlyMap<string, Section> = new Map([
  ["Args", "params"],
  ["Arguments", "params"],
  ["Parameters", "params"],
  ["Params", "params"],
  ["Keyword Args", "params"],
  ["Keyword Arguments", "params"],
  ["Other Parameters", "params"],
  ["Kwargs", "params"],
  ["Returns", "returns"],
  ["Return", "returns"],
  ["Yields", "yields"],
  ["Yield", "yields"],
  ["Raises", "raises"],
  ["Raise", "raises"],
  ["Exceptions", "raises"],
  ["Example", "examples"],
  ["Examples", "examples"],
  ["Deprecated", "deprecated"],
]);

const FIELDS: ReadonlyMap<string, Section | "type" | "rtype" | "ytype"> = new Map([
  ["param", "params"],
  ["parameter", "params"],
  ["arg", "params"],
  ["argument", "params"],
  ["key", "params"],
  ["keyword", "params"],
  ["kwarg", "params"],
  ["kwparam", "params"],
  ["type", "type"],
  ["returns", "returns"],
  ["return", "returns"],
  ["rtype", "rtype"],
  ["yields", "yields"],
  ["yield", "yields"],
  ["ytype", "ytype"],
  ["raises", "raises"],
  ["raise", "raises"],
  ["except", "raises"],
  ["exception", "raises"],
  ["deprecated", "deprecated"],
]);

const DIRECTIVE = ".. deprecated::";
const NAME = /^\*{0,2}[\p{L}\p{M}\p{N}_]+$/u;
/** Palabras separadas por comas: en una lista de Google es una entrada, aunque no sean nombres. */
const WORDS = /^[\p{L}\p{M}\p{N}_*, ]+$/u;
/** Más nombres en una cabecera no se separan: el texto se copiaría en cada uno. */
const MAX_NAMES = 16;
/** Y por comentario, lo que se puede llegar a copiar; pasado, los nombres van juntos en una fila. */
const MAX_EXTRA_ROWS = 200;
const MAX_COPIED = 100_000;
/** Lo que no es un tipo aunque vaya delante de `:`. */
const NOT_TYPES = new Set(["True", "False", "Note", "Warning", "Example", "Examples"]);

const indentOf = (line: string) => line.length - line.trimStart().length;

/** Sin la sangría que comparten. */
function dedent(lines: readonly string[]): string[] {
  let margin = Number.POSITIVE_INFINITY;
  for (const line of lines) if (line !== "") margin = Math.min(margin, indentOf(line));
  return lines.map((line) => line.slice(margin));
}

/** Lo primero y lo que le sigue, con la sangría que tenga de más. */
const join = (first: string, rest: readonly string[]): string =>
  [first, ...dedent(rest)].join("\n").trim();

/** El `:` que cierra una cabecera: el primero seguido de blanco o de nada, fuera de paréntesis. */
function colonOf(text: string, from = 0): number {
  let depth = 0;
  for (let at = from; at < text.length; at += 1) {
    const char = text[at] as string;
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (char === ":" && depth <= 0) {
      const next = text[at + 1];
      if (next === undefined || next === " " || next === "\t") return at;
    }
  }
  return -1;
}

/** `int`, `list[str, int]` o `str | None`: sin blancos fuera de los corchetes. */
function isType(text: string): boolean {
  if (text === "" || text.endsWith(".") || NOT_TYPES.has(text)) return false;
  const tight = text.replaceAll(" | ", "|");
  let depth = 0;
  for (const char of tight) {
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (depth === 0 && (char === " " || char === "\t" || char === ",")) return false;
  }
  return true;
}

/** `name (type)`, o `null` si no es la cabecera de un parámetro. */
function paramHead(head: string): { names: string[]; type: string | null } | null {
  let name = head.trim();
  let type: string | null = null;
  if (name.endsWith(")")) {
    const open = name.indexOf("(");
    if (open > 0) {
      type = name.slice(open + 1, -1).trim() || null;
      name = name.slice(0, open).trim();
    }
  }
  const names = namesOf(name);
  return names && { names, type };
}

/** `width, height in pixels`: en una lista es una entrada aparte, tal como está escrita. */
function wordsHead(head: string): { names: string[]; type: null } | null {
  const written = unescaped(head).trim();
  return written.includes(",") && WORDS.test(written) ? { names: [written], type: null } : null;
}

/** `\*args` y `type\_`: en reST, la barra deja el signo como es. */
const unescaped = (text: string) => text.replace(/\\(?=[^\p{L}\p{N}\s])/gu, "");

/** Los nombres de una cabecera, uno o varios separados por comas; `null` si no lo son. */
function namesOf(head: string): string[] | null {
  const names = unescaped(head)
    .split(",")
    .map((name) => name.trim());
  if (!names.every((name) => NAME.test(name))) return null;
  return names.length > MAX_NAMES ? [names.join(", ")] : names.map(stripStars);
}

function stripStars(name: string): string {
  let at = 0;
  while (name[at] === "*") at += 1;
  return name.slice(at);
}

interface Field {
  kind: Section | "type" | "rtype" | "ytype";
  arg: string;
  rest: string;
}

/** `:param x: …` o `@param x: …`. */
export function fieldOf(line: string): Field | null {
  if (line[0] !== ":" && line[0] !== "@") return null;
  let end = 1;
  while (end < line.length && line.charCodeAt(end) >= 97 && line.charCodeAt(end) <= 122) end += 1;
  const kind = FIELDS.get(line.slice(1, end));
  if (!kind) return null;
  if (line[end] === ":") return { kind, arg: "", rest: line.slice(end + 1).trim() };
  if (line[end] !== " ") return null;
  const colon = colonOf(line, end + 1);
  if (colon < 0) return null;
  return { kind, arg: line.slice(end + 1, colon).trim(), rest: line.slice(colon + 1).trim() };
}

export const isUnderline = (line: string | undefined): boolean => {
  if (line === undefined || line.length < 3) return false;
  for (const char of line) if (char !== "-") return false;
  return true;
};

class Parser {
  private readonly lines: readonly string[];
  private readonly blocks: ReadonlyMap<number, number>;
  private extraRows = 0;
  private copied = 0;
  private readonly free: string[] = [];
  private readonly params: DocParam[] = [];
  private readonly byName = new Map<string, DocParam>();
  private readonly returns: string[] = [];
  private returnType: string | null = null;
  private returnTypeInText: string | null = null;
  private readonly throws: DocText["throws"] = [];
  private readonly examples: string[] = [];
  private readonly deprecated: string[] = [];

  constructor(lines: readonly string[]) {
    this.lines = lines;
    this.blocks = fences(lines);
  }

  run(): DocText {
    for (let at = 0; at < this.lines.length; ) {
      const close = this.blocks.get(at);
      if (close !== undefined) {
        // Un bloque entre vallas va entero y tal cual: ahí no hay secciones.
        while (at <= close) this.free.push(this.lines[at++] as string);
        continue;
      }
      const next = this.section(at);
      if (next !== null) {
        this.keep("");
        at = next;
        continue;
      }
      this.keep(this.lines[at] as string);
      at += 1;
    }
    return this.result();
  }

  private keep(line: string): void {
    // Lo que se saca deja huecos: no hacen falta dos.
    if (line !== "" || this.free.at(-1) !== "") this.free.push(line);
  }

  private result(): DocText {
    return {
      ...paragraphs(this.free),
      params: this.params,
      returns: this.returns.filter(Boolean).join("\n\n"),
      returnType: this.returnType,
      returnTypeInText: this.returnTypeInText,
      throws: this.throws,
      examples: this.examples,
      deprecated: this.deprecated.length > 0 ? this.deprecated.join("\n\n") : null,
    };
  }

  /** Lee lo que empiece en `at`. Devuelve dónde sigue, o `null` si es texto suelto. */
  private section(at: number): number | null {
    const line = this.lines[at] as string;
    if (line.trimStart().startsWith(">>>")) return this.doctest(at);
    if (line === "" || indentOf(line) > 0) return null;
    if (line.startsWith(DIRECTIVE)) {
      const end = this.indentedEnd(at + 1);
      const text = join(line.slice(DIRECTIVE.length).trim(), this.lines.slice(at + 1, end));
      this.deprecated.push(text);
      return end;
    }
    const field = fieldOf(line);
    if (field) return this.field(field, at);
    // NumPy: las mismas palabras, subrayadas.
    const underlined = GOOGLE.get(line);
    if (underlined && isUnderline(this.lines[at + 1])) return this.numpy(underlined, at + 2);
    const section = line.endsWith(":") ? GOOGLE.get(line.slice(0, -1)) : undefined;
    return section ? this.google(section, at + 1) : null;
  }

  /** El final de lo sangrado que empieza en `from`, sin las líneas en blanco de detrás. */
  private indentedEnd(from: number): number {
    let end = from;
    for (let at = from; at < this.lines.length; at += 1) {
      const line = this.lines[at] as string;
      if (line === "") continue;
      if (indentOf(line) === 0) break;
      end = at + 1;
    }
    return end;
  }

  private doctest(at: number): number {
    const indent = indentOf(this.lines[at] as string);
    let end = at + 1;
    while (end < this.lines.length) {
      const line = this.lines[end] as string;
      if (line === "" || indentOf(line) < indent || (indentOf(line) === 0 && fieldOf(line))) break;
      end += 1;
    }
    this.examples.push(dedent(this.lines.slice(at, end)).join("\n"));
    return end;
  }

  private param(name: string): DocParam {
    const param = { name, text: "", type: null };
    this.params.push(param);
    this.byName.set(name, param);
    return param;
  }

  /** Los nombres de una cabecera: cada uno con su fila, mientras quepa la copia de su texto. */
  private spread(names: string[], length: number): string[] {
    const extra = names.length - 1;
    if (extra === 0) return names;
    if (this.extraRows + extra > MAX_EXTRA_ROWS || this.copied + extra * length > MAX_COPIED) {
      return [names.join(", ")];
    }
    this.extraRows += extra;
    this.copied += extra * length;
    return names;
  }

  /** El de `:param x:`: el que un `:type` ya haya abierto, o uno nuevo. */
  private paramOf(name: string): DocParam {
    const known = this.byName.get(name);
    return known && known.text === "" ? known : this.param(name);
  }

  private field({ kind, arg, rest }: Field, at: number): number | null {
    const end = this.indentedEnd(at + 1);
    const body = join(rest, this.lines.slice(at + 1, end));
    if (kind === "params") {
      // `:param x1, x2:` son dos; `:param int x:`, uno con su tipo.
      const listed = arg.includes(",") ? namesOf(arg) : null;
      const space = listed ? -1 : arg.lastIndexOf(" ");
      const names = listed ?? [stripStars(unescaped(arg.slice(space + 1)))];
      if (names[0] === "") return null;
      const inline = arg.slice(0, Math.max(space, 0)).trim() || null;
      for (const name of this.spread(names, body.length)) {
        // `:type` puede ir delante de su `:param`.
        const param = this.paramOf(name);
        // Ya lo dijo un `:type`: el de aquí, si es otro, se queda en el texto.
        const isOther = inline !== null && param.type !== null && param.type !== inline;
        param.text = isOther ? `(${inline}) ${body}`.trimEnd() : body;
        param.type ??= inline;
      }
    } else if (kind === "type") {
      const names = namesOf(arg) ?? [stripStars(unescaped(arg))];
      if (names[0] === "" || body === "") return null;
      // Si alguno ya tiene tipo, este se queda escrito en el texto.
      if (names.some((name) => (this.byName.get(name)?.type ?? null) !== null)) return null;
      for (const name of this.spread(names, body.length)) {
        (this.byName.get(name) ?? this.param(name)).type = body;
      }
    } else if (kind === "rtype") {
      if (this.returnType !== null || body === "") return null;
      this.returnType = body;
    } else if (kind === "raises") this.throws.push({ type: arg, text: body });
    else if (kind === "deprecated") this.deprecated.push(join(arg, body ? [body] : []));
    else this.returns.push(arg === "" ? body : `${arg}: ${body}`);
    return end;
  }

  private google(section: Section, from: number): number | null {
    const end = this.indentedEnd(from);
    if (end === from) return null;
    const block = dedent(this.lines.slice(from, end));
    while (block[0] === "") block.shift();
    if (section === "examples") this.examples.push(block.join("\n"));
    else if (section === "deprecated") this.deprecated.push(block.join("\n"));
    else if (section === "yields") this.returns.push(block.join("\n"));
    else if (section === "returns") this.googleReturns(block);
    else if (section === "raises") this.googleRaises(block);
    else if (!this.googleParams(block)) return null;
    return end;
  }

  /** `false` si la primera línea no es la de un parámetro: entonces no es una lista. */
  private googleParams(block: readonly string[]): boolean {
    const items: { names: string[]; type: string | null; rest: string; more: string[] }[] = [];
    for (const line of block) {
      const colon = indentOf(line) === 0 && line !== "" ? colonOf(line) : -1;
      const written = line.slice(0, Math.max(colon, 0));
      // Sin ningún parámetro antes, no se sabe que sea una lista.
      const other = items.length > 0 ? wordsHead(written) : null;
      const head = colon < 0 ? null : (paramHead(written) ?? other);
      if (head) items.push({ ...head, rest: line.slice(colon + 1).trim(), more: [] });
      else if (items.length === 0) return false;
      else items.at(-1)?.more.push(line);
    }
    for (const { names, type, rest, more } of items) {
      const text = join(rest, more);
      for (const name of this.spread(names, text.length)) {
        const param = this.param(name);
        param.type = type;
        param.text = text;
      }
    }
    return true;
  }

  private googleReturns(block: readonly string[]): void {
    const [first = "", ...more] = block;
    const colon = colonOf(first);
    const head = first.slice(0, Math.max(colon, 0)).trim();
    if (colon > 0 && this.returnType === null && isType(head)) {
      this.returnType = head;
      this.returns.push(join(first.slice(colon + 1).trim(), more));
    } else this.returns.push(block.join("\n"));
  }

  private googleRaises(block: readonly string[]): void {
    const items: { type: string; rest: string; more: string[] }[] = [];
    for (const line of block) {
      const previous = items.at(-1);
      if (previous && (line === "" || indentOf(line) > 0)) {
        previous.more.push(line);
        continue;
      }
      const colon = colonOf(line);
      const head = line.slice(0, Math.max(colon, 0)).trim();
      if (colon > 0 && isType(head)) {
        items.push({ type: head, rest: line.slice(colon + 1).trim(), more: [] });
      } else items.push({ type: "", rest: line.trim(), more: [] });
    }
    for (const { type, rest, more } of items) this.throws.push({ type, text: join(rest, more) });
  }

  /** Donde acaba una sección subrayada: en la siguiente, en un campo o en una directiva. */
  private numpyEnd(from: number): number {
    let at = from;
    for (; at < this.lines.length; at += 1) {
      const close = this.blocks.get(at);
      // Lo de dentro de unas vallas no corta la sección.
      if (close !== undefined) {
        at = close;
        continue;
      }
      const line = this.lines[at] as string;
      if (line.startsWith(DIRECTIVE) || fieldOf(line)) break;
      if (line !== "" && indentOf(line) === 0 && isUnderline(this.lines[at + 1])) break;
    }
    while (at > from && this.lines[at - 1] === "") at -= 1;
    return at;
  }

  private numpy(section: Section, from: number): number | null {
    const end = this.numpyEnd(from);
    if (end === from) return null;
    if (section === "params" || section === "raises") return this.numpyItems(section, from, end);
    const block = this.lines.slice(from, end);
    if (section === "examples") this.examples.push(block.join("\n").trim());
    else if (section === "deprecated") this.deprecated.push(block.join("\n").trim());
    else if (section === "yields") this.returns.push(block.join("\n"));
    else this.numpyReturns(block);
    return end;
  }

  private numpyReturns(block: readonly string[]): void {
    const [first = "", ...more] = block;
    const single = more.every((line) => line === "" || indentOf(line) > 0);
    const colon = first.indexOf(" : ");
    if (single && colon < 0 && this.returnType === null && isType(first)) {
      this.returnType = first;
      this.returns.push(join("", more));
      return;
    }
    if (single && colon >= 0) {
      const type = first.slice(colon + 3).trim();
      if (isType(type)) this.returnTypeInText ??= type;
    }
    this.returns.push(block.join("\n"));
  }

  /** Cada cabecera sin sangría y lo sangrado debajo. La primera que no lo parezca corta. */
  private numpyItems(section: "params" | "raises", from: number, end: number): number | null {
    let at = from;
    let count = 0;
    while (at < end) {
      const line = this.lines[at] as string;
      if (line === "") {
        at += 1;
        continue;
      }
      if (indentOf(line) > 0) break;
      const colon = line.indexOf(" :");
      const names =
        section === "params" ? namesOf((colon < 0 ? line : line.slice(0, colon)).trim()) : [];
      if (!names || (section === "raises" && !isType(line.trim()))) break;
      const next = Math.min(this.indentedEnd(at + 1), end);
      const text = join("", this.lines.slice(at + 1, next));
      if (section === "raises") this.throws.push({ type: line.trim(), text });
      for (const name of names.length > 0 ? this.spread(names, text.length) : names) {
        const param = this.param(name);
        param.type = colon < 0 ? null : line.slice(colon + 2).trim() || null;
        param.text = text;
      }
      count += 1;
      at = next;
    }
    return count === 0 ? null : at;
  }
}

export const parseDocstring = (lines: readonly string[]): DocText => new Parser(lines).run();

/** El primer párrafo y lo demás, tal cual: sin buscar secciones. */
export function parsePlain(lines: readonly string[]): DocText {
  return {
    ...paragraphs(lines),
    params: [],
    returns: "",
    returnType: null,
    returnTypeInText: null,
    throws: [],
    examples: [],
    deprecated: null,
  };
}
