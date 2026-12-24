// Lo común a todos los grafos (R2 y R6 a R10 de la 2.5): juntar líneas, cerrar carpetas hasta que
// quepan y contar lo que no se ve. Cada grafo pone sus cajas y sus líneas, sin agrupar nada.
//
// Qué cuenta como total, para que «a la vista más ocultas = total»:
// - Cajas: las que recibe `assemble`, que son las que cumplen los filtros. Están a la vista las que
//   salen como caja propia; `omitted.nodes` son las demás, también las que están dentro de un grupo
//   cerrado, aunque su caja diga cuántas son. La caja de un grupo cerrado no es propia de ninguna.
// - Líneas: las distintas (origen, destino y tipo) entre esas cajas. Está a la vista la que une dos
//   cajas propias; `omitted.edges` son las demás. Una línea junta, que toca un grupo cerrado, se
//   enseña pero no es la línea propia de ninguna.
import type { DiagramGraph } from "../../model/output";
import type { Confidence, FilePath, ModuleId, SymbolId } from "../../model/project";
import { folderTree } from "./folder-tree";
import { type DiagramScope, MAX_DIAGRAM_NODES } from "./types";

export interface Box {
  id: string;
  label: string;
  rows: string[];
  ref: ModuleId | SymbolId | null;
  type: DiagramGraph["nodes"][number]["type"];
  path: FilePath | null;
  /** La carpeta por la que se agrupa; `""` si va suelta. */
  folder: string;
  /**
   * Un grupo aparte de las carpetas, que no se cierra y cuyas cajas son las primeras que sobran. Su
   * `id` no puede empezar por `g:`.
   */
  aside?: { id: string; label: string };
}

export interface Line {
  /** Posiciones en la lista de cajas. */
  from: number;
  to: number;
  kind: string;
  confidence: Confidence;
  inCycle: boolean;
  /** Cuántas relaciones representa. */
  weight: number;
  /** Lo que se escribe en la línea. */
  label?: string | null;
  /** Con él, la línea no se junta con otra entre las mismas cajas y del mismo tipo. */
  tag?: number;
}

/**
 * Al recortar, los huecos que se guardan como mucho a las carpetas cerradas: así se pueden abrir, y
 * lo que se ha abierto conserva sitio aunque haya cientos.
 */
const MAX_KEPT_CLOSED = 100;

/** De menos a más seguro. */
const CONFIDENCE: readonly Confidence[] = ["ambiguous", "inferred", "exact"];

export const surest = (a: Confidence, b: Confidence): Confidence =>
  CONFIDENCE.indexOf(a) >= CONFIDENCE.indexOf(b) ? a : b;

/** Las líneas, una por origen, destino, tipo y `tag`, con la certeza más segura de las suyas. */
export class Lines {
  private readonly found = new Map<string, Line>();

  /** Con `sums`, lo que representa la segunda se suma; sin él, es la misma relación repetida. */
  add(line: Line, sums = false): void {
    const key = `${line.from} ${line.to} ${line.kind} ${line.tag ?? ""}`;
    const same = this.found.get(key);
    if (!same) {
      this.found.set(key, { ...line });
      return;
    }
    same.confidence = surest(same.confidence, line.confidence);
    same.inCycle ||= line.inCycle;
    if (sums) same.weight += line.weight;
  }

  get all(): Line[] {
    return [...this.found.values()];
  }
}

export interface AssembleOptions {
  groups: DiagramScope["groups"];
  /** La carpeta pedida; `""` si es todo el proyecto. */
  root: string;
  /** Si no cabe, cerrar carpetas solo. Las llamadas no: se quedan las más cercanas. */
  closes: boolean;
  /** Al recortar, las de menor distancia van primero. */
  distance?: (box: number) => number;
  /** La caja que está siempre a la vista, con sus carpetas abiertas. */
  keep?: number;
}

