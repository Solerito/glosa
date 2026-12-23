// De bytes a texto: nombres del zip y contenido de los archivos.

// `lib: es2024` y `types: []` no traen estos dos, que existen igual en el navegador y en Node.
declare const TextDecoder: new (
  label: string,
  options?: { fatal?: boolean; ignoreBOM?: boolean },
) => { decode(bytes: Uint8Array): string };
declare const TextEncoder: new () => { encode(text: string): Uint8Array };

// `ignoreBOM` deja el BOM dentro del texto, que se entrega tal cual.
const utf8 = new TextDecoder("utf-8", { ignoreBOM: true });
const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const utf16 = new TextDecoder("utf-16le", { ignoreBOM: true });
const encoder = new TextEncoder();

// La mitad alta de la página 437, del byte 0x80 al 0xFF.
const CP437_HIGH =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐" +
  "└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0";

/** UTF-8 si es válido; si no, y el zip no dice que lo sea, CP437. */
export function decodeZipName(bytes: Uint8Array, saysUtf8: boolean): string {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return saysUtf8 ? utf8.decode(bytes) : decodeCp437(bytes);
  }
}

// Las unidades primero y el texto de una vez: sumar carácter a carácter deja una cuerda enorme.
function decodeCp437(bytes: Uint8Array): string {
  const units = new Uint16Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] as number;
    units[i] = byte < 0x80 ? byte : CP437_HIGH.charCodeAt(byte - 0x80);
  }
  return fromUnits(units);
}

function fromUnits(units: Uint8Array | Uint16Array): string {
  let text = "";
  for (let i = 0; i < units.length; i += 8192) {
    text += String.fromCharCode(...units.subarray(i, i + 8192));
  }
  return text;
}

/** UTF-8, o UTF-16 con BOM. `null` si tiene NUL: es binario. */
export function decodeText(bytes: Uint8Array): string | null {
  const isLittle = bytes[0] === 0xff && bytes[1] === 0xfe;
  const isBig = bytes[0] === 0xfe && bytes[1] === 0xff;
  if (!isLittle && !isBig) return bytes.includes(0) ? null : utf8.decode(bytes);

  const text = utf16.decode(isBig ? swapPairs(bytes) : bytes);
  return text.includes("\0") ? null : text;
}

function swapPairs(bytes: Uint8Array): Uint8Array {
  const swapped = bytes.slice();
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    swapped[i] = bytes[i + 1] ?? 0;
    swapped[i + 1] = bytes[i] ?? 0;
  }
  return swapped;
}

/** Un carácter por byte, para comparar como compara Git. */
export function latin1(bytes: Uint8Array): string {
  return fromUnits(bytes);
}

/** Los bytes UTF-8 de un texto, un carácter por byte. */
export function utf8Bytes(text: string): string {
  return /^[^\u0080-\uffff]*$/.test(text) ? text : latin1(encoder.encode(text));
}
