// Posiciones de las cajas, los grupos y las líneas (R1 a R6 de la 2.7).
//
// Cada grupo se coloca por separado con dagre, de dentro afuera, y en el de fuera es una caja más.
// Así dos grupos no se pisan nunca y no hace falta el modo `compound` de dagre, que lanza con
// diagramas grandes. Una línea se coloca donde se juntan sus dos cajas y luego llega hasta ellas.
import { Graph, layout } from "@dagrejs/dagre";
import type { DiagramGraph, DiagramLayout } from "../../model/output";
import { boxContents, edgeText, FONT, PADDING_X, textWidth } from "./box";
import { KeyMap } from "./key-map";
import { fitLabel } from "./label";
import { nesting } from "./nesting";
import { goAround } from "./route";

type Point = DiagramLayout["edges"][number]["points"][number];
type Rect = Omit<DiagramLayout["nodes"][number], "id">;

/** Alrededor de todo. */
const MARGIN = 24;
const GROUP_PADDING = 16;
/** Arriba de un grupo, con su nombre. */
const GROUP_HEADER = 38;
/**
 * Líneas que coloca dagre como mucho. Con más, las demás van rectas de caja a caja: el tiempo y la
 * memoria de dagre crecen con las líneas por las capas que cruzan, y con 150 cajas unidas todas
 * con todas agota 2 GB. Las líneas se pintan todas igual.
 */
const MAX_ROUTED_EDGES = 1000;

const LOOP_HEIGHT = 14;
const LOOP_STEP = 18;

const round = (value: number) => Math.round(value * 100) / 100;

/** Dónde va el texto de una línea: en el centro de su recorrido. */
export function labelPoint(points: readonly Point[]): Point {
  const after = points[Math.floor(points.length / 2)] as Point;
  if (points.length % 2 === 1) return after;
  const before = points[points.length / 2 - 1] as Point;
  return { x: (before.x + after.x) / 2, y: (before.y + after.y) / 2 };
}

export const labelSize = (text: string) => ({
  width: textWidth(text, FONT.edge.size) + 6,
  height: FONT.edge.height,
});

const centre = ({ x, y, width, height }: Rect): Point => ({ x: x + width / 2, y: y + height / 2 });

/** El punto del borde de una caja en dirección a `towards`. */
function onBorder(rect: Rect, towards: Point): Point {
  const { x, y } = centre(rect);
  const dx = towards.x - x;
  const dy = towards.y - y;
  if (dx === 0 && dy === 0) return { x: rect.x + rect.width, y };
  const byWidth = dx === 0 ? Number.POSITIVE_INFINITY : rect.width / 2 / Math.abs(dx);
  const byHeight = dy === 0 ? Number.POSITIVE_INFINITY : rect.height / 2 / Math.abs(dy);
  // El lado que se cruza antes se pone tal cual, sin error de coma flotante.
  if (byWidth < byHeight) return { x: dx > 0 ? rect.x + rect.width : rect.x, y: y + dy * byWidth };
  return { x: x + dx * byHeight, y: dy > 0 ? rect.y + rect.height : rect.y };
}

/** Una línea de una caja a sí misma: sale por arriba y vuelve. */
function loop(rect: Rect, at: number): Point[] {
  const x = rect.x + rect.width / 2;
  const half = Math.min(12 + 3 * at, rect.width / 2 - 8);
  const top = rect.y - LOOP_HEIGHT - LOOP_STEP * at;
  return [
    { x: x - half, y: rect.y },
    { x: x - half, y: top },
    { x: x + half, y: top },
    { x: x + half, y: rect.y },
  ];
}

/** Todo lo colocado dentro de un grupo, para saber cuánto ocupa. */
class Bounds {
  left = Number.POSITIVE_INFINITY;
  top = Number.POSITIVE_INFINITY;
  right = Number.NEGATIVE_INFINITY;
  bottom = Number.NEGATIVE_INFINITY;

  add(x: number, y: number, width = 0, height = 0): void {
    this.left = Math.min(this.left, x);
    this.top = Math.min(this.top, y);
    this.right = Math.max(this.right, x + width);
    this.bottom = Math.max(this.bottom, y + height);
  }

  addLine(points: readonly Point[], text: string | null): void {
    for (const { x, y } of points) this.add(x, y);
    if (text === null) return;
    const { x, y } = labelPoint(points);
    const { width, height } = labelSize(text);
    this.add(x - width / 2, y - height / 2, width, height);
  }
}

/** Una línea entre dos cajas distintas, vista desde el grupo más pequeño que las contiene. */
interface Link {
  edge: number;
  from: number;
  to: number;
  /** Lo que, dentro de ese grupo, contiene cada extremo. */
  outerFrom: number;
  outerTo: number;
  /** Los puntos de dagre; `null` si va recta. */
  route: Point[] | null;
}

