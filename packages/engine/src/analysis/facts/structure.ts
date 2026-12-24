// Las carpetas de primer nivel y las que tienen su propio manifiesto.
import type { FileRecord, ProjectFacts } from "../../model/project";
import { emptySpan } from "./text";

/** Las carpetas pedidas, como un árbol: así una ruta se recorre una sola vez. */
interface Folder {
  children: Map<string, Folder>;
  /** `null` si solo está de paso hacia otra. */
  listed: { path: string; fileCount: number; cited: string | null } | null;
}

const folder = (): Folder => ({ children: new Map(), listed: null });

function add(root: Folder, path: string, cited: string | null): void {
  let node = root;
  for (const name of path.split("/")) {
    let child = node.children.get(name);
    if (!child) {
      child = folder();
      node.children.set(name, child);
    }
    node = child;
  }
  node.listed ??= { path, fileCount: 0, cited };
}

/** Suma `path` a las carpetas pedidas que lo contienen. */
function count(root: Folder, path: string, found: NonNullable<Folder["listed"]>[]): void {
  let node = root;
  let start = 0;
  for (let slash = path.indexOf("/"); slash > 0; slash = path.indexOf("/", start)) {
    const child = node.children.get(path.slice(start, slash));
    if (!child) return;
    if (child.listed) {
      if (child.listed.fileCount === 0) found.push(child.listed);
      child.listed.fileCount += 1;
      child.listed.cited ??= path;
    }
    node = child;
    start = slash + 1;
  }
}

/**
 * `files`: lo que cuenta, ordenado por ruta. `manifests`: de cada carpeta con manifiesto, el
 * primero.
 */
export function structureFact(
  files: readonly FileRecord[],
  manifests: ReadonlyMap<string, string>,
): ProjectFacts["structure"] {
  const root = folder();
  for (const [path, manifest] of manifests) add(root, path, manifest);
  for (const { path } of files) {
    const slash = path.indexOf("/");
    if (slash > 0) add(root, path.slice(0, slash), null);
  }
  const found: NonNullable<Folder["listed"]>[] = [];
  for (const { path } of files) count(root, path, found);
  if (found.length === 0) return { status: "missing", lookedIn: [] };
  const items = found
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .map(({ path, fileCount, cited }) => ({
      value: { path, fileCount },
      sources: [{ path: cited ?? path, span: emptySpan() }],
      conflict: false,
    }));
  return { status: "found", items };
}
