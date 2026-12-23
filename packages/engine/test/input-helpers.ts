// Entradas de prueba para `openInput`.
import { constants, crc32, deflateRawSync } from "node:zlib";
import { type OpenedInput, openInput } from "../src/input/open";
import type { BinarySource, OmittedFolder, ProjectInput } from "../src/model/input";
import type { ProjectOrigin } from "../src/model/project";
import { buildZip, type ZipEntrySpec, type ZipOptions } from "./zip-builder";

export const MB = 1_048_576;

export const LANGUAGES = [
  { id: "typescript", extensions: ["ts", "tsx", "mts", "cts"] },
  { id: "javascript", extensions: ["js", "jsx", "mjs", "cjs"] },
  { id: "python", extensions: ["py"] },
  { id: "csharp", extensions: ["cs"] },
];

/** Un `BinarySource` que apunta cuántas veces se ha leído. */
export function source(content: string | Uint8Array, size?: number) {
  const bytes = typeof content === "string" ? new Uint8Array(Buffer.from(content)) : content;
  const result = {
    size: size ?? bytes.length,
    reads: 0,
    async arrayBuffer(): Promise<ArrayBuffer> {
      result.reads += 1;
      return new Uint8Array(bytes).buffer;
    },
  };
  return result;
}

export type Files = Record<string, string | Uint8Array | BinarySource>;

export function folderInput(files: Files, omittedFolders: OmittedFolder[] = []): ProjectInput {
  return {
    kind: "files",
    origin: { kind: "folder", folderName: "carpeta" },
    files: Object.entries(files).map(([path, content]) => ({
      path,
      data:
        typeof content === "string" || content instanceof Uint8Array ? source(content) : content,
    })),
    omittedFolders,
  };
}

export function zipInput(
  entries: ZipEntrySpec[],
  origin: ProjectOrigin = { kind: "zip", fileName: "proyecto.zip" },
  options: ZipOptions = {},
): ProjectInput {
  return { kind: "zip", origin, data: source(buildZip(entries, options)) };
}

export async function open(input: ProjectInput, languages = LANGUAGES): Promise<OpenedInput> {
  const result = await openInput(input, languages);
  if (!result.ok) throw new Error(result.code);
  return result.project;
}

export const paths = (project: OpenedInput) => project.inventory.files.map((file) => file.path);

/** `include`, o el motivo; con `!` si no se puede incluir a mano. */
export function decisions(files: OpenedInput["inventory"]["files"]): Record<string, string> {
  return Object.fromEntries(
    files.map(({ path, decision }) => [
      path,
      decision.kind === "include" ? "include" : `${decision.reason}${decision.locked ? "!" : ""}`,
    ]),
  );
}

/**
 * Megabytes de ceros ya comprimidos, sin tenerlos nunca en memoria: cada trozo vaciado acaba en
 * un byte entero y se puede repetir.
 */
export function zeroBomb(megabytes: number): { compressed: Uint8Array; crc: number } {
  const zeros = Buffer.alloc(MB);
  const block = deflateRawSync(zeros, { finishFlush: constants.Z_SYNC_FLUSH });
  let crc = 0;
  for (let i = 0; i < megabytes; i += 1) crc = crc32(zeros, crc);
  const blocks = Array.from({ length: megabytes }, () => block);
  return { compressed: Buffer.concat([...blocks, deflateRawSync("")]), crc };
}
