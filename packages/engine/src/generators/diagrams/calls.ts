// Desde una función, lo que llama y quien la llama, hasta una profundidad (R16 a R18b de la 2.5).
// Las cajas son las que se alcanzan; las líneas, todas las llamadas que hay entre ellas.
import type { DiagramGraph } from "../../model/output";
import type { ProjectModel, SymbolKind, SymbolNode } from "../../model/project";
import { isAnonymous } from "../identity";
import { assemble, type Box, emptyGraph, type Line, Lines } from "./graph";
import { KeyMap } from "./key-map";
import { folderOf, modulesInScope } from "./scope";
import type { DiagramRequest } from "./types";

const CALLABLE: ReadonlySet<SymbolKind> = new Set(["function", "method", "constructor"]);

/**
 * Las que se llaman igual en el mismo sitio son sobrecargas: una sola, la primera escrita, que es a
 * la que apunta el análisis. Las `_` decoradas son cada una la suya. Devuelve cada una con los
 * identificadores de todas.
 */
function overloads(symbols: readonly SymbolNode[]): { first: SymbolNode; ids: string[] }[] {
  const places = new KeyMap<{ first: SymbolNode; ids: string[] }>();
  const found: { first: SymbolNode; ids: string[] }[] = [];
  for (const symbol of symbols) {
    const { id, moduleId, parentId, kind, name, modifiers, span } = symbol;
    const isStatic = modifiers.includes("static");
    // Con la longitud del nombre por delante no se confunden dos sitios. Sin `JSON.stringify`: son
    // decenas de miles.
    const own = isAnonymous(symbol) ? id : (parentId ?? moduleId);
    const key = `${kind} ${isStatic} ${name.length} ${name}${own}`;
    let place = places.get(key);
    if (!place) {
      place = { first: symbol, ids: [] };
      places.set(key, place);
      found.push(place);
    }
    place.ids.push(id);
    const { first } = place;
    const earlier = span.startOffset - first.span.startOffset || (id < first.id ? -1 : 1);
    if (earlier < 0) place.first = symbol;
  }
  return found;
}

/**
 * Los que se alcanzan desde `origin` en `depth` pasos o menos. Devuelve todos, y apunta en
 * `distances` a cuántos pasos está cada uno.
 */
function reach(
  next: readonly (readonly number[])[],
  origin: number,
  depth: number,
  distances: Map<number, number>,
): ReadonlySet<number> {
  const seen = new Set([origin]);
  let level = [origin];
  for (let distance = 1; distance <= depth && level.length > 0; distance += 1) {
    const found: number[] = [];
    for (const node of level) {
      for (const other of next[node] ?? []) {
        if (seen.has(other)) continue;
        seen.add(other);
        found.push(other);
        distances.set(other, Math.min(distance, distances.get(other) ?? distance));
      }
    }
    level = found;
  }
  return seen;
}

export function callsDiagram(
  model: ProjectModel,
  request: Extract<DiagramRequest, { kind: "calls" }>,
): DiagramGraph {
  const { from, depth, direction, possible, tests, groups } = request;
  const paths = new KeyMap<string>();
  /** Lo que puede ser una caja: los módulos, por su código suelto, y los símbolos. */
  const nodes: Box[] = [];
  const indexes = new KeyMap<number>();
  for (const { id, name, path } of modulesInScope(model, null, tests)) {
    paths.set(id, path);
    indexes.set(id, nodes.length);
    const own = { id, label: name, rows: [], ref: id, folder: folderOf(path) };
    nodes.push({ ...own, type: "module", path });
  }

  const callables: SymbolNode[] = [];
  const others: SymbolNode[] = [];
  for (const symbol of model.symbols) {
    (CALLABLE.has(symbol.kind) ? callables : others).push(symbol);
  }
  const add = (symbol: SymbolNode, ids: readonly string[]) => {
    const path = paths.get(symbol.moduleId);
    if (path === undefined) return false;
    for (const id of ids) indexes.set(id, nodes.length);
    const { id, kind, qualifiedName } = symbol;
    const own = { id, label: qualifiedName, rows: [], ref: id, folder: folderOf(path) };
    nodes.push({ ...own, type: kind, path });
    return true;
  };
  let origin: number | undefined;
  /** De cada clase, la caja de su constructor. */
  const constructorOf = new KeyMap<number>();
  for (const { first, ids } of overloads(callables)) {
    if (!add(first, ids)) continue;
    if (ids.includes(from)) origin = nodes.length - 1;
    if (first.kind === "constructor" && first.parentId !== null) {
      constructorOf.set(first.parentId, nodes.length - 1);
    }
  }
  if (origin === undefined) return emptyGraph("calls");
  for (const symbol of others) add(symbol, [symbol.id]);

  const links: Line[] = [];
  /** Las de quien instancia una clase a su constructor: solo para «quién la llama». */
  const intoConstructors: Line[] = [];
  const callees: number[][] = nodes.map(() => []);
  const callers: number[][] = nodes.map(() => []);
  for (const { kind, from: caller, targets, confidence } of model.relations) {
    if (kind !== "calls" && kind !== "instantiates") continue;
    if (!possible && confidence === "ambiguous") continue;
    const source = indexes.get(caller);
    if (source === undefined) continue;
    for (const target of targets) {
      if (target.kind === "external") continue;
      const to = indexes.get(target.id);
      if (to === undefined) continue;
      const link = { from: source, to, kind, confidence, inCycle: false, weight: 1 };
      links.push(link);
      callees[source]?.push(to);
      callers[to]?.push(source);
      const built = constructorOf.get(target.id);
      if (built === undefined) continue;
      intoConstructors.push({ ...link, to: built });
      callers[built]?.push(source);
    }
  }

  const distances = new Map([[origin, 0]]);
  if (direction !== "callers") reach(callees, origin, depth, distances);
  const calledBy =
    direction === "callees" ? new Set<number>() : reach(callers, origin, depth, distances);

  const reached = [...distances.keys()];
  const boxOf = new Map(reached.map((node, i) => [node, i]));
  // Solo las que unen dos alcanzados: juntar las demás sería trabajo tirado.
  const between = new Lines();
  const join = (link: Line) => {
    const source = boxOf.get(link.from);
    const to = boxOf.get(link.to);
    if (source !== undefined && to !== undefined) between.add({ ...link, from: source, to });
  };
  for (const link of links) join(link);
  for (const link of intoConstructors) if (calledBy.has(link.to)) join(link);
  return assemble(
    "calls",
    reached.map((node) => nodes[node] as Box),
    between.all,
    {
      groups,
      root: "",
      closes: false,
      distance: (box) => distances.get(reached[box] as number) ?? 0,
      keep: boxOf.get(origin) as number,
    },
  );
}
