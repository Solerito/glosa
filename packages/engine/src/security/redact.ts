// Cambia las claves de un texto por `***` (R19 a R23 de la 1.5). Lo demás queda byte a byte.
import { assignments } from "./assignments";
import { type Finding, MASK } from "./finding";
import { knownFormats } from "./formats";
import { privateKeys } from "./pem";

/** Al tapar una clave puede quedar a la vista otra que iba pegada. */
const MAX_PASSES = 4;

/** Lo que hay que tapar, en orden y sin pisarse. */
function findings(text: string, isCode: boolean): Finding[] {
  const found: Finding[] = [];
  knownFormats(text, found);
  privateKeys(text, found, isCode);
  assignments(text, found);
  found.sort((a, b) => a.start - b.start || b.end - a.end);

  // Los que se pisan son uno: `API_KEY=ghp_…` es una sola clave.
  const merged: Finding[] = [];
  for (const finding of found) {
    const last = merged.at(-1);
    if (last && finding.start < last.end) last.end = Math.max(last.end, finding.end);
    else merged.push({ ...finding });
  }
  return merged;
}

function pass(text: string): { text: string; count: number } {
  const merged = findings(text, false);
  const parts: string[] = [];
  const groups = new Set<number>();
  let count = 0;
  let from = 0;
  for (const { start, end, group } of merged) {
    if (text.slice(start, end) === MASK) continue;
    parts.push(text.slice(from, start), MASK);
    from = end;
    if (group === null) count += 1;
    else groups.add(group);
  }
  if (from === 0) return { text, count: 0 };
  parts.push(text.slice(from));
  return { text: parts.join(""), count: count + groups.size };
}

export function redactSecrets(text: string): { text: string; count: number } {
  let result = pass(text);
  for (let done = 1; done < MAX_PASSES && result.count > 0; done += 1) {
    const again = pass(result.text);
    if (again.count === 0) break;
    result = { text: again.text, count: result.count + again.count };
  }
  return result;
}

/**
 * La letra que ocupa el sitio de una clave en el código que se va a analizar. Es una letra para que
 * lo que era un identificador lo siga siendo, y de las que casi nadie escribe.
 */
const HIDDEN = "ꙮ";
/** Las tiras de la marca, aunque lleven barras invertidas en medio. */
const HIDDEN_RUN = /ꙮ(?:\\*ꙮ)*/g;
/** Lo ya tapado, que las formas que admiten cualquier signo volverían a encontrar. */
const IS_HIDDEN = /^[ꙮ\\\r\n]*$/;

/**
 * El mismo código con cada carácter de una clave cambiado por una letra: mide lo mismo y las líneas
 * no se mueven, así que las posiciones valen. Lo que se recorte de él ya va tapado, se corte por
 * donde se corte. Las barras invertidas se quedan: quitarlas podría dejar una cadena sin cerrar.
 */
export function hideSecrets(source: string): string {
  let text = source;
  for (let done = 0; done < MAX_PASSES; done += 1) {
    const parts: string[] = [];
    let from = 0;
    for (const { start, end } of findings(text, true)) {
      const secret = text.slice(start, end);
      if (secret === MASK || IS_HIDDEN.test(secret)) continue;
      parts.push(text.slice(from, start), secret.replace(/[^\r\n\\]/g, HIDDEN));
      from = end;
    }
    if (from === 0) break;
    parts.push(text.slice(from));
    text = parts.join("");
  }
  return text;
}

/** Cambia por `***` las marcas de `hideSecrets` en un texto sacado del código, y las cuenta. */
export function maskHidden(text: string): { text: string; count: number } {
  let count = 0;
  const masked = text.replace(HIDDEN_RUN, () => {
    count += 1;
    return MASK;
  });
  return { text: masked, count };
}
