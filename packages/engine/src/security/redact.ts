// Cambia las claves de un texto por `***` (R19 a R23 de la 1.5). Lo demás queda byte a byte.
import { argumentKeys } from "./arguments";
import { assignments } from "./assignments";
import { commandKeys } from "./commands";
import { comparedKeys } from "./comparisons";
import { configKeys } from "./config";
import { declarationKeys } from "./declarations";
import { fallbackKeys } from "./fallbacks";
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
import { holeKeys } from "./holes";
import { optionKeys } from "./options";
import { privateKeys } from "./pem";
import { positionalPasswords } from "./positional";
import { randomKeys } from "./random";
import { splitKeys } from "./split";
import { sourceOf } from "./values";

/** Al tapar una clave puede quedar a la vista otra que iba pegada. */
const MAX_PASSES = 4;
/** Cuántas veces se vuelve a empezar tras tapar las formas nuevas. */
const MAX_ROUNDS = 3;
/**
 * Por encima de este tamaño no se vuelve a empezar con todo: releerlo, cuando ya está tapado, es lo
 * que más cuesta de un texto enorme. Se releen solo las líneas que han cambiado.
 */
const MAX_REREAD = 100_000;

/**
 * Qué formas se miran. `extended`, las aprendidas con C# (3.3): el motor no las usa en TypeScript,
 * JavaScript ni Python, ni fuera de los `.cs`.
 */
export interface SecretOptions {
  extended?: boolean;
}

/** Una etiqueta que cierra, entera. */
const CLOSING_TAG = /<\/([A-Za-z][\w.-]{0,40})>/;
const OPENING_TAG = /<([A-Za-z][\w.-]{0,40})/g;
const DOC_LINE = /^[ \t]{0,200}\/\/\/.*/gm;
/** Hasta dónde se busca la que la abre. */
const TAG_BEHIND = 2_000;

