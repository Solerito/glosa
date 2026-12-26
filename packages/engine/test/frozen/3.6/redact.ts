// Cambia las claves de un texto por `***` (R19 a R23 de la 1.5). Lo demás queda byte a byte.
import { assignments } from "./assignments";
import { commandKeys } from "./commands";
import {
  DEFAULT_MARKS,
  type Finding,
  type Group,
  isDone,
  MASK,
  marksFor,
  newGroup,
  rootOf,
} from "./finding";
import { assignments as floor } from "./floor";
import { knownFormats } from "./formats";
import { privateKeys } from "./pem";
import { positionalPasswords } from "./positional";
import { randomKeys } from "./random";
import { splitKeys } from "./split";
import { sourceOf } from "./values";

/** Al tapar una clave puede quedar a la vista otra que iba pegada. */
const MAX_PASSES = 4;

/**
 * Qué formas se miran. `extended`, las aprendidas con C# (3.3): el motor no las usa en TypeScript,
 * JavaScript ni Python, ni fuera de los `.cs`.
 */
export interface SecretOptions {
  extended?: boolean;
}

/** Lo que cierra una etiqueta de un comentario XML no es parte de una clave. */
function beforeClosingTag(text: string, finding: Finding): Finding {
  const tag = text.slice(finding.start, finding.end).search(/<\/[A-Za-z]/);
  return tag < 0 ? finding : { ...finding, end: finding.start + tag };
}

/** Lo que va delante de la comilla de una `f"…"` y, en C#, de una `$"…"`. */
const INTERPOLATED = /(?<![\w$])(?:[rR]?[fF]|[fF][rR])$/;
const INTERPOLATED_EXTENDED = /(?<![\w$])(?:[rR]?[fF]|[fF][rR]|\$@?|@\$)$/;

/** Con qué empieza lo que se rellena en la cadena que se abre justo antes de `start`. */
function holeOf(text: string, start: number, extended: boolean): string | null {
  const quote = text.charAt(start - 1);
  if (quote === "`") return "${";
  if (quote !== '"' && quote !== "'") return null;
  const prefix = extended ? INTERPOLATED_EXTENDED : INTERPOLATED;
  return prefix.test(text.slice(Math.max(0, start - 4), start - 1)) ? "{" : null;
}

/**
 * En una plantilla o una cadena interpolada, lo de entre llaves es código: se tapan solo los trozos
 * fijos, como una sola clave. Sin la llave que lo cierra, lo que sigue se deja.
 */
function withoutInterpolations(text: string, finding: Finding, extended: boolean): Finding[] {
  const { start, end } = finding;
  const hole = holeOf(text, start, extended);
  if (hole === null || !text.slice(start, end).includes(hole)) return [finding];
  const group = finding.group ?? newGroup();
  const parts: Finding[] = [];
  let from = start;
  let depth = 0;
  for (let at = start; at < end; at += 1) {
    const char = text.charAt(at);
    // `{{` es una llave escrita.
    if (depth === 0 && hole === "{" && char === "{" && text.charAt(at + 1) === "{") at += 1;
    else if (depth === 0 && text.startsWith(hole, at)) {
      if (at > from) parts.push({ start: from, end: at, group });
      depth = 1;
      at += hole.length - 1;
    } else if (depth > 0 && char === "{") depth += 1;
    else if (depth > 0 && char === "}") {
      depth -= 1;
      if (depth === 0) from = at + 1;
    }
  }
  if (depth === 0 && end > from) parts.push({ start: from, end, group });
  return parts;
}

/** Dos hallazgos que se pisan son la misma clave: sus grupos, también. */
function sameKey(a: Group | null, b: Group | null): Group | null {
  if (!a || !b) return a ?? b;
  const [first, second] = [rootOf(a), rootOf(b)];
  if (first !== second) second.into = first;
  return first;
}

