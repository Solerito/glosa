/**
 * El texto de un comentario como párrafos, listas y código. Todo lo demás es texto: no se interpreta
 * HTML ni los enlaces de Markdown. Una pasada por línea, sin expresiones que puedan atascarse.
 */
import { closesFence, openingFence } from "./docs";

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  /** `{@link target label}`. */
  | { kind: "link"; target: string; label: string };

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

export function parseComment(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;
  /** Una línea en blanco dentro de una lista: sigue si lo siguiente es otro de sus elementos. */
  let isLoose = false;
  let fence: { mark: string; lines: string[] } | null = null;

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
        items: items.map(parseInline),
      });
      list = null;
    }
  }

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (fence) {
      if (closesFence(trimmed, fence.mark)) {
        blocks.push({ kind: "code", text: fence.lines.join("\n") });
        fence = null;
      } else fence.lines.push(line);
      continue;
    }
    const mark = openingFence(trimmed);
    if (mark !== null) {
      close();
      fence = { mark, lines: [] };
      continue;
    }
    if (trimmed === "") {
      if (list) isLoose = true;
      else close();
      continue;
    }
    const bullet = BULLET.exec(line);
    const start = Number(bullet?.[2] ?? 1);
    const wasLoose = isLoose;
    isLoose = false;
    // Como en Markdown: a mitad de un párrafo, «2024. Usa la otra» es prosa.
    if (bullet && !(paragraph.length > 0 && start !== 1)) {
      const ordered = bullet[1] === undefined;
      if (paragraph.length > 0 || (list && list.ordered !== ordered)) close();
      list ??= { ordered, start, items: [] };
      list.items.push(bullet[3] ?? "");
    } else if (list && !wasLoose && /^\s/.test(line)) {
      list.items[list.items.length - 1] += ` ${trimmed}`;
    } else {
      if (list) close();
      paragraph.push(trimmed);
    }
  }
  if (fence) blocks.push({ kind: "code", text: fence.lines.join("\n") });
  close();
  return blocks;
}
