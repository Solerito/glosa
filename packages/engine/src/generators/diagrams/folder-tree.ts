// Las carpetas que hacen de grupo: las que tienen cajas propias y las que juntan dos o más ramas.
// Una sin cajas y con una sola carpeta dentro no es un grupo aparte. No se crea un nodo por tramo de
// ruta: con rutas muy hondas serían millones.
import { KeyMap } from "./key-map";

export interface Folder {
  path: string;
  /** Cuántos tramos tiene su ruta. */
  depth: number;
  /** El grupo que la contiene, o -1. */
  parent: number;
}

export interface FolderTree {
  /** Cada una detrás de la que la contiene. */
  folders: Folder[];
  /** De cada caja, su grupo o -1. */
  folderOfBox: number[];
}

/** Hasta dónde llegan las carpetas comunes a dos rutas. */
function shared(a: string, b: string): string {
  let i = 0;
  while (i < a.length && a.charCodeAt(i) === b.charCodeAt(i)) i += 1;
  const isWhole = (path: string) => i === path.length || path[i] === "/";
  if (isWhole(a) && isWhole(b)) return a.slice(0, i);
  return a.slice(0, Math.max(a.lastIndexOf("/", i - 1), 0));
}

/**
 * Con una `/` al final, todo lo de una carpeta queda seguido y detrás de ella. Sin cambiar las barras
 * por otra cosa: con rutas muy hondas, eso solo ya cuesta un segundo.
 */
function inOrder(paths: string[]): string[] {
  return paths
    .map((path) => [`${path}/`, path] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, path]) => path);
}

/** `paths`: la carpeta de cada caja. `root`, la pedida: ni ella ni lo de fuera son un grupo. */
export function folderTree(paths: readonly string[], root: string): FolderTree {
  const isInside = (path: string) => path !== "" && path !== root;
  const seen = new KeyMap<true>();
  const distinct: string[] = [];
  const add = (path: string, into: string[]) => {
    if (!isInside(path) || seen.get(path)) return;
    seen.set(path, true);
    into.push(path);
  };
  for (const path of paths) add(path, distinct);

  const withBoxes = inOrder(distinct);
  const all = [...withBoxes];
  for (const [i, path] of withBoxes.entries()) {
    const next = withBoxes[i + 1];
    if (next === undefined) continue;
    const common = shared(path, next);
    if (common.length > root.length) add(common, all);
  }

  const folders: Folder[] = [];
  const indexes = new KeyMap<number>();
  const open: number[] = [];
  for (const path of inOrder(all)) {
    let parent = open.at(-1);
    while (parent !== undefined && !path.startsWith(`${folders[parent]?.path}/`)) {
      open.pop();
      parent = open.at(-1);
    }
    // Solo los tramos que añade a la que la contiene: contarlos todos costaría el cuadrado.
    const above = folders[parent ?? -1];
    let depth = above ? above.depth : 1;
    for (let slash = path.indexOf("/", above?.path.length ?? 0); slash >= 0; ) {
      depth += 1;
      slash = path.indexOf("/", slash + 1);
    }
    indexes.set(path, folders.length);
    open.push(folders.length);
    folders.push({ path, depth, parent: parent ?? -1 });
  }
  return {
    folders,
    folderOfBox: paths.map((path) => (isInside(path) ? (indexes.get(path) ?? -1) : -1)),
  };
}
