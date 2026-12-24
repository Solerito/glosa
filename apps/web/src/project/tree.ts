/** El árbol de la revisión y sus cuentas, a partir del inventario. Sin React. */
import type { Inventory, InventoryFile, SkipReason } from "@glosa/engine";

/** Los de `PLAN.md` 4.5. */
export const MAX_INCLUDED_FILES = 5000;

export interface FileNode {
  kind: "file";
  name: string;
  path: string;
  file: InventoryFile;
}

export interface FolderNode {
  kind: "folder";
  name: string;
  path: string;
  /** Carpetas primero, cada grupo por nombre. */
  children: TreeNode[];
  /** Una carpeta que no se ha recorrido, como `node_modules`. */
  omitted: SkipReason | null;
}

export type TreeNode = FileNode | FolderNode;

export function buildTree({ files, omittedFolders }: Inventory): FolderNode {
  const root: FolderNode = { kind: "folder", name: "", path: "", children: [], omitted: null };
  const folders = new Map<string, FolderNode>([["", root]]);

  function folderAt(path: string): FolderNode {
    const found = folders.get(path);
    if (found) return found;
    const slash = path.lastIndexOf("/");
    const parent = folderAt(slash < 0 ? "" : path.slice(0, slash));
    const name = path.slice(slash + 1);
    const folder: FolderNode = { kind: "folder", name, path, children: [], omitted: null };
    parent.children.push(folder);
    folders.set(path, folder);
    return folder;
  }

  for (const file of files) {
    const slash = file.path.lastIndexOf("/");
    const parent = folderAt(slash < 0 ? "" : file.path.slice(0, slash));
    const name = file.path.slice(slash + 1);
    parent.children.push({ kind: "file", name, path: file.path, file });
  }
  for (const { path, reason } of omittedFolders) folderAt(path).omitted = reason;

  const collator = new Intl.Collator("es", { numeric: true });
  for (const folder of folders.values()) {
    folder.children.sort((a, b) =>
      a.kind === b.kind ? collator.compare(a.name, b.name) : a.kind === "folder" ? -1 : 1,
    );
  }
  return root;
}

export const isLocked = ({ decision }: InventoryFile) =>
  decision.kind === "skip" && decision.locked;

export function isIncluded(file: InventoryFile, overrides: ReadonlyMap<string, boolean>): boolean {
  if (isLocked(file)) return false;
  return overrides.get(file.path) ?? file.decision.kind === "include";
}

export interface FolderCounts {
  files: number;
  included: number;
  /** Los que se pueden cambiar. */
  toggleable: number;
}

export function countFolders(
  root: FolderNode,
  overrides: ReadonlyMap<string, boolean>,
): Map<string, FolderCounts> {
  const counts = new Map<string, FolderCounts>();
  function visit(folder: FolderNode): FolderCounts {
    const total = { files: 0, included: 0, toggleable: 0 };
    for (const child of folder.children) {
      if (child.kind === "folder") {
        const inner = visit(child);
        total.files += inner.files;
        total.included += inner.included;
        total.toggleable += inner.toggleable;
      } else {
        total.files += 1;
        if (isIncluded(child.file, overrides)) total.included += 1;
        if (!isLocked(child.file)) total.toggleable += 1;
      }
    }
    counts.set(folder.path, total);
    return total;
  }
  visit(root);
  return counts;
}

export function summarizeSelection({ files }: Inventory, overrides: ReadonlyMap<string, boolean>) {
  let included = 0;
  let bytes = 0;
  let sources = 0;
  for (const file of files) {
    if (!isIncluded(file, overrides)) continue;
    included += 1;
    bytes += file.size;
    if (file.role === "source") sources += 1;
  }
  return { included, bytes, sources, ignored: files.length - included };
}

function* filesUnder(folder: FolderNode): Generator<InventoryFile> {
  for (const child of folder.children) {
    if (child.kind === "file") yield child.file;
    else yield* filesUnder(child);
  }
}

/** Los cambios nuevos, guardando solo lo que difiere de lo propuesto. */
export function setIncluded(
  node: TreeNode,
  include: boolean,
  overrides: ReadonlyMap<string, boolean>,
): Map<string, boolean> {
  const next = new Map(overrides);
  for (const file of node.kind === "file" ? [node.file] : filesUnder(node)) {
    if (isLocked(file)) continue;
    if (include === (file.decision.kind === "include")) next.delete(file.path);
    else next.set(file.path, include);
  }
  return next;
}
