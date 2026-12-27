/**
 * Lo que la web lee de los comentarios y de las sobrecargas: las mismas reglas que el zip, que el
 * motor no exporta. Sin React ni textos: lo usan también el buscador y el resumen.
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

/** La línea que acompaña a un nombre en una lista: el primer resumen de sus sobrecargas. */
export function summaryOf(declarations: readonly SymbolNode[]): string {
  const docs = declarations.flatMap(({ doc }) => doc ?? []);
  const summary = docs.find((doc) => doc.summary !== "")?.summary;
  return summary ?? docs.map(descriptionOf).find(Boolean) ?? "";
}

/** Un ejemplo que ya viene entre vallas se enseña sin ellas. */
export function unfenced(example: string): string {
  const lines = example.split(/\r\n?|\n/);
  const isFenced =
    lines.length > 1 && lines[0]?.startsWith("```") && lines.at(-1)?.trim() === "```";
  return isFenced ? lines.slice(1, -1).join("\n") : example;
}
