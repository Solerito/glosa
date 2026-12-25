/** Lo que dice el fragmento de la URL sobre el diagrama. Lo que no vale se apunta y se ignora. */
import type { DiagramGraph, ProjectModel } from "@glosa/engine";
import type { Route, Target } from "../../navigation/fragment";

export type Kind = DiagramGraph["kind"];
export type Depth = 1 | 2 | 3 | 4;
export type Direction = "callees" | "callers" | "both";

/** En el orden en que se ofrecen. */
export const KINDS: readonly { kind: Kind; slug: string }[] = [
  { kind: "dependencies", slug: "dependencias" },
  { kind: "classes", slug: "clases" },
  { kind: "calls", slug: "llamadas" },
  { kind: "entities", slug: "entidades" },
  { kind: "architecture", slug: "arquitectura" },
];
export const DEPTHS: readonly Depth[] = [1, 2, 3, 4];
export const WAYS: readonly { direction: Direction; slug: string }[] = [
  { direction: "both", slug: "ambos" },
  { direction: "callees", slug: "llama" },
  { direction: "callers", slug: "la-llaman" },
];
export const DEFAULT_DEPTH: Depth = 2;

export const slugOf = (kind: Kind) => KINDS.find((one) => one.kind === kind)?.slug as string;
export const hasFolder = (kind: Kind) =>
  kind === "dependencies" || kind === "classes" || kind === "entities";

export type Ignored = "type" | "folder" | "depth" | "way";

export interface Params {
  kind: Kind;
  folder: string | null;
  /** La función de la que parten las llamadas; puede que ya no exista. */
  symbol: string | null;
  depth: Depth;
  direction: Direction;
  ignored: Ignored[];
}

/** Las carpetas que se pueden elegir: las que tienen algo de lo que ese diagrama dibuja. */
export function foldersOf(model: ProjectModel, kind: Kind): string[] {
  if (!hasFolder(kind)) return [];
  const paths =
    kind === "entities"
      ? (model.entities ?? []).map(({ at }) => at.path)
      : (model.modules ?? []).map(({ path }) => path);
  const found = new Set<string>();
  for (const path of paths) {
    for (let at = path.lastIndexOf("/"); at > 0; at = path.lastIndexOf("/", at - 1)) {
      const folder = path.slice(0, at);
      if (found.has(folder)) break;
      found.add(folder);
    }
  }
  return [...found].sort();
}

export function readParams(route: Route, folders: (kind: Kind) => readonly string[]): Params {
  const none = { type: null, folder: null, depth: null, way: null };
  const { type, folder, depth, way } = route.diagram ?? none;
  const ignored: Ignored[] = [];
  const named = KINDS.find(({ slug }) => slug === type);
  if (type !== null && !named) ignored.push("type");
  const kind = named?.kind ?? "dependencies";

  let inside: string | null = null;
  if (folder && hasFolder(kind)) {
    if (folders(kind).includes(folder)) inside = folder;
    else ignored.push("folder");
  }
  let level = DEFAULT_DEPTH;
  let direction: Direction = "both";
  if (kind === "calls") {
    const asked = DEPTHS.find((one) => String(one) === depth);
    if (asked) level = asked;
    else if (depth !== null) ignored.push("depth");
    const chosen = WAYS.find(({ slug }) => slug === way);
    if (chosen) direction = chosen.direction;
    else if (way !== null) ignored.push("way");
  }
  const symbol = kind === "calls" ? route.symbol : null;
  return { kind, folder: inside, symbol, depth: level, direction, ignored };
}

/** La dirección de unos parámetros. Lo que está por defecto no se escribe. */
export function targetFor({ kind, folder, symbol, depth, direction }: Params): Target {
  const target: Target = { view: "diagramas" };
  if (kind !== "dependencies") target.type = slugOf(kind);
  if (folder !== null && hasFolder(kind)) target.folder = folder;
  if (kind !== "calls") return target;
  if (symbol !== null) target.symbol = symbol;
  if (depth !== DEFAULT_DEPTH) target.depth = depth;
  const way = WAYS.find((one) => one.direction === direction);
  if (way && direction !== "both") target.way = way.slug;
  return target;
}
