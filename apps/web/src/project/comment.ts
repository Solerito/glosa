/**
 * El texto de un comentario como párrafos, listas y código. Todo lo demás es texto: no se interpreta
 * HTML ni los enlaces de Markdown. Una pasada por línea, sin expresiones que puedan atascarse.
 */
import { closesFence, openingFence } from "./docs";

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  /** `{@link target label}`. */
  | { kind: "link"; target: string; label: string }
  /** Solo en un elemento de lista: su bloque de código y la lista que va dentro. */
  | { kind: "block"; text: string }
  /** Sin texto propio: está en sus elementos. */
  | { kind: "sublist"; text: ""; items: Inline[][] };

export type Block =
  | { kind: "paragraph"; parts: Inline[] }
  /** `start`, solo si no empieza en 1. */
  | { kind: "list"; ordered: boolean; start?: number; items: Inline[][] }
  | { kind: "code"; text: string };

/** El código va entre acentos simples, dobles (los normales en Python) o triples en una línea. */
const INLINE =
  /(```[^`]+(?:`{1,2}[^`]+)*```(?!`)|``[^`]+(?:`[^`]+)*`?``(?!`)|`[^`]+`|\{@link(?:code|plain)?\s[^{}]*\})/;
// `[\s\S]` y no `.`: con un separador de línea dentro, `.*$` retrocedía espacio a espacio.
const BULLET = /^\s{0,8}(?:([-*+])|(\d{1,4})[.)])\s+([\s\S]*)$/;

export function parseInline(text: string): Inline[] {
  // Un código puede partirse en dos líneas, pero nada se empareja por encima de una en blanco.
  return text
    .split(/(\r?\n[ \t]*\r?\n)/)
    .flatMap((piece, at): Inline[] =>
      at % 2 === 0 ? inlineOf(piece) : [{ kind: "text", text: piece }],
    );
}

const trimmed = (part: Inline): Inline =>
  part.kind === "code" ? { ...part, text: part.text.trim() } : part;

function inlineOf(text: string): Inline[] {
  return text.split(INLINE).flatMap((part, index): Inline[] => {
    if (part === "") return [];
    if (index % 2 === 0) return [{ kind: "text", text: part }];
    const code = (marks: number): Inline[] => [
      { kind: "code", text: part.slice(marks, -marks).replace(/\r?\n/g, " ") },
    ];
    if (part.startsWith("```")) return code(3).map(trimmed);
    if (part.startsWith("``")) return code(2).map(trimmed);
    if (part.startsWith("`")) return code(1);
    const inside = part.slice(part.search(/\s/), -1).trim();
    const space = inside.search(/[\s|]/);
    const target = space < 0 ? inside : inside.slice(0, space);
    const label = space < 0 ? "" : inside.slice(space + 1).trim();
    return [{ kind: "link", target, label: label || target }];
  });
}

const NUMBER = /^\d{1,4}[.)]\s/;

/** Las columnas de sangría de una línea; un tabulador cuenta como cuatro. */
const indentOf = (line: string): number =>
  line.slice(0, line.length - line.trimStart().length).replaceAll("\t", "    ").length;

/**
 * Un trozo de un elemento de lista: sus líneas seguidas y lo que lo separa del trozo anterior, o un
 * bloque de código o una lista, que van aparte.
 */
type Piece = {
  gap: "\n" | "\n\n";
  lines: string[];
  code?: string;
  items?: Piece[][];
};

type List = { ordered: boolean; start: number; indent: number; items: Piece[][] };

/** Un número más sangrado que la marca de su lista numerada: no es un elemento más. */
const isNestedNumber = (list: List | null, line: string): boolean =>
  list?.ordered === true && NUMBER.test(line.trimStart()) && indentOf(line) >= list.indent + 2;

// Cada trozo se lee por separado: un acento suelto no se empareja con el de otra línea propia.
const itemParts = (pieces: Piece[]): Inline[] =>
  pieces.flatMap(({ gap, lines, code, items }, at): Inline[] => {
    if (code !== undefined) return [{ kind: "block", text: code }];
    if (items) return [{ kind: "sublist", text: "", items: items.map(itemParts) }];
    const parts = parseInline(lines.join(" "));
    const before = pieces[at - 1];
    // Detrás de un bloque ya se empieza en otra línea.
    const isBelow = !before || before.code !== undefined || before.items !== undefined;
    return isBelow ? parts : [{ kind: "text", text: gap }, ...parts];
  });

/**
 * Las listas siguen la regla de Markdown, simplificada: una línea pegada, o sangrada tras una en
 * blanco, es del último elemento. Dentro de una numerada, un número más sangrado no cuenta: se queda
 * en ese elemento, en su línea.
 *
 * `isGlued`, como en el zip, es para los comentarios XML: un bloque de código pegado a un elemento es
 * suyo, y una lista más sangrada detrás de él, también. Lo que va más sangrado que una viñeta de
 * esa lista es de ella.
 */
export function parseComment(text: string, isGlued = false): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: List | null = null;
  /** Una línea en blanco dentro de una lista: aún puede seguir. */
  let isLoose = false;
  /** La sangría de la última viñeta que ha entrado en una sublista. */
  let subIndent = 0;
  let fence: { mark: string; lines: string[]; item: Piece[] | undefined } | null = null;

  /** Los elementos con código. Se apuntan: buscarlo en sus trozos a cada línea sería cuadrático. */
  const withCode = new WeakSet<Piece[]>();

  function endFence({ lines, item }: NonNullable<typeof fence>) {
    const code = lines.join("\n");
    if (item) {
      item.push({ gap: "\n", lines: [], code });
      withCode.add(item);
    } else blocks.push({ kind: "code", text: code });
    fence = null;
  }

  function close() {
    if (paragraph.length > 0) {
      blocks.push({ kind: "paragraph", parts: parseInline(paragraph.join(" ")) });
      paragraph = [];
    }
    if (list) {
      const { ordered, start, items } = list;
      blocks.push({
        kind: "list",
        ordered,
        ...(start !== 1 && { start }),
        items: items.map(itemParts),
      });
      list = null;
    }
  }

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (fence) {
      if (closesFence(trimmed, fence.mark)) endFence(fence);
      // Tal cual, con su sangría, esté o no dentro de un elemento.
      else fence.lines.push(line);
      continue;
    }
    const mark = openingFence(trimmed);
    if (mark !== null) {
      const item = isGlued && !isLoose ? list?.items.at(-1) : undefined;
      if (!item) close();
      fence = { mark, lines: [], item };
      continue;
    }
    if (trimmed === "") {
      if (list) isLoose = true;
      else close();
      continue;
    }
    const last = list?.items.at(-1);
    // Una viñeta más sangrada, en un elemento con código: va dentro de él y no al nivel del resto.
    if (list && last && withCode.has(last) && indentOf(line) >= list.indent + 2) {
      const nested = BULLET.exec(line);
      if (nested && nested[1] !== undefined) {
        const tail = last.at(-1);
        const sublist = tail?.items ? tail : { gap: "\n" as const, lines: [], items: [] };
        if (sublist !== tail) last.push(sublist);
        sublist.items?.push([{ gap: "\n", lines: [(nested[3] ?? "").trim()] }]);
        subIndent = indentOf(line);
        isLoose = false;
        continue;
      }
    }
    const isNested = isNestedNumber(list, line);
    const bullet = isNested ? null : BULLET.exec(line);
    const start = Number(bullet?.[2] ?? 1);
    const wasLoose = isLoose;
    isLoose = false;
    // Como en Markdown: a mitad de un párrafo, «2024. Usa la otra» es prosa.
    if (bullet && !(paragraph.length > 0 && start !== 1)) {
      const ordered = bullet[1] === undefined;
      if (paragraph.length > 0 || (list && list.ordered !== ordered)) close();
      list ??= { ordered, start, indent: indentOf(line), items: [] };
      const said = (bullet[3] ?? "").trim();
      list.items.push(said ? [{ gap: "\n", lines: [said] }] : []);
    } else if (list && (!wasLoose || /^\s/.test(line))) {
      let item = list.items.at(-1) as Piece[];
      const sub = item.at(-1)?.items;
      if (sub && indentOf(line) > subIndent) item = sub.at(-1) as Piece[];
      const tail = item.at(-1);
      const gap = wasLoose ? "\n\n" : "\n";
      const isText = tail && tail.code === undefined && !tail.items;
      if (isText && !wasLoose && !isNested) tail.lines.push(trimmed);
      else item.push({ gap, lines: [trimmed] });
    } else {
      if (list) close();
      paragraph.push(trimmed);
    }
  }
  if (fence) endFence(fence);
  close();
  return blocks;
}
