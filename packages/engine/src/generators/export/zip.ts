// Un `.zip` escrito archivo a archivo, para poder avisar entre uno y otro (R1 de la 1.12): `zipSync`
// los comprime todos de una vez.
import { deflateSync, strToU8, Zip, ZipPassThrough } from "fflate";

export interface ExportProgress {
  done: number;
  total: number;
}

/** Cada cuánto se avisa, lo que llegue antes. El motor no tiene reloj. */
const REPORT_FILES = 100;
const REPORT_CHARS = 256 * 1024;

/**
 * Comprime cada archivo entero, como `zipSync`: `ZipDeflate` reserva unos 100 kB por archivo, y
 * hay proyectos de miles.
 */
class Deflated extends ZipPassThrough {
  override compression = 8;

  protected override process(chunk: Uint8Array<ArrayBuffer>, final: boolean): void {
    this.ondata(null, deflateSync(chunk), final);
  }
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(chunks.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/** Cada archivo se escribe justo antes de comprimirlo: no se guardan todos los textos a la vez. */
export function zipPages(
  files: readonly (readonly [string, () => string])[],
  mtime: Date,
  onProgress?: (progress: ExportProgress) => void,
): Uint8Array {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });

  const total = files.length;
  let done = 0;
  let pendingFiles = 0;
  let pendingChars = 0;
  onProgress?.({ done, total });
  for (const [name, write] of files) {
    const text = write();
    const file = new Deflated(name);
    file.mtime = mtime;
    zip.add(file);
    file.push(strToU8(text), true);

    done += 1;
    pendingFiles += 1;
    pendingChars += text.length;
    if (done < total && pendingFiles < REPORT_FILES && pendingChars < REPORT_CHARS) continue;
    pendingFiles = 0;
    pendingChars = 0;
    onProgress?.({ done, total });
  }
  zip.end();
  return concat(chunks);
}
