/** De lo que da el navegador a un `ProjectInput`. Nada se lee todavía, salvo los nombres. */
import type { OmittedFolder, ProjectInput } from "@glosa/engine";
import { MAX_REPO_BYTES, REPO_TIMEOUT_MS, type RepoRequest } from "./github";

/** El de `PLAN.md` 4.5: no se sigue recorriendo una carpeta que ya se ha pasado. */
export const MAX_ENTRIES = 20_000;
export const SAMPLE_URL = "/sample/taller.zip";

export type InputErrorCode =
  | "unsupported-drop"
  | "folder-unreadable"
  | "sample-failed"
  | "engine-unavailable"
  | "too-many-entries"
  | RepoInputCode;

/** Los de abrir un repositorio. Una rama que no existe y un repositorio que no, dan el mismo 404. */
export type RepoInputCode =
  | "repo-rejected"
  | "repo-not-found"
  | "repo-ref-not-found"
  | "repo-too-large"
  | "repo-timeout"
  | "repo-unavailable"
  | "repo-rate-limited"
  | "repo-offline";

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
  // Un zip cuyo origen es el ejemplo: así la lista de guardados no lo confunde con uno subido.
  return { kind: "zip", origin: { kind: "sample" }, data: sample };
}

export const REPO_URL = "/api/repo";

/** La respuesta de la ruta a un fallo. Lo que no sea suyo (un proxy, el cortafuegos) va por estado. */
async function repoFailure(response: Response, ref: string | null): Promise<RepoInputCode> {
  const code = await response.json().then(
    (body: { code?: unknown } | null) => body?.code,
    () => undefined,
  );
  if (code === "not-found") return ref === null ? "repo-not-found" : "repo-ref-not-found";
  if (code === "invalid-request" || code === "forbidden") return "repo-rejected";
  if (code === "too-large") return "repo-too-large";
  if (code === "timeout" || response.status === 504) return "repo-timeout";
  if (code === "rate-limited" || response.status === 429) return "repo-rate-limited";
  return "repo-unavailable";
}

/**
 * Si el zip trae su registro final. Vercel cierra como completa una descarga que el servidor ha
 * cortado, así que no basta con que el flujo acabe bien.
 */
async function hasZipEnd(zip: Blob): Promise<boolean> {
  const tail = new DataView(await zip.slice(-(22 + 0xffff)).arrayBuffer());
  for (let at = tail.byteLength - 22; at >= 0; at -= 1) {
    if (tail.getUint32(at, true) !== 0x06054b50) continue;
    if (at + 22 + tail.getUint16(at + 20, true) === tail.byteLength) return true;
  }
  return false;
}

/**
 * Lo único que sale del navegador con el nombre de un proyecto, y va en el cuerpo. `onBytes` recibe
 * lo descargado hasta el momento.
 */
export async function fromGitHub(
  { owner, repo, ref }: RepoRequest,
  signal: AbortSignal,
  onBytes: (received: number) => void,
): Promise<ProjectInput> {
  const started = Date.now();
  const offline = () => new InputError("repo-offline");
  let response: Response;
  try {
    response = await fetch(REPO_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner, repo, ref }),
      signal,
    });
  } catch {
    throw offline();
  }
  if (!response.ok) throw new InputError(await repoFailure(response, ref));

  const chunks: BlobPart[] = [];
  let received = 0;
  const tooLarge = () => new InputError("repo-too-large");
  // El servidor corta el flujo sin poder decir por qué: se deduce de lo que ha llegado.
  const cut = () => {
    if (!navigator.onLine) return offline();
    if (received > MAX_REPO_BYTES - 2 * 1024 * 1024) return tooLarge();
    if (Date.now() - started > REPO_TIMEOUT_MS - 2000) return new InputError("repo-timeout");
    return new InputError("repo-unavailable");
  };
  try {
    const reader = response.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_REPO_BYTES) {
        void reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
      onBytes(received);
    }
  } catch (error) {
    throw error instanceof InputError ? error : cut();
  }
  const data = new Blob(chunks);
  if (!(await hasZipEnd(data))) throw cut();
  const origin = { kind: "github" as const, owner, repo, ref: ref ?? "HEAD" };
  return { kind: "zip", origin, data };
}
