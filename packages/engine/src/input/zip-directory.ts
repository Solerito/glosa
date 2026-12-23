// El índice de un zip: el final y el directorio central. Todo desplazamiento se comprueba
// contra el tamaño del buffer antes de usarlo. No descomprime nada.
import { decodeZipName } from "./encoding";
import { MAX_ENTRIES, MAX_PATH_LENGTH, MAX_REPORTED_PATH } from "./limits";

export interface ZipEntry {
  /** Tal como está escrito: aún sin comprobar. Las carpetas acaban en `/`. */
  name: string;
  /** El nombre pasa del máximo y `name` es solo su principio. */
  isOverlong: boolean;
  method: number;
  crc: number;
  compressedSize: number;
  /** El declarado. */
  size: number;
  localOffset: number;
  isSymlink: boolean;
}

export type ZipDirectory =
  { ok: true; entries: ZipEntry[] } | { ok: false; code: "input-unreadable" | "too-many-entries" };

const END_SIGNATURE = 0x06054b50;
const ENTRY_SIGNATURE = 0x02014b50;
const END_LENGTH = 22;
const ENTRY_LENGTH = 46;
const MAX_COMMENT = 0xffff;
/** Una ruta admitida ocupa como mucho tres bytes por carácter, y aún queda para la raíz. */
const MAX_NAME_BYTES = 4 * MAX_PATH_LENGTH;
/** De un nombre rechazado solo se enseñan 200 caracteres. */
const OVERLONG_PREFIX = 4 * MAX_REPORTED_PATH;
const UNREADABLE = { ok: false, code: "input-unreadable" } as const;
const TOO_MANY = { ok: false, code: "too-many-entries" } as const;

export function readZipDirectory(zip: Uint8Array): ZipDirectory {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = findEnd(view);
  if (end < 0) return UNREADABLE;

  const total = view.getUint16(end + 10, true);
  if (total > MAX_ENTRIES) return TOO_MANY;
  // Repartido en varios discos.
  if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0) return UNREADABLE;

  const start = view.getUint32(end + 16, true);
  const stop = start + view.getUint32(end + 12, true);
  // También para ZIP64, que aquí deja `0xFFFFFFFF`.
  if (stop > end) return UNREADABLE;

  const entries: ZipEntry[] = [];
  for (let at = start; at < stop; ) {
    if (at + ENTRY_LENGTH > stop || view.getUint32(at, true) !== ENTRY_SIGNATURE) return UNREADABLE;
    const flags = view.getUint16(at + 8, true);
    const nameStart = at + ENTRY_LENGTH;
    const nameEnd = nameStart + view.getUint16(at + 28, true);
    const next = nameEnd + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    // Bit 0: cifrado.
    if (next > stop || flags & 1) return UNREADABLE;
    // El recuento del final puede mentir: se cuentan las que hay.
    if (entries.length === MAX_ENTRIES) return TOO_MANY;

    entries.push({
      ...readName(zip.subarray(nameStart, nameEnd), (flags & 0x800) !== 0),
      method: view.getUint16(at + 10, true),
      crc: view.getUint32(at + 16, true),
      compressedSize: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      localOffset: view.getUint32(at + 42, true),
      // El modo Unix va en los 16 bits altos de los atributos externos.
      isSymlink: ((view.getUint32(at + 38, true) >>> 16) & 0o170000) === 0o120000,
    });
    at = next;
  }
  return entries.length === total ? { ok: true, entries } : UNREADABLE;
}

/** Los nombres que ya pasan claramente del máximo no se decodifican ni se guardan enteros. */
function readName(bytes: Uint8Array, saysUtf8: boolean) {
  if (bytes.length <= MAX_NAME_BYTES) {
    return { name: decodeZipName(bytes, saysUtf8), isOverlong: false };
  }
  // Sin partir un carácter de varios bytes: si no, un nombre UTF-8 se leería como CP437.
  let end = OVERLONG_PREFIX;
  while (end > OVERLONG_PREFIX - 3 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return { name: decodeZipName(bytes.subarray(0, end), saysUtf8), isOverlong: true };
}

/** El final va detrás de todo, salvo por un comentario de hasta 64 KB. */
function findEnd(view: DataView): number {
  const last = view.byteLength - END_LENGTH;
  for (let at = last; at >= 0 && at >= last - MAX_COMMENT; at -= 1) {
    if (
      view.getUint32(at, true) === END_SIGNATURE &&
      at + END_LENGTH + view.getUint16(at + 20, true) === view.byteLength
    ) {
      return at;
    }
  }
  return -1;
}
