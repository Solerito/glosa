// Monta zips a mano para las pruebas: también cabeceras falsas, enlaces simbólicos, nombres
// hostiles y entradas cifradas, que ningún compresor normal escribiría.
import { crc32, deflateRawSync } from "node:zlib";

export const SYMLINK_MODE = 0o120777;

export interface ZipEntrySpec {
  /** Texto en UTF-8 o los bytes tal cual. */
  name: string | Uint8Array;
  data?: string | Uint8Array;
  /** 0 `stored`, 8 `deflate`; cualquier otro número se escribe tal cual. */
  method?: number;
  flags?: number;
  /** Modo Unix, en los 16 bits altos de los atributos externos. */
  mode?: number;
  /** Lo que irá comprimido, si no es el resultado de comprimir `data`. */
  compressed?: Uint8Array;
  declaredSize?: number;
  declaredCompressedSize?: number;
  crc?: number;
  localOffset?: number;
}

export interface ZipOptions {
  comment?: string;
  /** Lo que dirá el final del zip, aunque mienta. */
  totalEntries?: number;
  directoryOffset?: number;
  directorySize?: number;
}

const bytesOf = (value: string | Uint8Array): Uint8Array =>
  typeof value === "string" ? Buffer.from(value, "utf8") : value;

export function buildZip(entries: ZipEntrySpec[], options: ZipOptions = {}): Uint8Array {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = bytesOf(entry.name);
    const data = bytesOf(entry.data ?? "");
    const method = entry.method ?? 8;
    const compressed = entry.compressed ?? (method === 8 ? deflateRawSync(data) : data);
    const crc = entry.crc ?? crc32(data);
    const size = entry.declaredSize ?? data.length;
    const compressedSize = entry.declaredCompressedSize ?? compressed.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.flags ?? 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressedSize, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE((3 << 8) | 20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(entry.flags ?? 0, 8);
    header.writeUInt16LE(method, 10);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(compressedSize, 20);
    header.writeUInt32LE(size, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(((entry.mode ?? 0) << 16) >>> 0, 38);
    header.writeUInt32LE(entry.localOffset ?? offset, 42);

    locals.push(local, Buffer.from(name), Buffer.from(compressed));
    central.push(header, Buffer.from(name));
    offset += 30 + name.length + compressed.length;
  }

  const directory = Buffer.concat(central);
  const comment = Buffer.from(options.comment ?? "", "utf8");
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Math.min(entries.length, 0xffff), 8);
  end.writeUInt16LE(options.totalEntries ?? Math.min(entries.length, 0xffff), 10);
  end.writeUInt32LE(options.directorySize ?? directory.length, 12);
  end.writeUInt32LE(options.directoryOffset ?? offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return new Uint8Array(Buffer.concat([...locals, directory, end, comment]));
}
