// Lo que hay en un zip o en una carpeta, con las rutas aún sin comprobar y sin leer nada.
import type { BinarySource, ProjectInput } from "../model/input";
import { MAX_FILE_BYTES } from "./limits";
import { type Extraction, extractEntry } from "./zip-content";
import type { ZipEntry } from "./zip-directory";

export interface SourceEntry {
  /** Tal como venía. */
  raw: string;
  /** Sin la barra final de las carpetas. */
  path: string;
  isFolder: boolean;
  isSymlink: boolean;
  /** El nombre pasa del máximo y `raw` es solo su principio. */
  isOverlong: boolean;
  /** El declarado. */
  size: number;
  /** Lo que queda de cada tope del proyecto: el descomprimido y el comprimido. */
  load(totalRemaining: number, packedRemaining: number): Promise<Extraction>;
}

export type FilesInput = Extract<ProjectInput, { kind: "files" }>;

export function zipEntries(zip: Uint8Array, entries: ZipEntry[]): SourceEntry[] {
  // `Compress-Archive` de Windows separa con `\`. Solo se entiende así si nadie usa `/`; las
  // comprobaciones de ruta van después, sobre el resultado.
  const usesBackslash = !entries.some((entry) => entry.name.includes("/"));
  // Algunos compresores escriben la propia raíz como `./`: no es nada.
  return entries
    .filter((entry) => entry.name !== "./")
    .map((entry) => {
      const name = usesBackslash ? entry.name.replaceAll("\\", "/") : entry.name;
      const isFolder = name.endsWith("/");
      return {
        raw: entry.name,
        path: isFolder ? name.slice(0, -1) : name,
        isFolder,
        isSymlink: entry.isSymlink,
        isOverlong: entry.isOverlong,
        size: entry.size,
        load: (totalRemaining, packedRemaining) =>
          extractEntry(zip, entry, totalRemaining, packedRemaining),
      };
    });
}

export function folderEntries(files: FilesInput["files"]): SourceEntry[] {
  return files.map(({ path, data }) => ({
    raw: path,
    path,
    isFolder: false,
    isSymlink: false,
    isOverlong: false,
    size: data.size,
    load: (totalRemaining) => readFile(data, totalRemaining),
  }));
}

/** De una carpeta no hay nada comprimido. */
async function readFile(data: BinarySource, totalRemaining: number): Promise<Extraction> {
  const none = { produced: 0, packed: 0 };
  if (data.size > MAX_FILE_BYTES) return { kind: "too-large", ...none };
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await data.arrayBuffer());
  } catch {
    return { kind: "failed", ...none };
  }
  const cost = { produced: bytes.length, packed: 0 };
  if (bytes.length > totalRemaining) return { kind: "over-total", ...cost };
  if (bytes.length > MAX_FILE_BYTES) return { kind: "too-large", ...cost };
  return bytes.length === data.size ? { kind: "ok", bytes, ...cost } : { kind: "failed", ...cost };
}
