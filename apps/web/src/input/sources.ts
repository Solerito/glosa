/** De lo que da el navegador a un `ProjectInput`. Nada se lee todavía, salvo los nombres. */
import type { OmittedFolder, ProjectInput } from "@glosa/engine";

/** El de `PLAN.md` 4.5: no se sigue recorriendo una carpeta que ya se ha pasado. */
export const MAX_ENTRIES = 20_000;
export const SAMPLE_URL = "/sample/taller.zip";

export type InputErrorCode =
  | "unsupported-drop"
  | "folder-unreadable"
  | "sample-failed"
  | "engine-unavailable"
  | "too-many-entries";

export class InputError extends Error {
  constructor(readonly code: InputErrorCode) {
    super(code);
  }
}

type FilesInput = Extract<ProjectInput, { kind: "files" }>;

/**
 * `unreadable`: no se pudo abrir al recorrer la carpeta. El worker hace que al leerlo falle: una
 * función no se puede mandar, y la marca sí.
 */
export type FolderFile = FilesInput["files"][number] & { unreadable?: true };

/** El motor solo se carga al usarlo: la portada no lo necesita para pintarse. */
async function omittedReason() {
  try {
    return (await import("@glosa/engine")).omittedFolderReason;
  } catch {
    // No se ha podido descargar: la carpeta no tiene la culpa.
    throw new InputError("engine-unavailable");
  }
}

export function fromZip(file: Blob & { name: string }): ProjectInput {
  return { kind: "zip", origin: { kind: "zip", fileName: file.name }, data: file };
}

export const isZipName = (name: string) => name.toLowerCase().endsWith(".zip");

function folderInput(
  folderName: string,
  files: FilesInput["files"],
  omitted: Map<string, OmittedFolder["reason"]>,
): ProjectInput {
  const omittedFolders = [...omitted].map(([path, reason]) => ({ path, reason }));
  return { kind: "files", origin: { kind: "folder", folderName }, files, omittedFolders };
}

/** Lo de `webkitdirectory`: la primera parte de cada ruta es la carpeta elegida. */
export async function fromFileList(list: Iterable<File>): Promise<ProjectInput> {
  const reasonFor = await omittedReason();
  const files: FilesInput["files"] = [];
  const omitted = new Map<string, OmittedFolder["reason"]>();
  let folderName = "";
  for (const file of list) {
    const parts = (file.webkitRelativePath || file.name).split("/");
    const root = parts.length > 1 ? parts.shift() : undefined;
    folderName ||= root ?? "";
    const at = parts.slice(0, -1).findIndex((part) => reasonFor(part) !== null);
    if (at >= 0) {
      const reason = reasonFor(parts[at] as string);
      if (reason) omitted.set(parts.slice(0, at + 1).join("/"), reason);
      continue;
    }
    if (files.length >= MAX_ENTRIES) throw new InputError("too-many-entries");
    files.push({ path: parts.join("/"), data: file });
  }
  return folderInput(folderName, files, omitted);
}

/** Un árbol de carpetas, venga de donde venga. */
interface Node {
  name: string;
  isFolder: boolean;
  children(signal?: AbortSignal): Promise<Node[]>;
  file(): Promise<File>;
}

async function walk(folderName: string, root: Node, signal?: AbortSignal): Promise<ProjectInput> {
  const reasonFor = await omittedReason();
  const files: FolderFile[] = [];
  const omitted = new Map<string, OmittedFolder["reason"]>();
  const pending: { node: Node; prefix: string }[] = [{ node: root, prefix: "" }];
  for (let next = pending.pop(); next; next = pending.pop()) {
    for (const child of await next.node.children(signal)) {
      signal?.throwIfAborted();
      const path = `${next.prefix}${child.name}`;
      if (child.isFolder) {
        const reason = reasonFor(child.name);
        if (reason) omitted.set(path, reason);
        else pending.push({ node: child, prefix: `${path}/` });
        continue;
      }
      if (files.length >= MAX_ENTRIES) throw new InputError("too-many-entries");
      try {
        files.push({ path, data: await child.file() });
      } catch {
        // Borrado mientras se recorría, o sin permiso: queda en la lista y se anota al leerlo.
        files.push({ path, data: new Blob([]), unreadable: true });
      }
    }
  }
  return folderInput(folderName, files, omitted);
}

/** `lib.dom` no trae el recorrido de `FileSystemDirectoryHandle`. */
export interface DirectoryHandle {
  kind: "directory";
  name: string;
  values(): AsyncIterable<
    DirectoryHandle | { kind: "file"; name: string; getFile(): Promise<File> }
  >;
}

function handleNode(handle: DirectoryHandle | { kind: "file"; name: string; getFile?: unknown }) {
  const node: Node = {
    name: handle.name,
    isFolder: handle.kind === "directory",
    async children(signal) {
      const children: Node[] = [];
      for await (const child of (handle as DirectoryHandle).values()) {
        signal?.throwIfAborted();
        children.push(handleNode(child));
      }
      return children;
    },
    file: () => (handle as { getFile(): Promise<File> }).getFile(),
  };
  return node;
}

export const fromDirectoryHandle = (handle: DirectoryHandle, signal?: AbortSignal) =>
  walk(handle.name, handleNode(handle), signal);

function entryNode(entry: FileSystemEntry): Node {
  return {
    name: entry.name,
    isFolder: entry.isDirectory,
    async children(signal) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      const children: Node[] = [];
      // `readEntries` da los hijos por tandas; una vacía es el final.
      for (;;) {
        signal?.throwIfAborted();
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        );
        if (batch.length === 0) return children;
        for (const child of batch) children.push(entryNode(child));
        if (children.length > MAX_ENTRIES) throw new InputError("too-many-entries");
      }
    },
    file: () =>
      new Promise((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)),
  };
}

/**
 * Lo soltado: un zip o una carpeta; `null`, otra cosa. Hay que llamarla dentro del propio evento,
 * porque después el navegador vacía `DataTransfer`.
 */
export function readDrop(
  transfer: DataTransfer,
): { source: "zip" | "folder"; read: (signal?: AbortSignal) => Promise<ProjectInput> } | null {
  const items = [...transfer.items].filter((item) => item.kind === "file");
  const [item] = items;
  if (!item || items.length !== 1) return null;
  const entry = item.webkitGetAsEntry?.() ?? null;
  if (entry?.isDirectory)
    return { source: "folder", read: (signal) => walk(entry.name, entryNode(entry), signal) };
  const file = item.getAsFile();
  if (!file || !isZipName(file.name)) return null;
  return { source: "zip", read: () => Promise.resolve(fromZip(file)) };
}

let sample: Blob | undefined;

/** Se descarga una vez; después no necesita red. */
export async function fromSample(signal: AbortSignal): Promise<ProjectInput> {
  if (!sample) {
    try {
      const response = await fetch(SAMPLE_URL, { signal });
      if (!response.ok) throw new InputError("sample-failed");
      sample = await response.blob();
    } catch {
      throw new InputError("sample-failed");
    }
  }
  return { kind: "zip", origin: { kind: "zip", fileName: "taller.zip" }, data: sample };
}
