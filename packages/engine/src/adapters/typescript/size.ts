// Cuánto ocupa el resultado, en bytes UTF-8 de su JSON (R22). Se cuentan a mano: el motor no tiene
// `TextEncoder`.
const NOT_ASCII = /[\u0080-\uffff]/;

export function utf8Bytes(text: string): number {
  if (!NOT_ASCII.test(text)) return text.length;
  let bytes = 0;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code < 0x80) bytes += 1;
    // Las dos mitades de un par suman 4; una suelta la escribe `JSON.stringify` en ASCII.
    else if (code < 0x800 || (code >= 0xd800 && code <= 0xdfff)) bytes += 2;
    else bytes += 3;
  }
  return bytes;
}

export const jsonBytes = (value: unknown): number => utf8Bytes(JSON.stringify(value));

/**
 * Los primeros que caben en `room`, con su coma, y lo que ocupan. Solo se mide hasta el primero que
 * no cabe, y en orden: un padre va antes que sus hijos.
 */
export function whatFits<T>(
  items: readonly T[],
  room: number,
  extra: (item: T) => number = () => 0,
): { kept: T[]; bytes: number } {
  let bytes = 0;
  let count = 0;
  for (const item of items) {
    const next = bytes + jsonBytes(item) + 1 + extra(item);
    if (next > room) break;
    bytes = next;
    count += 1;
  }
  return { kept: items.slice(0, count), bytes };
}
