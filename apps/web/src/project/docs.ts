/**
 * Lo que la web lee de los comentarios y de las sobrecargas. Qué sobrecargas son un símbolo, qué
 * comentarios son distintos, la descripción y los ejemplos siguen las reglas del zip, que el motor no
 * exporta; el recorte y la línea de las listas son solo de la web. Sin React ni textos: lo usan
 * también el buscador y el resumen.
 */
import type { DocComment, SymbolNode } from "@glosa/engine";

/** Las sobrecargas son un solo símbolo: el criterio de la referencia y de la cobertura. */
export const symbolKey = ({ moduleId, qualifiedName, kind, modifiers }: SymbolNode) =>
  JSON.stringify([moduleId, qualifiedName, kind, modifiers.includes("static")]);

/** Sin dejar medio carácter: un emoji no se parte. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

const tagText = (doc: DocComment, tag: string) =>
  doc.tags.filter(({ name }) => name.toLowerCase() === tag).map(({ text }) => text);

export const inherits = (doc: DocComment) => tagText(doc, "inheritdoc").length > 0;

/** `@remarks` es descripción, como en el zip. */
export const descriptionOf = (doc: DocComment) =>
  [doc.summary, doc.description, ...tagText(doc, "remarks")].filter(Boolean).join("\n\n");

const saysSomething = (doc: DocComment) =>
  descriptionOf(doc) !== "" ||
  doc.params.length > 0 ||
  doc.returns !== null ||
  doc.throws.length > 0 ||
  doc.examples.length > 0 ||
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
  let fenced = false;
  for (const line of description.split(/\r\n?|\n/)) {
    const said = line.trim();
    if (said.startsWith("```")) {
      if (prose.length > 0) break;
      fenced = !fenced;
    } else if (fenced) code ||= said;
    else if (said) prose.push(said);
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
