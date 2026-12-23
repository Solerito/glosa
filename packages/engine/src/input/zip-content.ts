// Descomprime una entrada del zip, cortando en cuanto se pasa de un tope.
import { inflateRaw } from "./inflate";
import { MAX_FILE_BYTES } from "./limits";
import type { ZipEntry } from "./zip-directory";

/** Lo que ha costado, de verdad y también si se corta o falla. */
export type Extraction = {
  /** Bytes que han salido. */
  produced: number;
  /** Bytes comprimidos que se han leído. */
  packed: number;
} & (
  | { kind: "ok"; bytes: Uint8Array }
  | { kind: "too-large" }
  | { kind: "over-total" }
  | { kind: "failed" }
);

const LOCAL_SIGNATURE = 0x04034b50;
const LOCAL_LENGTH = 30;
/** Más comprimido que esto no es un archivo de 1 MB: no se sigue leyendo. */
const MAX_COMPRESSED = MAX_FILE_BYTES + 65_536;

/** `totalRemaining` y `packedRemaining`: lo que queda de cada tope del proyecto. */
export async function extractEntry(
  zip: Uint8Array,
  entry: ZipEntry,
  totalRemaining: number,
  packedRemaining: number,
): Promise<Extraction> {
  const data = compressedData(zip, entry);
  if (data === null || (entry.method !== 0 && entry.method !== 8)) {
    return { kind: "failed", produced: 0, packed: 0 };
  }

  const limit = Math.min(MAX_FILE_BYTES, totalRemaining);
  const output =
    entry.method === 0
      ? copy(data, limit, packedRemaining)
      : await inflate(data, limit, packedRemaining);
  const { produced, packed, bytes, isOutOfPacked } = output;
  const cost = { produced, packed };
  if (produced > totalRemaining || isOutOfPacked) return { kind: "over-total", ...cost };
  if (produced > MAX_FILE_BYTES) return { kind: "too-large", ...cost };
  if (bytes === null || produced !== entry.size || crc32(bytes) !== entry.crc) {
    return { kind: "failed", ...cost };
  }
  return { kind: "ok", bytes, ...cost };
}

/** La cabecera local solo sirve para saber dónde empiezan los datos. */
function compressedData(zip: Uint8Array, entry: ZipEntry): Uint8Array | null {
  const at = entry.localOffset;
  if (at + LOCAL_LENGTH > zip.length) return null;
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  if (view.getUint32(at, true) !== LOCAL_SIGNATURE) return null;
  const start = at + LOCAL_LENGTH + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  const end = start + entry.compressedSize;
  return end > zip.length ? null : zip.subarray(start, end);
}

interface Output {
  produced: number;
  packed: number;
  /** `null` si los datos están mal o pasan de un tope. */
  bytes: Uint8Array | null;
  /** Se ha acabado lo que se podía leer comprimido. */
  isOutOfPacked: boolean;
}

/** Sin comprimir: lo que no cabe ni se copia. */
function copy(data: Uint8Array, limit: number, packedRemaining: number): Output {
  const none = { packed: 0, bytes: null, isOutOfPacked: false };
  if (data.length > limit) {
    return { ...none, produced: Math.min(data.length, MAX_FILE_BYTES + 1) };
  }
  if (data.length > packedRemaining) return { ...none, produced: 0, isOutOfPacked: true };
  const { length } = data;
  return { produced: length, packed: length, bytes: data.slice(), isOutOfPacked: false };
}

async function inflate(data: Uint8Array, limit: number, packedRemaining: number): Promise<Output> {
  const source = data.subarray(0, Math.min(MAX_COMPRESSED, packedRemaining));
  const { fed, produced, bytes } = await inflateRaw(source, limit);
  // Si no se ha podido leer entero, lo que haya salido no vale.
  const isWhole = source.length === data.length;
  const isOutOfPacked =
    !isWhole && source.length === packedRemaining && fed === source.length && produced <= limit;
  return { produced, packed: fed, bytes: isWhole ? bytes : null, isOutOfPacked };
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value;
});

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  // Por índice: recorre hasta 1 MB por archivo y el iterador cuesta varias veces más.
  for (let i = 0; i < bytes.length; i += 1) {
    value = (CRC_TABLE[(value ^ (bytes[i] as number)) & 0xff] as number) ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}
