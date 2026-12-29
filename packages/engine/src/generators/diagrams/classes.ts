// Una caja por tipo con miembros y líneas de herencia (R14 y R15 de la 2.5).
import type { DiagramGraph } from "../../model/output";
import type { ProjectModel, SymbolKind, SymbolNode } from "../../model/project";
import { arityOf, nameKey, symbolKeys } from "../identity";
import { assemble, type Box, Lines } from "./graph";
import { KeyMap } from "./key-map";
import { folderOf, modulesInScope } from "./scope";
import { DIAGRAM_TEXTS as TEXTS } from "./texts";
import type { DiagramRequest } from "./types";

const BOXES: ReadonlySet<SymbolKind> = new Set(["class", "interface", "struct", "record", "enum"]);
/** Lo que se declara dentro de un tipo y no es un miembro suyo. */
const NOT_MEMBERS: ReadonlySet<SymbolKind> = new Set([...BOXES, "namespace", "type-alias"]);
const MAX_MEMBERS = 12;
/** De una firma en una caja. */
const MAX_ROW = 80;

/** Una fila de una caja, sin partir un carácter por la mitad. */
export function cut(text: string): string {
  if (text.length <= MAX_ROW) return text;
  const last = text.charCodeAt(MAX_ROW - 2);
  const end = last >= 0xd800 && last <= 0xdbff ? MAX_ROW - 2 : MAX_ROW - 1;
  return `${text.slice(0, end)}…`;
}

/** Los públicos primero y, dentro de cada parte, como están escritos. */
function rows(members: SymbolNode[]): string[] {
  members.sort(
    (a, b) =>
      Number(b.visibility === "public") - Number(a.visibility === "public") ||
      a.span.startOffset - b.span.startOffset ||
      (a.id < b.id ? -1 : 1),
  );
  const shown = members.slice(0, MAX_MEMBERS).map(({ signature }) => cut(signature));
  const rest = members.length - shown.length;
  return rest > 0 ? [...shown, TEXTS.moreMembers(rest)] : shown;
}

/**
 * Cómo se llama cada tipo: su nombre y, si hay otro que se llama igual con menos genéricos, los
 * suyos, como en la referencia.
 */
function titles(found: readonly SymbolNode[]): string[] {
  const least = new KeyMap<number>();
  for (const symbol of found) {
    const key = nameKey(symbol);
    least.set(key, Math.min(least.get(key) ?? Number.POSITIVE_INFINITY, arityOf(symbol)));
  }
  return found.map((symbol) => {
    const { qualifiedName, typeParameters } = symbol;
    const hasSmaller = arityOf(symbol) > (least.get(nameKey(symbol)) as number);
    return hasSmaller ? `${qualifiedName}<${typeParameters.join(", ")}>` : qualifiedName;
  });
}

export function classesDiagram(
  model: ProjectModel,
  request: Extract<DiagramRequest, { kind: "classes" }>,
): DiagramGraph {
  const { folder, tests, related, groups } = request;
  const paths = new KeyMap<string>();
  for (const { id, path } of modulesInScope(model, folder, tests)) paths.set(id, path);

  const found: { symbol: SymbolNode; path: string; members: SymbolNode[] }[] = [];
  const indexes = new KeyMap<number>();
  /** Las partes de un mismo tipo (una interfaz, una `partial`) son una caja, como en la referencia. */
  const declared = new KeyMap<number>();
  const keys = symbolKeys(model.symbols);
  for (const symbol of model.symbols) {
    const path = BOXES.has(symbol.kind) ? paths.get(symbol.moduleId) : undefined;
    if (path === undefined) continue;
    const key = keys.get(symbol.id) as string;
    let at = declared.get(key);
    if (at === undefined) {
      at = found.length;
      declared.set(key, at);
      found.push({ symbol, path, members: [] });
    }
    indexes.set(symbol.id, at);
  }
  for (const symbol of model.symbols) {
    if (symbol.parentId === null || NOT_MEMBERS.has(symbol.kind)) continue;
    const owner = indexes.get(symbol.parentId);
    if (owner !== undefined) found[owner]?.members.push(symbol);
  }

  const lines = new Lines();
  const isRelated = found.map(() => false);
  for (const { kind, from, targets, confidence } of model.relations) {
    if (kind !== "extends" && kind !== "implements") continue;
    const source = indexes.get(from);
    if (source === undefined) continue;
    for (const target of targets) {
      const to = target.kind === "symbol" ? indexes.get(target.id) : undefined;
      if (to === undefined) continue;
      lines.add({ from: source, to, kind, confidence, inCycle: false, weight: 1 });
      isRelated[source] = isRelated[to] = true;
    }
  }

  const boxes: Box[] = [];
  const names = titles(found.map(({ symbol }) => symbol));
  /** La posición de cada tipo entre las cajas, si sale. */
  const boxOf = found.map(({ symbol, path, members }, i) => {
    if (related && !isRelated[i]) return -1;
    const { id, kind } = symbol;
    const own = { id, label: names[i] as string, rows: rows(members), ref: id };
    boxes.push({ ...own, type: kind, path, folder: folderOf(path) });
    return boxes.length - 1;
  });
  const placed = lines.all.map((line) => ({
    ...line,
    from: boxOf[line.from] ?? -1,
    to: boxOf[line.to] ?? -1,
  }));
  return assemble("classes", boxes, placed, { groups, root: folder ?? "", closes: true });
}
