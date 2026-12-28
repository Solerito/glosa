// Qué es código y dónde acaba un párrafo dentro de un comentario, con las reglas con las que luego se
// pinta (R21 de la 1.6). Todo en pasadas lineales: el comentario puede medir 1 MB.

/** Tres o más acentos graves sin ninguno detrás en la línea, o tres o más `~`. */
const OPENING = /^(?:(`{3,})[^`]*|(~{3,})[\s\S]*)$/;

const isRun = (line: string, sign: string) => line !== "" && line === sign.repeat(line.length);

/**
 * De cada línea que abre un bloque entre vallas, la que lo cierra. Uno sin cerrar no es un bloque:
 * lo que sigue se lee como cualquier otro texto.
 */
export function fences(lines: readonly string[]): ReadonlyMap<number, number> {
  const found = new Map<number, number>();
  const trimmed = lines.map((line) => line.trim());
  // La valla de cierre más larga que queda desde cada línea: así no se busca la que no está.
  const longest = { "`": new Int32Array(lines.length + 1), "~": new Int32Array(lines.length + 1) };
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const line = trimmed[at] as string;
    for (const sign of ["`", "~"] as const) {
      const own = isRun(line, sign) ? line.length : 0;
      longest[sign][at] = Math.max(longest[sign][at + 1] as number, own);
    }
  }
  for (let at = 0; at < lines.length; at += 1) {
    const opening = OPENING.exec(trimmed[at] as string);
    const fence = opening?.[1] ?? opening?.[2];
    if (!fence) continue;
    const sign = fence.charAt(0) as "`" | "~";
    if ((longest[sign][at + 1] as number) < fence.length) continue;
    let close = at + 1;
    while (
      !isRun(trimmed[close] as string, sign) ||
      (trimmed[close] as string).length < fence.length
    )
      close += 1;
    found.set(at, close);
    at = close;
  }
  return found;
}

/** Cuatro espacios o un tabulador: código sangrado. */
const INDENTED = /^(?: {4}| {0,3}\t)/;

/** Tras `::` o una directiva de reStructuredText, lo de debajo cuenta por su sangría. */
const ANNOUNCES = /(?:::|(?:^|\n)[ \t]*\.\.[ \t]+[a-z-]{1,30}::[^\n]*)$/;

/**
 * Las líneas de `[from, to)`, sin las que están en blanco en los extremos. La sangría de la primera
 * solo se quita si no llega a ser la de un bloque de código, ni la anuncia lo de delante.
 */
export function blockText(
  lines: readonly string[],
  from = 0,
  to = lines.length,
  isAnnounced = false,
): string {
  let start = from;
  while (start < to && (lines[start] as string).trim() === "") start += 1;
  const text = lines.slice(start, to).join("\n").trimEnd();
  return isAnnounced || INDENTED.test(text) ? text : text.trimStart();
}

/** El primer párrafo y lo demás. Una línea en blanco dentro de un bloque entre vallas no corta. */
export function paragraphs(lines: readonly string[]): { summary: string; description: string } {
  let start = 0;
  while (start < lines.length && (lines[start] as string).trim() === "") start += 1;
  const blocks = fences(lines);
  let end = start;
  while (end < lines.length && (lines[end] as string).trim() !== "") {
    end = (blocks.get(end) ?? end) + 1;
  }
  const summary = blockText(lines, start, end);
  return {
    summary,
    description: blockText(lines, end, lines.length, ANNOUNCES.test(summary)),
  };
}
