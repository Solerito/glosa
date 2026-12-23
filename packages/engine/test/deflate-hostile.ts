// Deflate legítimo que no produce ningún byte y cuesta mucho de recorrer: bloques dinámicos vacíos
// con códigos de hasta 15 bits, que obligan a montar una tabla de 32 KB por bloque.
export function emptyDynamicBlocks(blocks: number): Uint8Array {
  const out: number[] = [];
  let pending = 0;
  let used = 0;
  const bit = (value: number) => {
    pending |= value << used;
    used += 1;
    if (used === 8) {
      out.push(pending);
      pending = 0;
      used = 0;
    }
  };
  /** Los números van por el bit bajo; los códigos Huffman, por el alto. */
  const number = (value: number, length: number) => {
    for (let i = 0; i < length; i += 1) bit((value >> i) & 1);
  };
  const code = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i -= 1) bit((value >> i) & 1);
  };
  const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  /** Longitudes 1 a 15 y el 18, todos con 4 bits. */
  const lengthCode = (symbol: number) => code(symbol === 18 ? 15 : symbol - 1, 4);

  for (let block = 0; block < blocks; block += 1) {
    number(0, 1);
    number(2, 2);
    number(0, 5);
    number(0, 5);
    number(15, 4);
    for (const symbol of order) number(symbol === 18 || (symbol >= 1 && symbol <= 15) ? 4 : 0, 3);
    for (let length = 1; length <= 14; length += 1) lengthCode(length);
    lengthCode(15);
    lengthCode(18);
    number(127, 7);
    lengthCode(18);
    number(241 - 138 - 11, 7);
    lengthCode(15);
    lengthCode(1);
    code(0x7fff, 15);
  }
  number(1, 1);
  number(1, 2);
  code(0, 7);
  if (used > 0) out.push(pending);
  return Uint8Array.from(out);
}
