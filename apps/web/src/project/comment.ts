/**
 * El texto de un comentario como párrafos, listas y código. Todo lo demás es texto: no se interpreta
 * HTML ni los enlaces de Markdown. Una pasada por línea, sin expresiones que puedan atascarse.
 */
export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  /** `{@link target label}`. */
  | { kind: "link"; target: string; label: string };

export type Block =
  | { kind: "paragraph"; parts: Inline[] }
  | { kind: "list"; ordered: boolean; items: Inline[][] }
  | { kind: "code"; text: string };

/** El código va entre acentos simples o dobles, que son los normales en Python. */
const INLINE = /(``[^`\n]+(?:`[^`\n]+)*`?``(?!`)|`[^`\n]+`|\{@link(?:code|plain)?\s[^{}]*\})/;
// `[\s\S]` y no `.`: con un separador de línea dentro, `.*$` retrocedía espacio a espacio.
const BULLET = /^\s{0,8}(?:([-*+])|\d{1,4}[.)])\s+([\s\S]*)$/;

export function parseInline(text: string): Inline[] {
  return text.split(INLINE).flatMap((part, index): Inline[] => {
    if (part === "") return [];
    if (index % 2 === 0) return [{ kind: "text", text: part }];
    if (part.startsWith("``")) return [{ kind: "code", text: part.slice(2, -2).trim() }];
    if (part.startsWith("`")) return [{ kind: "code", text: part.slice(1, -1) }];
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
  let list: { ordered: boolean; items: string[] } | null = null;
  let fence: string[] | null = null;

  function close() {
    if (paragraph.length > 0) {
      blocks.push({ kind: "paragraph", parts: parseInline(paragraph.join(" ")) });
      paragraph = [];
    }
    if (list) {
      blocks.push({ kind: "list", ordered: list.ordered, items: list.items.map(parseInline) });
      list = null;
    }
  }

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      if (fence) {
        blocks.push({ kind: "code", text: fence.join("\n") });
        fence = null;
      } else {
        close();
        fence = [];
      }
      continue;
    }
    if (fence) {
      fence.push(line);
      continue;
    }
    if (trimmed === "") {
      close();
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      const ordered = bullet[1] === undefined;
      if (paragraph.length > 0 || (list && list.ordered !== ordered)) close();
      list ??= { ordered, items: [] };
      list.items.push(bullet[2] ?? "");
    } else if (list && /^\s/.test(line)) {
      list.items[list.items.length - 1] += ` ${trimmed}`;
    } else {
      if (list) close();
      paragraph.push(trimmed);
    }
  }
  if (fence) blocks.push({ kind: "code", text: fence.join("\n") });
  close();
  return blocks;
}
