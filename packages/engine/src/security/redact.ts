// Cambia las claves de un texto por `***` (R19 a R23 de la 1.5). Lo demás queda byte a byte.
import { assignments } from "./assignments";
import { type Finding, MASK } from "./finding";
import { knownFormats } from "./formats";
import { privateKeys } from "./pem";

/** Al tapar una clave puede quedar a la vista otra que iba pegada. */
const MAX_PASSES = 4;

function pass(text: string): { text: string; count: number } {
  const found: Finding[] = [];
  knownFormats(text, found);
  privateKeys(text, found);
  assignments(text, found);
  found.sort((a, b) => a.start - b.start || b.end - a.end);

  // Los que se pisan son uno: `API_KEY=ghp_…` es una sola clave.
  const merged: Finding[] = [];
  for (const finding of found) {
    const last = merged.at(-1);
    if (last && finding.start < last.end) last.end = Math.max(last.end, finding.end);
    else merged.push({ ...finding });
  }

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
