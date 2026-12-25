// Lo que se escribe en cada caja y en cada línea, y lo que ocupa (R2 de la 2.7). Lo usan la
// colocación, el SVG y el Mermaid, para que digan lo mismo.
import type { DiagramGraph } from "../../model/output";
import { KeyMap } from "./key-map";
import { CELL_EM, cells, fitLabel } from "./label";
import { BOX_TYPES, DIAGRAM_TEXTS as TEXTS } from "./texts";

type Node = DiagramGraph["nodes"][number];
type Edge = DiagramGraph["edges"][number];

export type Role = "type" | "name" | "path" | "row";

/** Tamaño de letra y alto de línea de cada parte. */
export const FONT: Record<Role | "edge" | "group", { size: number; height: number }> = {
  type: { size: 11, height: 15 },
  name: { size: 13, height: 18 },
  path: { size: 11, height: 15 },
  row: { size: 12, height: 16 },
  edge: { size: 11, height: 15 },
  group: { size: 12, height: 16 },
};

export const PADDING_X = 10;
export const PADDING_Y = 8;
/** El hueco de la raya que separa las filas. */
export const ROWS_GAP = 8;
const MIN_WIDTH = 90;

export interface BoxContent {
  lines: { role: Role; text: string }[];
  width: number;
  height: number;
}

export const textWidth = (text: string, size: number): number => cells(text) * CELL_EM * size;

/** Par, para que el centro de una caja no caiga entre dos puntos. */
const even = (value: number) => Math.ceil(value / 2) * 2;

export const nameOf = (label: string): string => fitLabel(label) || TEXTS.unnamed;

/** Los nombres que, tal como se leen, llevan dos cajas o más. */
export function repeatedNames(graph: DiagramGraph): ReadonlySet<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { label } of graph.nodes) {
    const name = nameOf(label);
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }
  return repeated;
}

/** Dónde está, solo si hace falta para distinguirla y el nombre no lo dice ya. */
export function pathOf({ label, path }: Node, repeated: ReadonlySet<string>): string | null {
  if (path === null || path === label || !repeated.has(nameOf(label))) return null;
  return fitLabel(path) || null;
}

export function typeOf({ type, weight }: Node): string {
  return type === "folder" ? `${BOX_TYPES[type]} · ${TEXTS.inside(weight)}` : BOX_TYPES[type];
}

/**
 * El número de cada una de las que se leerían igual, por lo que se ha cortado o porque no hay con
 * qué distinguirlas: `1`, `2`…; a las demás, `null`.
 */
export function numbers(views: readonly string[]): (number | null)[] {
  const total = new KeyMap<number>();
  for (const view of views) total.set(view, (total.get(view) ?? 0) + 1);
  const seen = new KeyMap<number>();
  return views.map((view) => {
    if (total.get(view) === 1) return null;
    const at = (seen.get(view) ?? 0) + 1;
    seen.set(view, at);
    return at;
  });
}

export function boxContents(graph: DiagramGraph): BoxContent[] {
  const repeated = repeatedNames(graph);
  const all = graph.nodes.map((node) => {
    const path = pathOf(node, repeated);
    const lines: BoxContent["lines"] = [
      { role: "type", text: typeOf(node) },
      { role: "name", text: nameOf(node.label) },
      ...(path === null ? [] : [{ role: "path" as const, text: path }]),
      ...node.rows.map((row) => ({ role: "row" as const, text: fitLabel(row) })),
    ];
    return lines;
  });
  const numbered = numbers(all.map((lines) => JSON.stringify(lines)));
  return graph.nodes.map((node, i) => {
    const lines = all[i] as BoxContent["lines"];
    const at = numbered[i];
    // Detrás del tipo: el nombre ya puede llenar la línea entera.
    if (at) lines[0] = { role: "type", text: `${typeOf(node)} · ${TEXTS.numbered(at)}` };
    let width = MIN_WIDTH;
    let height = 2 * PADDING_Y + (node.rows.length > 0 ? ROWS_GAP : 0);
    for (const { role, text } of lines) {
      width = Math.max(width, textWidth(text, FONT[role].size) + 2 * PADDING_X);
      height += FONT[role].height;
    }
    return { lines, width: even(width), height: even(height) };
  });
}

/** Lo que se escribe en una línea: sus campos o qué relación es, y cuántas representa. */
export function edgeText({ kind, label, weight }: Edge): string | null {
  const own = label === null ? (TEXTS.edgeWords[kind] ?? "") : fitLabel(label);
  const times = weight > 1 ? TEXTS.times(weight) : "";
  return [own, times].filter(Boolean).join(" ") || null;
}