interface Item {
  id: string;
  /** La caja que es, o -1 si es un grupo cerrado. */
  box: number;
  /** El grupo cerrado que es, o -1. */
  folder: number;
  /** Cuántas cajas lleva dentro. */
  weight: number;
  distance: number;
  /** Está dentro de un grupo abierto a mano. */
  opened: boolean;
  links: number;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function emptyGraph(kind: DiagramGraph["kind"]): DiagramGraph {
  return { kind, nodes: [], groups: [], edges: [], omitted: { nodes: 0, edges: 0 } };
}

export function assemble(
  kind: DiagramGraph["kind"],
  boxes: readonly Box[],
  lines: readonly Line[],
  options: AssembleOptions,
): DiagramGraph {
  const { groups, root, closes, distance = () => 0, keep = -1 } = options;
  const { folders, folderOfBox } = folderTree(
    boxes.map(({ folder, aside }) => (aside ? "" : folder)),
    root,
  );
  const idOf = (folder: number) => `g:${folders[folder]?.path}`;
  const parentOf = (folder: number) => folders[folder]?.parent ?? -1;
  const asked = folders.map((_, i) => groups.get(idOf(i)));
  const closed = asked.map((state) => state === "closed");
  for (let folder = folderOfBox[keep] ?? -1; folder >= 0; folder = parentOf(folder)) {
    closed[folder] = false;
  }
  // Abrir un grupo pide abiertos también los que lo contienen.
  const pinned = asked.map((state) => state === "open");
  for (let i = folders.length - 1; i >= 0; i -= 1) {
    const parent = parentOf(i);
    if (pinned[i] && parent >= 0) pinned[parent] = true;
  }

  /** Las cajas que se ven dentro de cada grupo, si está abierto. */
  const size = folders.map(() => 0);
  let total = 0;
  for (const [i, folder] of folderOfBox.entries()) {
    // Las de un grupo aparte no cierran carpetas: son las primeras que sobran.
    if (boxes[i]?.aside) continue;
    if (folder < 0) total += 1;
    else size[folder] = (size[folder] ?? 0) + 1;
  }
  for (let i = folders.length - 1; i >= 0; i -= 1) {
    const inside = closed[i] ? 1 : (size[i] ?? 0);
    const parent = parentOf(i);
    if (parent < 0) total += inside;
    else size[parent] = (size[parent] ?? 0) + inside;
  }

  if (closes && total > MAX_DIAGRAM_NODES) {
    const isHidden: boolean[] = [];
    const levels = new Map<number, number[]>();
    for (const [i, { parent, depth }] of folders.entries()) {
      isHidden[i] = parent >= 0 && Boolean(closed[parent] || isHidden[parent]);
      if (closed[i] || isHidden[i] || pinned[i]) continue;
      const level = levels.get(depth);
      if (level) level.push(i);
      else levels.set(depth, [i]);
    }
    // Las más hondas primero y, de las igual de hondas, la que más ahorra.
    for (const [, level] of [...levels].sort(([a], [b]) => b - a)) {
      level.sort((a, b) => (size[b] ?? 0) - (size[a] ?? 0) || a - b);
      for (const folder of level) {
        const saved = (size[folder] ?? 0) - 1;
        if (total <= MAX_DIAGRAM_NODES || saved <= 0) break;
        closed[folder] = true;
        total -= saved;
        for (let up = parentOf(folder); up >= 0; up = parentOf(up)) {
          size[up] = (size[up] ?? 0) - saved;
        }
      }
    }
  }

  // Si aun así lo abierto a mano no cabe, las demás carpetas de primer nivel se cierran, también las
  // de una sola caja: cerradas se quedan a la vista y se pueden abrir.
  if (closes && total > MAX_DIAGRAM_NODES && pinned.includes(true)) {
    for (const [i, { parent }] of folders.entries()) {
      if (parent < 0 && !pinned[i]) closed[i] = true;
    }
  }

  /** El grupo cerrado de más afuera en el que está cada uno, o -1. */
  const cover: number[] = [];
  const opened: boolean[] = [];
  for (const [i, { parent }] of folders.entries()) {
    const outer = cover[parent] ?? -1;
    cover[i] = outer >= 0 ? outer : closed[i] ? i : -1;
    opened[i] = asked[i] === "open" || Boolean(opened[parent]);
  }

  const items: Item[] = [];
  const itemOfFolder = new Map<number, number>();
  const itemOfBox = boxes.map((box, i) => {
    const folder = folderOfBox[i] ?? -1;
    const hiding = cover[folder] ?? -1;
    if (hiding < 0) {
      items.push({
        id: box.id,
        box: i,
        folder: -1,
        weight: 1,
        distance: distance(i),
        opened: Boolean(opened[folder]),
        links: 0,
      });
      return items.length - 1;
    }
    let at = itemOfFolder.get(hiding);
    if (at === undefined) {
      at = items.length;
      itemOfFolder.set(hiding, at);
      items.push({
        id: idOf(hiding),
        box: -1,
        folder: hiding,
        weight: 0,
        distance: distance(i),
        opened: Boolean(opened[parentOf(hiding)]),
        links: 0,
      });
    }
    const item = items[at] as Item;
    item.weight += 1;
    item.distance = Math.min(item.distance, distance(i));
    return at;
  });

  for (const { from, to } of lines) {
    const a = items[itemOfBox[from] ?? -1];
    const b = items[itemOfBox[to] ?? -1];
    if (!a || !b || a === b) continue;
    a.links += 1;
    b.links += 1;
  }

  let kept = items;
  if (items.length > MAX_DIAGRAM_NODES) {
    const inOrder = (a: Item, b: Item) =>
      a.distance - b.distance ||
      Number(b.opened) - Number(a.opened) ||
      b.links - a.links ||
      byText(a.id, b.id);
    // Las carpetas cerradas de fuera de lo abierto, primero las de primer nivel.
    const closedOutside = items
      .filter((item) => item.box < 0 && !item.opened)
      .sort(
        (a, b) =>
          Number(parentOf(a.folder) >= 0) - Number(parentOf(b.folder) >= 0) || inOrder(a, b),
      );
    const reserved = new Set(closedOutside.slice(0, MAX_KEPT_CLOSED));
    /** El origen, las carpetas con sitio guardado, las demás cajas y las de los grupos aparte. */
    const rank = (item: Item) => {
      if (item.box === keep && keep >= 0) return 0;
      if (reserved.has(item)) return 1;
      return boxes[item.box]?.aside ? 3 : 2;
    };
    // El marco de una carpeta abierta a mano que no cabe entera ocupa uno de los 150 huecos.
    const hasFrame = asked.some((state, i) => state === "open" && (cover[i] ?? -1) < 0);
    kept = [...items]
      .sort((a, b) => rank(a) - rank(b) || inOrder(a, b))
      .slice(0, MAX_DIAGRAM_NODES - (hasFrame ? 1 : 0));
  }
  kept = [...kept].sort((a, b) => byText(a.id, b.id));

  /** La posición de cada elemento entre las cajas que salen. */
  const nodeOf = new Map(kept.map((item, i) => [item, i]));
  const holdsNodes = new Set<number>();
  const asides = new Map<string, string>();
  const nodes = kept.map((item): DiagramGraph["nodes"][number] => {
    const box = boxes[item.box];
    const folder = box ? (folderOfBox[item.box] ?? -1) : parentOf(item.folder);
    for (let up = folder; up >= 0 && !holdsNodes.has(up); up = parentOf(up)) holdsNodes.add(up);
    if (box?.aside) asides.set(box.aside.id, box.aside.label);
    return {
      id: item.id,
      label: box ? box.label : (folders[item.folder]?.path ?? ""),
      rows: box ? [...box.rows] : [],
      groupId: box?.aside?.id ?? (folder >= 0 ? idOf(folder) : null),
      ref: box ? box.ref : null,
      weight: item.weight,
      type: box ? box.type : "folder",
      path: box ? box.path : (folders[item.folder]?.path ?? null),
    };
  });

  const shown: DiagramGraph["groups"] = [];
  for (const [i, { path }] of folders.entries()) {
    const covering = cover[i] ?? -1;
    if (covering >= 0 && covering !== i) continue;
    const isShown =
      covering === i ? nodeOf.has(items[itemOfFolder.get(i) ?? -1] as Item) : holdsNodes.has(i);
    if (isShown) shown.push({ id: idOf(i), label: path, collapsed: covering === i });
  }
  for (const [id, label] of asides) shown.push({ id, label, collapsed: false });

  const joined = new Lines();
  let own = 0;
  for (const line of lines) {
    const a = items[itemOfBox[line.from] ?? -1] as Item;
    const b = items[itemOfBox[line.to] ?? -1] as Item;
    const from = nodeOf.get(a);
    const to = nodeOf.get(b);
    if (from === undefined || to === undefined) continue;
    if (a.box >= 0 && b.box >= 0) own += 1;
    // Las de dentro de un grupo cerrado no se ven.
    else if (a === b) continue;
    joined.add({ ...line, from, to }, true);
  }

  return {
    kind,
    nodes,
    groups: shown,
    edges: joined.all
      .sort((a, b) => a.from - b.from || a.to - b.to || byText(a.kind, b.kind))
      .map(({ from, to, kind, confidence, inCycle, weight, label = null }, i) => ({
        id: `e${i}`,
        from: nodes[from]?.id ?? "",
        to: nodes[to]?.id ?? "",
        kind,
        confidence,
        inCycle,
        weight,
        label,
      })),
    omitted: {
      nodes: boxes.length - kept.filter(({ box }) => box >= 0).length,
      edges: lines.length - own,
    },
  };
}
