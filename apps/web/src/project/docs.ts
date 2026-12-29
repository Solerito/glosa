/**
 * Lo que la web lee de los comentarios y de las sobrecargas. Qué sobrecargas son un símbolo, qué
 * comentarios son distintos, la descripción y los ejemplos siguen las reglas del zip, que el motor no
 * exporta; el recorte y la línea de las listas son solo de la web. Sin React ni textos: lo usan
 * también el buscador y el resumen.
 */
import type { DocComment, SymbolNode } from "@glosa/engine";

/** Sin dejar medio carácter: un emoji no se parte. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/**
 * La marca que abre una valla, de tres o más; `null` si la línea no abre ninguna. Con un acento
 * grave detrás de los primeros, es un código que se cierra en su línea.
 */
export const openingFence = (line: string): string | null =>
  /^(?:`{3,}(?=[^`]*$)|~{3,})/.exec(line.trim())?.[0] ?? null;

/** La cierra la misma marca, al menos igual de larga y sin nada detrás. */
export function closesFence(line: string, fence: string): boolean {
  const said = line.trim();
  return said.startsWith(fence) && said === (fence[0] as string).repeat(said.length);
}

/** Si hay algo entre una valla y su cierre. De abajo arriba: una pasada. */
export function hasFence(text: string): boolean {
  /** De cada marca, el cierre más largo que queda por debajo. */
  const closers: Record<string, number> = {};
  const lines = text.split(/\r\n?|\n/);
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const said = (lines[at] as string).trim();
    const mark = openingFence(said);
    if (mark === null) continue;
    const sign = mark[0] as string;
    if ((closers[sign] ?? 0) >= mark.length) return true;
    if (said === mark) closers[sign] = Math.max(closers[sign] ?? 0, mark.length);
  }
  return false;
}

const tagText = (doc: DocComment, tag: string) =>
  doc.tags.filter(({ name }) => name.toLowerCase() === tag).map(({ text }) => text);

export const inherits = (doc: DocComment) => tagText(doc, "inheritdoc").length > 0;

/** `@remarks` es descripción, como en el zip. */
export const descriptionOf = (doc: DocComment) =>
  [doc.summary, doc.description, ...tagText(doc, "remarks")].filter(Boolean).join("\n\n");

/** Si hay algo escrito: un `@param` o un `@returns` sin texto no dicen nada. */
const saysSomething = (doc: DocComment) =>
  descriptionOf(doc) !== "" ||
  doc.params.some(({ text }) => text !== "") ||
  Boolean(doc.returns) ||
  doc.throws.some(({ type, text }) => type !== "" || text !== "") ||
  doc.examples.some((text) => text !== "") ||
  doc.deprecated !== null ||
  inherits(doc);

/** Los comentarios distintos de unas sobrecargas, cada uno con la primera declaración que lo lleva. */
export function commentsOf(declarations: readonly SymbolNode[]) {
  const found = new Map<string, { declaration: SymbolNode; doc: DocComment }>();
  for (const declaration of declarations) {
    const { doc } = declaration;
    if (!doc || !saysSomething(doc)) continue;
    const key = JSON.stringify({ ...doc, span: null });
    if (!found.has(key)) found.set(key, { declaration, doc });
  }
  return [...found.values()];
}

/** Lo más largo que se toma de una descripción. */
const MAX_LEAD = 200;

/**
 * El primer párrafo, sin los bloques de código y recortado. Si solo hay código, su primera línea.
 */
function lead(description: string): string {
  const prose: string[] = [];
  let code = "";
  let fence: string | null = null;
  for (const line of description.split(/\r\n?|\n/)) {
    const said = line.trim();
    if (fence !== null) {
      if (closesFence(said, fence)) fence = null;
      else code ||= said;
      continue;
    }
    fence = openingFence(said);
    if (fence !== null) {
      if (prose.length > 0) break;
    } else if (said) prose.push(said);
    else if (prose.length > 0) break;
  }
  const text = prose.join(" ") || code;
  return text.length > MAX_LEAD ? `${cut(text, MAX_LEAD).trimEnd()}…` : text;
}

/**
 * La línea que acompaña a un nombre en una lista: el primer resumen de sus sobrecargas o, sin
 * ninguno, el principio de la primera descripción.
 */
export function summaryOf(declarations: readonly SymbolNode[]): string {
  const docs = declarations.flatMap(({ doc }) => doc ?? []);
  const summary = docs.find((doc) => doc.summary !== "")?.summary;
  return summary ?? lead(docs.map(descriptionOf).find(Boolean) ?? "");
}

/** Un ejemplo que ya viene entre vallas se enseña sin ellas. */
export function unfenced(example: string): string {
  const lines = example.split(/\r\n?|\n/);
  const isFenced =
    lines.length > 1 && lines[0]?.startsWith("```") && lines.at(-1)?.trim() === "```";
  return isFenced ? lines.slice(1, -1).join("\n") : example;
}
