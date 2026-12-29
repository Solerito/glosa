// Todo lo que se pinta de un diagrama, sin colores ni marcado (contrato de la 2.7). Lo usan el SVG y
// el lienzo, que ponen en cada caja, línea y grupo el foco y los clics por su `id`.
import type { DiagramGraph, DiagramLayout } from "../../model/output";
import {
  type BoxContent,
  boxContents,
  edgeText,
  FONT,
  PADDING_X,
  PADDING_Y,
  ROWS_GAP,
  type Role,
  textWidth,
} from "./box";
import { KeyMap } from "./key-map";
import { fitLabel, plain } from "./label";
import { labelPoint, labelSize } from "./layout";
import { DIAGRAM_KINDS, DIAGRAM_TEXTS as TEXTS } from "./texts";

export interface DiagramSceneRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DiagramSceneText {
  role: Role | "edge" | "group" | "legend";
  text: string;
  /** Donde empieza; en el texto de una línea, su centro. */
  x: number;
  /** La línea en la que apoyan las letras. */
  y: number;
  size: number;
}

/**
 * La punta de una línea. `arrow` va rellena del color de la línea; `triangle`, del fondo; `one` y
 * `many` son solo trazo.
 */
export interface DiagramSceneHead {
  kind: "arrow" | "triangle" | "one" | "many";
  d: string;
}

export interface DiagramSceneBox extends DiagramSceneRect {
  id: string;
  /** Quien los pinte recorta lo que aun así se salga del rectángulo de la caja. */
  texts: DiagramSceneText[];
  /** El nombre, la ruta y las filas sin cortar, para verlos al pasar por encima. */
  full: string[];
  /** La raya que separa las filas; `null` si no lleva. */
  divider: DiagramSceneRect | null;
}

export interface DiagramSceneGroup extends DiagramSceneRect {
  id: string;
  label: DiagramSceneText;
}

export interface DiagramSceneEdge {
  id: string;
  d: string;
  /** En el origen solo llevan punta las relaciones entre tablas. */
  start: DiagramSceneHead | null;
  end: DiagramSceneHead;
  /** No es segura: va discontinua. */
  possible: boolean;
  inCycle: boolean;
  /** El texto, centrado, sobre su fondo. */
  label: (DiagramSceneText & { box: DiagramSceneRect }) | null;
}

export interface DiagramSceneKey {
  text: DiagramSceneText;
  /** El trozo de línea que se explica; `null` en las frases. */
  sample: { d: string; possible: boolean; inCycle: boolean } | null;
}

/** El orden de pintado es el de los campos: grupos, líneas, cajas, textos de línea y leyenda. */
export interface DiagramScene {
  /** El borde izquierdo: menor que 0 si el texto de una línea se sale de lo colocado. */
  x: number;
  width: number;
  height: number;
  groups: DiagramSceneGroup[];
  edges: DiagramSceneEdge[];
  nodes: DiagramSceneBox[];
  legend: DiagramSceneKey[];
}

type Node = DiagramGraph["nodes"][number];
type Edge = DiagramGraph["edges"][number];
type Point = DiagramLayout["edges"][number]["points"][number];
type Rect = DiagramLayout["nodes"][number];
type Head = DiagramSceneHead["kind"];

const LEGEND_ROW = 20;
const LEGEND_X = 24;
const LEGEND_TEXT_X = 62;

export const rounded = (value: number) => String(Math.round(value * 100) / 100);

/** Donde apoya la letra de una línea de texto que empieza en `top`. */
const baseline = (top: number, height: number, size: number) => top + height / 2 + size * 0.35;

const way = (points: readonly Point[]) =>
  points.map(({ x, y }, i) => `${i === 0 ? "M" : "L"}${rounded(x)} ${rounded(y)}`).join(" ");

/** La punta de una línea que termina en el último punto de `points`. */
function head(kind: Head, points: readonly Point[]): DiagramSceneHead {
  const tip = points.at(-1) as Point;
  let from = tip;
  for (let i = points.length - 2; i >= 0 && from.x === tip.x && from.y === tip.y; i -= 1) {
    from = points[i] as Point;
  }
  const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const [ux, uy] = [(tip.x - from.x) / length, (tip.y - from.y) / length];
  /** A `back` de la punta y a `side` de la línea. */
  const at = (back: number, side: number): Point => ({
    x: tip.x - ux * back - uy * side,
    y: tip.y - uy * back + ux * side,
  });
  const d =
    kind === "arrow"
      ? `${way([at(0, 0), at(9, 4.5), at(9, -4.5)])} Z`
      : kind === "triangle"
        ? `${way([at(0, 0), at(12, 6.5), at(12, -6.5)])} Z`
        : kind === "one"
          ? way([at(9, 6), at(9, -6)])
          : `${way([at(0, 6), at(11, 0), at(0, -6)])} ${way([at(11, 0), at(0, 0)])}`;
  return { kind, d };
}

/** Las puntas de una relación: la del origen y la del destino. */
function heads({ kind }: Edge, diagram: DiagramGraph["kind"]): [Head | null, Head] {
  if (diagram === "entities") {
    // La clave ajena está en el origen: con uno a muchos, el origen son los muchos.
    return [kind === "one-to-one" ? "one" : "many", kind === "many-to-many" ? "many" : "one"];
  }
  return [null, kind === "extends" || kind === "implements" ? "triangle" : "arrow"];
}