/** Lo que hay que tapar, en orden y sin pisarse. */
function findings(text: string, isCode: boolean, extended: boolean): Finding[] {
  let found: Finding[] = [];
  knownFormats(text, found, extended);
  splitKeys(text, found, extended);
  privateKeys(text, found, isCode);
  const source = sourceOf(text, extended);
  assignments(source, found);
  // Lo que `main` ya tapaba, se siga entendiendo o no: el lector de arriba solo añade.
  floor(text, found, extended);
  // Con su propio presupuesto de relectura: lo que gasten las asignaciones no le quita nada.
  positionalPasswords(sourceOf(text, extended), found);
  commandKeys(text, found, isCode);
  randomKeys(text, found, isCode);
  if (extended) {
    found = found
      .map((finding) => beforeClosingTag(text, finding))
      .filter(({ start, end }) => end > start);
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);

  // Los que se pisan son uno: `API_KEY=ghp_…` es una sola clave.
  const merged: Finding[] = [];
  for (const finding of found) {
    const last = merged.at(-1);
    if (last && finding.start < last.end) {
      last.end = Math.max(last.end, finding.end);
      last.group = sameKey(last.group, finding.group);
    } else merged.push({ ...finding });
  }
  return merged.flatMap((finding) => withoutInterpolations(text, finding, extended));
}

function pass(text: string, extended: boolean): { text: string; count: number } {
  const merged = findings(text, false, extended);
  const parts: string[] = [];
  const groups = new Set<Group>();
  let count = 0;
  let from = 0;
  for (const { start, end, group } of merged) {
    if (text.slice(start, end) === MASK) continue;
    parts.push(text.slice(from, start), MASK);
    from = end;
    if (group === null) count += 1;
    else groups.add(rootOf(group));
  }
  if (from === 0) return { text, count: 0 };
  parts.push(text.slice(from));
  return { text: parts.join(""), count: count + groups.size };
}

export function redactSecrets(
  text: string,
  { extended = true }: SecretOptions = {},
): { text: string; count: number } {
  let result = pass(text, extended);
  for (let done = 1; done < MAX_PASSES && result.count > 0; done += 1) {
    const again = pass(result.text, extended);
    if (again.count === 0) break;
    result = { text: again.text, count: result.count + again.count };
  }
  return result;
}

/** Las tiras de las marcas, aunque lleven barras invertidas en medio. */
const runsOf = (marks: string) => new RegExp(`[${marks}](?:\\\\*[${marks}])*`, "g");
const DEFAULT_RUNS = runsOf(DEFAULT_MARKS);

/**
 * El mismo código con cada carácter de una clave cambiado por una letra: mide lo mismo y las líneas
 * no se mueven, así que las posiciones valen. Lo que se recorte de él ya va tapado, se corte por
 * donde se corte. Las barras invertidas se quedan: quitarlas podría dejar una cadena sin cerrar. De
 * una clave partida, solo el primer trozo lleva la letra que se cuenta.
 */
export function hideSecrets(source: string, { extended = true }: SecretOptions = {}): string {
  const [hidden = "", part = ""] = marksFor(source);
  let text = source;
  for (let done = 0; done < MAX_PASSES; done += 1) {
    const parts: string[] = [];
    const groups = new Set<Group>();
    let from = 0;
    for (const { start, end, group } of findings(text, true, extended)) {
      const secret = text.slice(start, end);
      if (isDone(secret)) continue;
      const root = group && rootOf(group);
      const mark = root && groups.has(root) ? part : hidden;
      if (root) groups.add(root);
      parts.push(text.slice(from, start), secret.replace(/[^\r\n\\]/g, mark));
      from = end;
    }
    if (from === 0) break;
    parts.push(text.slice(from));
    text = parts.join("");
  }
  return text;
}

/**
 * Cambia por `***` las marcas de `hideSecrets` en un texto sacado del código, y las cuenta. `marks`
 * es la pareja que se usó con ese código: `marksFor` del original.
 */
export function maskHidden(text: string, marks = DEFAULT_MARKS): { text: string; count: number } {
  let count = 0;
  let runs = 0;
  const pattern = marks === DEFAULT_MARKS ? DEFAULT_RUNS : runsOf(marks);
  const masked = text.replace(pattern, (run) => {
    runs += 1;
    if (run.includes(marks.charAt(0))) count += 1;
    return MASK;
  });
  // Un recorte puede haber dejado solo los demás trozos de una clave.
  return { text: masked, count: count === 0 && runs > 0 ? 1 : count };
}