/** El último de `positions`, que van en orden, que queda antes de `at`; `-1` si ninguno. */
function lastBefore(positions: readonly number[], at: number): number {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((positions[middle] as number) < at) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** Dónde se abre cada etiqueta y qué líneas son de documentación, de una sola vuelta al texto. */
function markupOf(text: string) {
  const opened = new Map<string, number[]>();
  for (const { 1: name = "", index } of text.matchAll(OPENING_TAG)) {
    const positions = opened.get(name);
    if (positions) positions.push(index);
    else opened.set(name, [index]);
  }
  const starts: number[] = [];
  const ends: number[] = [];
  for (const { 0: line, index } of text.matchAll(DOC_LINE)) {
    starts.push(index);
    ends.push(index + line.length);
  }
  return { opened, starts, ends };
}

/**
 * La etiqueta que cierra un comentario XML no es parte de una clave. Sin comentario ni la que la abre
 * delante, `</` es de la clave (fallo 59 de la 3.9).
 */
function beforeClosingTags(text: string): (finding: Finding) => Finding {
  let markup: ReturnType<typeof markupOf> | null = null;
  return (finding) => {
    const tag = CLOSING_TAG.exec(text.slice(finding.start, finding.end));
    if (!tag) return finding;
    markup ??= markupOf(text);
    const { opened, starts, ends } = markup;
    const positions = opened.get(tag[1] as string) ?? [];
    const open = positions[lastBefore(positions, finding.start)] ?? -1;
    const line = lastBefore(starts, finding.start + 1);
    const isMarkup =
      (open >= 0 && finding.start - open <= TAG_BEHIND) || finding.start <= (ends[line] ?? -1);
    return isMarkup ? { ...finding, end: finding.start + tag.index } : finding;
  };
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

/** Un nombre de clave acabado en número, para no leer todo el texto si no hay ninguno. */
const HAS_NUMBERED = /(?:pass(?:word|wd|phrase)|pwd|secret|token|key)s?[_-]?\d/i;

/**
 * Las formas de la 3.8 y las de la 3.9. Cada una lee por su cuenta: no gastan lo que las de antes
 * pueden releer. `depth`: cuántos huecos hay ya por fuera de este texto.
 */
function addedKeys(text: string, reading: Reading, depth: number): Finding[] {
  const { isCode, extended, isLoose } = reading;
  const found: Finding[] = [];
  if (HAS_NUMBERED.test(text)) {
    assignments(sourceOf(text, extended), found, { numbered: true, isLoose, isCode: !isLoose });
  }
  comparedKeys(text, found);
  argumentKeys(text, found);
  optionKeys(text, found, isCode);
  configKeys(text, found, { isCode, isLoose });
  fallbackKeys(text, found, extended);
  declarationKeys(text, found, extended);
  holeKeys(text, found, extended, depth, (read, deeper) => {
    const { basic, extra } = findings(read, reading, true, deeper);
    return [...basic, ...extra];
  });
  return found.map((finding) => ({ ...finding, added: true }));
}

/** En orden y sin pisarse. Los que se pisan son uno: `API_KEY=ghp_…` es una sola clave. */
function merged(found: Finding[]): Finding[] {
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const result: Finding[] = [];
  for (const finding of found) {
    const last = result.at(-1);
    if (last && finding.start < last.end) {
      last.end = Math.max(last.end, finding.end);
      last.group = sameKey(last.group, finding.group);
    } else result.push({ ...finding });
  }
  return result;
}

interface Reading {
  /** Un archivo entero de código, como lo lee `hideSecrets`. */
  isCode: boolean;
  extended: boolean;
  /** Un texto suelto que puede no ser código: sus líneas pueden ser de configuración. */
  isLoose: boolean;
}

/** Lo que hay que tapar de una lectura, cada lista en orden y sin pisarse. */
interface Findings {
  /** Lo que ya tapaba la 3.6. */
  basic: Finding[];
  /** Lo que solo tapan las formas de la 3.8; vacío si no se han pedido. */
  extra: Finding[];
}

/** `withNew`: leer también las formas nuevas, que se hace una vez, sobre el texto sin tapar. */
function findings(text: string, reading: Reading, withNew: boolean, depth = 0): Findings {
  const { isCode, extended, isLoose } = reading;
  const found: Finding[] = [];
  knownFormats(text, found, extended);
  splitKeys(text, found, extended);
  privateKeys(text, found, isCode);
  const source = sourceOf(text, extended);
  assignments(source, found, { isLoose, isCode: !isLoose });
  // Lo que `main` ya tapaba, se siga entendiendo o no: el lector de arriba solo añade.
  floor(text, found, extended, !isLoose);
  // Con su propio presupuesto de relectura: lo que gasten las asignaciones no le quita nada.
  positionalPasswords(sourceOf(text, extended), found);
  commandKeys(text, found, isCode);
  randomKeys(text, found, isCode);

  const beforeTag = beforeClosingTags(text);
  const inTags = (all: Finding[]) =>
    extended ? all.map(beforeTag).filter(({ start, end }) => end > start) : all;
  const settled = (all: Finding[]) =>
    merged(inTags(all)).flatMap((finding) => withoutInterpolations(text, finding, extended));

  // Lo nuevo se junta aparte: unido antes a lo otro, podría mover el principio de un hallazgo y,
  // con él, lo que se toma por un hueco de plantilla, y volvería a verse algo tapado.
  const basic = settled(found.filter(({ added }) => !added));
  if (!withNew) return { basic, extra: [] };
  for (const finding of addedKeys(text, reading, depth)) found.push(finding);
  return { basic, extra: settled(found.filter(({ added }) => added)) };
}

/** Lo que encabeza un bloque de YAML, como `passwords:`. */
const HEADER_LINE = /:[ \t]{0,200}(?:[|>][1-9+-]{0,2}[ \t]{0,200})?\r?$/;
const indentOf = (line: string): number => line.length - line.trimStart().length;

/**
 * Lo que quedaba a la vista junto a lo tapado, en un texto demasiado grande para releerlo entero:
 * las líneas cambiadas de `before` a `after`, cada una con la que la encabeza, se leen con `read`.
 */
function reread(before: string, after: string, read: (digest: string) => string): string {
  const old = before.split("\n");
  const lines = after.split("\n");
  if (old.length !== lines.length) return after;
  const taken: number[] = [];
  const changed = new Set<number>();
  let header = -1;
  let size = 0;
  const take = (at: number) => {
    taken.push(at);
    size += (lines[at] as string).length + 1;
  };
  for (const [at, line] of lines.entries()) {
    if (line !== old[at]) {
      const isUnder = header >= 0 && indentOf(lines[header] as string) <= indentOf(line);
      if (isUnder && (taken.at(-1) ?? -1) < header) take(header);
      take(at);
      changed.add(at);
      if (size > MAX_REREAD) return after;
    }
    if (HEADER_LINE.test(line)) header = at;
  }
  if (changed.size === 0) return after;
  const found = read(taken.map((at) => lines[at]).join("\n")).split("\n");
  if (found.length !== taken.length) return after;
  for (const [index, at] of taken.entries()) {
    if (changed.has(at)) lines[at] = found[index] as string;
  }
  return lines.join("\n");
}

interface Cut {
  start: number;
  end: number;
}

/** Cambia por `***` lo hallado. `counted` recuerda las claves partidas que ya se han contado. */
function mask(text: string, found: Finding[], counted: Set<Group>, isAgain: boolean) {
  const parts: string[] = [];
  const cuts: Cut[] = [];
  let count = 0;
  let from = 0;
  for (const { start, end, group } of found) {
    const secret = text.slice(start, end);
    if (secret === MASK) continue;
    parts.push(text.slice(from, start), MASK);
    cuts.push({ start, end });
    from = end;
    // Lo que alarga algo ya tapado es la misma clave.
    if (isAgain && secret.includes(MASK)) continue;
    const root = group && rootOf(group);
    if (root && counted.has(root)) continue;
    if (root) counted.add(root);
    count += 1;
  }
  if (cuts.length === 0) return { text, count: 0, cuts };
  parts.push(text.slice(from));
  return { text: parts.join(""), count, cuts };
}

/** Dónde queda cada hallazgo después de cortar. Los dos van en orden: se recorren a la vez. */
function moved(found: Finding[], cuts: Cut[]): Finding[] {
  let at = 0;
  let shift = 0;
  const place = (position: number, isEnd: boolean) => {
    for (let cut = cuts[at]; cut && cut.end <= position; cut = cuts[at]) {
      shift += cut.end - cut.start - MASK.length;
      at += 1;
    }
    const cut = cuts[at];
    // Dentro de un corte, el hallazgo se estira hasta las puntas de la marca.
    if (cut && cut.start < position) return cut.start - shift + (isEnd ? MASK.length : 0);
    return position - shift;
  };
  return found.map((finding) => ({
    ...finding,
    start: place(finding.start, false),
    end: place(finding.end, true),
  }));
}

/**
 * Primero, las pasadas de la 3.6, que leen el mismo texto que leían: nada que tapara puede volver a
 * verse. Al final se tapa lo nuevo, que se leyó del texto de partida.
 */
function redact(text: string, reading: Reading, isReread = false): { text: string; count: number } {
  let current = text;
  let count = 0;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const before = current;
    const first = findings(current, reading, true);
    const counted = new Set<Group>();
    let { basic, extra } = first;
    for (let done = 0; done < MAX_PASSES; done += 1) {
      const next = mask(current, basic, counted, isReread || round + done > 0);
      if (next.cuts.length === 0) break;
      // Dos hallazgos que tocan el mismo corte pueden quedar pisados.
      extra = merged(moved(extra, next.cuts));
      current = next.text;
      count += next.count;
      basic = findings(current, reading, false).basic;
    }
    const last = mask(current, extra, counted, isReread || count > 0);
    current = last.text;
    count += last.count;
    // Tapado algo, puede quedar a la vista lo que iba pegado: se empieza de nuevo.
    if (current === before || text.length > MAX_REREAD) break;
  }
  if (text.length > MAX_REREAD) {
    current = reread(text, current, (digest) => {
      const found = redact(digest, reading, true);
      count += found.count;
      return found.text;
    });
  }
  return { text: current, count };
}

export function redactSecrets(
  text: string,
  { extended = true }: SecretOptions = {},
): { text: string; count: number } {
  return redact(text, { isCode: false, extended, isLoose: true });
}

/**
 * Como `redactSecrets`, para un texto que se sabe que es código, como una firma o un valor por
 * defecto: no se lee como configuración, así que `password: supersecret` no se tapa. Un valor sin
 * comillas todavía puede taparse por las reglas de la 3.6, las opciones de una orden y los formatos
 * conocidos.
 */
export function redactCode(
  text: string,
  { extended = true }: SecretOptions = {},
): { text: string; count: number } {
  return redact(text, { isCode: false, extended, isLoose: false });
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
  return hideWith(source, { isCode: true, extended, isLoose: false }, marksFor(source));
}

function hideWith(source: string, reading: Reading, marks: string): string {
  let text = source;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const before = text;
    const first = findings(text, reading, true);
    const counted = new Set<Group>();
    let { basic } = first;
    for (let done = 0; done < MAX_PASSES; done += 1) {
      const next = hide(text, basic, counted, marks);
      if (next === text) break;
      text = next;
      basic = findings(text, reading, false).basic;
    }
    text = hide(text, first.extra, counted, marks);
    if (text === before || source.length > MAX_REREAD) break;
  }
  if (source.length <= MAX_REREAD) return text;
  return reread(source, text, (digest) => hideWith(digest, reading, marks));
}

/** Pone las marcas sobre lo hallado, que mide lo mismo: las posiciones no cambian. */
function hide(text: string, found: Finding[], counted: Set<Group>, marks: string): string {
  const [hidden = "", part = ""] = marks;
  const parts: string[] = [];
  let from = 0;
  for (const { start, end, group } of found) {
    const secret = text.slice(start, end);
    if (isDone(secret)) continue;
    const root = group && rootOf(group);
    // Lo que alarga algo ya marcado es la misma clave.
    const isMore = secret.includes(hidden) || secret.includes(part);
    const mark = isMore || (root && counted.has(root)) ? part : hidden;
    if (root) counted.add(root);
    parts.push(text.slice(from, start), secret.replace(/[^\r\n\\]/g, mark));
    from = end;
  }
  if (from === 0) return text;
  parts.push(text.slice(from));
  return parts.join("");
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