function sceneBox(node: Node, { lines }: BoxContent, rect: Rect): DiagramSceneBox {
  const { x, y, width } = rect;
  const texts: DiagramSceneText[] = [];
  let divider: DiagramSceneRect | null = null;
  let top = y + PADDING_Y;
  for (const { role, text } of lines) {
    if (role === "row" && !divider) {
      divider = { x, y: top + ROWS_GAP / 2, width, height: 1 };
      top += ROWS_GAP;
    }
    const { size, height } = FONT[role];
    texts.push({ role, text, size, x: x + PADDING_X, y: baseline(top, height, size) });
    top += height;
  }
  const full = [node.label, ...(node.path === null ? [] : [node.path]), ...node.rows];
  return { ...rect, texts, divider, full: [...new Set(full)].map(plain) };
}

/** Lo que explica cada señal de lo que se pinta, y cuánto falta. */
function entries(graph: DiagramGraph, painted: readonly Edge[], origin: string | undefined) {
  const { nodes, omitted } = graph;
  type Entry = { text: string; sample?: { possible: boolean; inCycle: boolean } };
  const found: Entry[] = [];
  const normal = { possible: false, inCycle: false };
  if (nodes.length === 0) found.push({ text: TEXTS.empty });
  if (painted.length > 0) {
    found.push({ text: DIAGRAM_KINDS[graph.kind].relation, sample: normal });
  }
  if (painted.some(({ confidence }) => confidence !== "exact")) {
    found.push({ text: TEXTS.possible, sample: { ...normal, possible: true } });
  }
  if (painted.some(({ inCycle }) => inCycle)) {
    found.push({ text: TEXTS.cycle, sample: { ...normal, inCycle: true } });
  }
  if (painted.some(({ weight }) => weight > 1)) found.push({ text: TEXTS.weights });
  if (nodes.some(({ id }) => id === origin)) found.push({ text: TEXTS.originKey });
  if (omitted.nodes > 0 || omitted.edges > 0) {
    found.push({ text: TEXTS.omitted(omitted.nodes, omitted.edges) });
  }
  return found;
}

/** `origin`: la caja de la función de partida, si la leyenda tiene que explicar su señal. */
export function diagramScene(
  graph: DiagramGraph,
  layout: DiagramLayout,
  origin?: string,
): DiagramScene {
  const contents = boxContents(graph);
  const byId = new KeyMap<Edge>();
  for (const edge of graph.edges) byId.set(edge.id, edge);
  const names = new KeyMap<string>();
  for (const { id, label } of graph.groups) names.set(id, label);
  const boxes = new KeyMap<number>();
  for (const [i, { id }] of graph.nodes.entries()) boxes.set(id, i);

  const groups = layout.groups.map((rect) => {
    const { size } = FONT.group;
    const text = fitLabel(names.get(rect.id) ?? "");
    const at = { x: rect.x + PADDING_X, y: rect.y + 8 + size };
    return { ...rect, label: { role: "group" as const, text, size, ...at } };
  });

  const painted: Edge[] = [];
  const edges: DiagramSceneEdge[] = [];
  /** Un texto largo en una línea del borde puede salirse de lo colocado. */
  let left = 0;
  let right = layout.width;
  for (const { id, points } of layout.edges) {
    const edge = byId.get(id);
    if (!edge) continue;
    painted.push(edge);
    const content = edgeText(edge);
    let label: DiagramSceneEdge["label"] = null;
    if (content !== null) {
      const { x, y } = labelPoint(points);
      const { width, height } = labelSize(content);
      left = Math.min(left, x - width / 2);
      right = Math.max(right, x + width / 2);
      const { size } = FONT.edge;
      const box = { x: x - width / 2, y: y - height / 2, width, height };
      label = { role: "edge", text: content, size, x, y: y + size * 0.35, box };
    }
    const [start, end] = heads(edge, graph.kind);
    edges.push({
      id,
      d: way(points),
      start: start ? head(start, [...points].reverse()) : null,
      end: head(end, points),
      possible: edge.confidence !== "exact",
      inCycle: edge.inCycle,
      label,
    });
  }

  const nodes = layout.nodes.flatMap((rect) => {
    const at = boxes.get(rect.id);
    if (at === undefined) return [];
    return [sceneBox(graph.nodes[at] as Node, contents[at] as BoxContent, rect)];
  });

  const { size } = FONT.row;
  let keyWidth = 0;
  const legend = entries(graph, painted, origin).map(({ text, sample }, i): DiagramSceneKey => {
    const y = layout.height + i * LEGEND_ROW + LEGEND_ROW / 2;
    keyWidth = Math.max(keyWidth, LEGEND_TEXT_X + textWidth(text, size) + LEGEND_X);
    const x = sample ? LEGEND_TEXT_X : LEGEND_X;
    return {
      text: { role: "legend", text, size, x, y: y + size * 0.35 },
      sample: sample ? { d: `M${LEGEND_X} ${rounded(y)} h28`, ...sample } : null,
    };
  });
  const keyHeight = legend.length === 0 ? 0 : legend.length * LEGEND_ROW + 16;

  return {
    x: left,
    width: Math.ceil(Math.max(right, left + keyWidth) - left),
    height: Math.ceil(layout.height + keyHeight),
    groups,
    edges,
    nodes,
    legend,
  };
}