export function layoutDiagram(graph: DiagramGraph): DiagramLayout {
  const open = graph.groups.filter(({ collapsed }) => !collapsed);
  if (graph.nodes.length === 0 && open.length === 0) {
    return { width: 0, height: 0, nodes: [], groups: [], edges: [] };
  }

  // Todo lleva un número: las cajas, los grupos abiertos detrás y, al final, el diagrama entero.
  const boxes = boxContents(graph);
  const count = boxes.length;
  const root = count + open.length;
  const parent = new Int32Array(root + 1).fill(root);
  const depth = new Int32Array(root + 1);

  /** Los grupos, cada uno detrás del que lo contiene. */
  const sorted = nesting(open.map(({ id }, i) => ({ id, item: count + i })));
  const groupItems = new KeyMap<number>();
  for (const { group, depth: around, parent: outer } of sorted) {
    parent[group.item] = outer?.item ?? root;
    depth[group.item] = around + 1;
    groupItems.set(group.id, group.item);
  }
  const nodeItems = new KeyMap<number>();
  for (const [i, { id, groupId }] of graph.nodes.entries()) {
    nodeItems.set(id, i);
    const group = groupId === null ? undefined : groupItems.get(groupId);
    parent[i] = group ?? root;
    depth[i] = (depth[group ?? root] as number) + 1;
  }

  const children: number[][] = Array.from({ length: root + 1 }, () => []);
  for (let item = 0; item < root; item += 1) children[parent[item] as number]?.push(item);

  const links: Link[][] = Array.from({ length: root + 1 }, () => []);
  const loops: number[][] = boxes.map(() => []);
  const texts = graph.edges.map(edgeText);
  const between: Link[] = [];
  /** De cada línea que se pinta, sus dos cajas. */
  const ends = graph.edges.map(({ from, to }, edge) => {
    const a = nodeItems.get(from);
    const b = nodeItems.get(to);
    if (a === undefined || b === undefined) return null;
    if (a === b) {
      loops[a]?.push(edge);
      return { from: a, to: b };
    }
    let outerFrom: number = a;
    let outerTo: number = b;
    while ((depth[outerFrom] as number) > (depth[outerTo] as number)) {
      outerFrom = parent[outerFrom] as number;
    }
    while ((depth[outerTo] as number) > (depth[outerFrom] as number)) {
      outerTo = parent[outerTo] as number;
    }
    while (parent[outerFrom] !== parent[outerTo]) {
      outerFrom = parent[outerFrom] as number;
      outerTo = parent[outerTo] as number;
    }
    const link = { edge, from: a, to: b, outerFrom, outerTo, route: null };
    links[parent[outerFrom] as number]?.push(link);
    between.push(link);
    return { from: a, to: b };
  });
  /** Las que coloca dagre, repartidas por todo el grafo. */
  const routed = new Set<Link>();
  const share = Math.min(1, MAX_ROUTED_EDGES / between.length);
  for (const [i, link] of between.entries()) {
    if (Math.floor((i + 1) * share) > Math.floor(i * share)) routed.add(link);
  }

  const size: { width: number; height: number }[] = boxes.map(({ width, height }) => ({
    width,
    height,
  }));
  /** Dónde está cada cosa dentro de lo de su grupo, y dónde empieza lo de cada grupo. */
  const local: Point[] = Array.from({ length: root }, () => ({ x: 0, y: 0 }));
  const inset: Point[] = Array.from({ length: root + 1 }, () => ({ x: 0, y: 0 }));
  const localLoops: Point[][] = [];

  const arrange = (container: number) => {
    const inside = children[container] as number[];
    const dagre = new Graph({ multigraph: true });
    dagre.setGraph({
      rankdir: graph.kind === "classes" ? "BT" : "LR",
      nodesep: 28,
      ranksep: 56,
      edgesep: 12,
      acyclicer: "greedy",
    });
    for (const item of inside) {
      let { width, height } = size[item] as { width: number; height: number };
      const own = item < count ? (loops[item] as number[]) : [];
      if (own.length > 0) {
        // Sitio por arriba para sus líneas a sí misma, y lo mismo por abajo para que quede centrada.
        height += 2 * (LOOP_HEIGHT + LOOP_STEP * (own.length - 1) + FONT.edge.height);
        for (const edge of own) width = Math.max(width, labelSize(texts[edge] ?? "").width);
      }
      dagre.setNode(`n${item}`, { width, height });
    }
    const here = links[container] as Link[];
    for (const { edge, outerFrom, outerTo } of here.filter((link) => routed.has(link))) {
      const text = texts[edge] ?? null;
      const label = text === null ? {} : { ...labelSize(text), labelpos: "c" as const };
      dagre.setEdge(`n${outerFrom}`, `n${outerTo}`, label, `e${edge}`);
    }
    layout(dagre);

    const bounds = new Bounds();
    for (const item of inside) {
      const { x, y } = dagre.node(`n${item}`) as { x: number; y: number };
      const { width, height } = size[item] as { width: number; height: number };
      const at = { x: x - width / 2, y: y - height / 2 };
      local[item] = at;
      const own = dagre.node(`n${item}`) as { width: number; height: number };
      bounds.add(x - own.width / 2, y - own.height / 2, own.width, own.height);
      for (const [i, edge] of (item < count ? (loops[item] as number[]) : []).entries()) {
        const points = loop({ ...at, width, height }, i);
        localLoops[edge] = points;
        bounds.addLine(points, texts[edge] ?? null);
      }
    }
    for (const link of here) {
      const { edge, outerFrom, outerTo } = link;
      if (!routed.has(link)) continue;
      const found = dagre.edge({ v: `n${outerFrom}`, w: `n${outerTo}`, name: `e${edge}` });
      link.route = (found?.points as Point[] | undefined) ?? null;
      if (link.route) bounds.addLine(link.route, texts[edge] ?? null);
    }
    return bounds;
  };

  /** Coloca lo de un grupo y lo deja empezando en 0. */
  const settle = (container: number) => {
    if ((children[container] as number[]).length === 0) return { width: 0, height: 0 };
    const bounds = arrange(container);
    const shift = (point: Point) => {
      point.x -= bounds.left;
      point.y -= bounds.top;
    };
    for (const item of children[container] as number[]) {
      shift(local[item] as Point);
      for (const edge of item < count ? (loops[item] as number[]) : []) {
        localLoops[edge]?.forEach(shift);
      }
    }
    for (const { route } of links[container] as Link[]) route?.forEach(shift);
    return { width: bounds.right - bounds.left, height: bounds.bottom - bounds.top };
  };

  // De dentro afuera: cada grupo necesita saber lo que ocupan los suyos.
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const { item } = (sorted[i] as (typeof sorted)[number]).group;
    const content = settle(item);
    const name = fitLabel(open[item - count]?.label ?? "");
    const header = textWidth(name, FONT.group.size) + 2 * PADDING_X;
    const width = Math.max(content.width + 2 * GROUP_PADDING, header);
    inset[item] = { x: (width - content.width) / 2, y: GROUP_HEADER };
    size[item] = { width, height: content.height + GROUP_HEADER + GROUP_PADDING };
  }
  const whole = settle(root);

  /** Dónde empieza lo de cada grupo, ya en el diagrama. */
  const origin: Point[] = Array.from({ length: root + 1 }, () => ({ x: MARGIN, y: MARGIN }));
  const rects: Rect[] = [];
  const place = (item: number) => {
    const from = origin[parent[item] as number] as Point;
    const at = local[item] as Point;
    const { width, height } = size[item] as { width: number; height: number };
    rects[item] = { x: round(from.x + at.x), y: round(from.y + at.y), width, height };
  };
  for (const { group } of sorted) {
    const { item } = group;
    place(item);
    const { x, y } = rects[item] as Rect;
    const own = inset[item] as Point;
    origin[item] = { x: x + own.x, y: y + own.y };
  }
  for (let item = 0; item < count; item += 1) place(item);
  const nodeRects = rects.slice(0, count);

  const points: Point[][] = [];
  const absolute = (container: number, { x, y }: Point): Point => {
    const from = origin[container] as Point;
    return { x: round(from.x + x), y: round(from.y + y) };
  };
  for (const [container, here] of links.entries()) {
    for (const { edge, from, to, outerFrom, outerTo, route } of here) {
      const way = route?.map((point) => absolute(container, point)) ?? [];
      // Los extremos de dagre tocan la caja que él ve. Si es un grupo, la línea sigue hacia dentro.
      const inner = way.slice(outerFrom === from ? 1 : 0, outerTo === to ? -1 : undefined);
      const source = rects[from] as Rect;
      const target = rects[to] as Rect;
      const join = (middle: readonly Point[]) => [
        onBorder(source, middle[0] ?? centre(target)),
        ...middle,
        onBorder(target, middle.at(-1) ?? centre(source)),
      ];
      // Las que no coloca dagre van rectas, pasen por donde pasen.
      const path = route
        ? join(goAround(join(inner), nodeRects, source, target).slice(1, -1))
        : join([]);
      points[edge] = path.map(({ x, y }) => ({ x: round(x), y: round(y) }));
    }
  }
  for (const [edge, way] of localLoops.entries()) {
    if (!way) continue;
    const container = parent[(ends[edge] as { from: number }).from] as number;
    points[edge] = way.map((point) => absolute(container, point));
  }

  return {
    width: round(whole.width + 2 * MARGIN),
    height: round(whole.height + 2 * MARGIN),
    nodes: graph.nodes.map(({ id }, i) => ({ id, ...(rects[i] as Rect) })),
    groups: open.map(({ id }, i) => ({ id, ...(rects[count + i] as Rect) })),
    edges: graph.edges.flatMap(({ id }, i) =>
      ends[i] ? [{ id, points: points[i] as Point[] }] : [],
    ),
  };
}
