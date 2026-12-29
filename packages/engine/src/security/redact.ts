// Cambia las claves de un texto por `***` (R19 a R23 de la 1.5). Lo demás queda byte a byte.
import { aliased } from "./aliases";
import { argumentKeys } from "./arguments";
import { assignments } from "./assignments";
import { commandKeys } from "./commands";
import { commentKeys } from "./comments";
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
import { labelKeys } from "./labels";
import { optionKeys } from "./options";
import { orderKeys } from "./orders";
import { privateKeys } from "./pem";
import { isAllowed } from "./permissions";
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
  /** El texto de un comentario, que puede llevar marcas de Markdown delante de cada línea. */
  isComment?: boolean;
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
    merged(inTags(all))
      .flatMap((finding) => withoutInterpolations(text, finding, extended))
      // Las únicas excepciones de la 3.10 (R6 y R8), sobre el trozo que se iba a tapar.
      .filter((finding) => !isAllowed(text, finding, isLoose));

  // Lo nuevo se junta aparte: unido antes a lo otro, podría mover el principio de un hallazgo y,
  // con él, lo que se toma por un hueco de plantilla, y volvería a verse algo tapado.
  const basic = settled(found.filter(({ added }) => !added));
  if (!withNew) return { basic, extra: [] };
  for (const finding of addedKeys(text, reading, depth)) found.push(finding);
  if (reading.isComment) {
    const plain = { ...reading, isComment: false };
    const read = (view: string) => {
      const { basic, extra } = findings(view, plain, true, depth);
      return [...basic, ...extra];
    };
    for (const finding of commentKeys(text, read)) found.push(finding);
  }
  return { basic, extra: settled(found.filter(({ added }) => added)) };
}

/** Lo que encabeza un bloque de YAML, como `passwords:`. */
const HEADER_LINE = /:[ \t]{0,200}(?:[|>][1-9+-]{0,2}[ \t]{0,200})?\r?$/;
const indentOf = (line: string): number => line.length - line.trimStart().length;

/** Cuatro seguidos con letras y cifras: lo que puede ser una clave que ha quedado a la vista. */
const CANDIDATE = /(?<![A-Za-z0-9])(?=[A-Za-z]{0,40}\d)(?=\d{0,40}[A-Za-z])[A-Za-z0-9]{4}/;
const masksIn = (line: string): number => line.split(MASK).length - 1;
/** Cuánto más se relee por las líneas de debajo, sin quitar sitio a las cambiadas. */
const MAX_BESIDE = 30_000;

/** Una línea cambiada, con la que la encabeza, y dónde está ella y las que son iguales. */
interface Changed {
  header: number;
  first: number;
  same: number[];
  /** La de debajo, si no cambió: lo tapado encima puede dejar a la vista algo suyo. */
  next: string | null;
}

/**
 * Las líneas cambiadas de `old` a `lines`. Con la misma cabecera, el mismo texto y la misma clave
 * posible debajo, una sola vez.
 */
function changedLines(old: readonly string[], lines: readonly string[]): Changed[] {
  const seen = new Map<string, Changed>();
  let header = -1;
  for (const [at, line] of lines.entries()) {
    if (line !== old[at]) {
      const isUnder = header >= 0 && indentOf(lines[header] as string) <= indentOf(line);
      const above = isUnder ? header : -1;
      const below = lines[at + 1];
      const next = below !== undefined && below === old[at + 1] && below.trim() ? below : null;
      const beside = next !== null && CANDIDATE.test(next) ? next : "";
      const key = `${above < 0 ? "" : lines[above]}\n${line}\n${beside}`;
      const known = seen.get(key);
      if (known) known.same.push(at);
      else seen.set(key, { header: above, first: at, same: [], next });
    }
    if (HEADER_LINE.test(line)) header = at;
  }
  return [...seen.values()];
}

/**
 * Las que caben, en orden. Si no caben todas, antes las que aún pueden enseñar una clave: las que
 * tienen letras y cifras, en ellas o debajo, y luego las que tienen debajo una línea sin cambiar,
 * que puede guardar una de solo letras. Las que no caben con la de debajo, van sin ella.
 */
function fitting(changed: readonly Changed[], lines: readonly string[]): Changed[] {
  const taken: Changed[] = [];
  const headers = new Set<number>();
  let room = MAX_REREAD;
  let beside = MAX_BESIDE;
  const ranks = changed.map(({ first, next }) => {
    if (CANDIDATE.test(lines[first] as string)) return 0;
    if (next === null) return 2;
    return CANDIDATE.test(next) ? 0 : 1;
  });
  for (const rank of [0, 1, 2]) {
    for (const [index, each] of changed.entries()) {
      if (ranks[index] !== rank) continue;
      const line = lines[each.first] as string;
      const isNew = each.header >= 0 && !headers.has(each.header);
      const size = line.length + 1 + (isNew ? (lines[each.header] as string).length + 1 : 0);
      if (size > room) continue;
      room -= size;
      headers.add(each.header);
      const below = each.next === null ? 0 : each.next.length + 1;
      if (below > 0 && below <= beside) {
        beside -= below;
        taken.push(each);
      } else taken.push({ ...each, next: null });
    }
  }
  return taken.sort((a, b) => a.first - b.first);
}

/**
 * Lo que quedaba a la vista junto a lo tapado, en un texto demasiado grande para releerlo entero:
 * las líneas cambiadas de `before` a `after`, cada una con la que la encabeza y la de debajo, se
 * leen con `read`. `uncounted` corrige la cuenta de esa lectura: lo tapado en las líneas repetidas,
 * menos lo hallado donde no se aplica, como en las cabeceras.
 */
function reread(before: string, after: string, read: (digest: string) => string) {
  const unchanged = { text: after, uncounted: 0 };
  const old = before.split("\n");
  const lines = after.split("\n");
  if (old.length !== lines.length) return unchanged;
  const taken = fitting(changedLines(old, lines), lines);
  if (taken.length === 0) return unchanged;
  const picked = new Set<number>();
  for (const { header, first, next } of taken) {
    if (header >= 0) picked.add(header);
    picked.add(first);
    if (next !== null) picked.add(first + 1);
  }
  const digest = [...picked].sort((a, b) => a - b);
  const found = read(digest.map((at) => lines[at]).join("\n")).split("\n");
  if (found.length !== digest.length) return unchanged;
  const result = new Map(digest.map((at, index) => [at, found[index] as string]));
  const applied = new Map<number, string>();
  for (const { first, same, next } of taken) {
    for (const at of [first, ...same]) {
      applied.set(at, result.get(first) as string);
      if (next !== null && lines[at + 1] === next) {
        applied.set(at + 1, result.get(first + 1) as string);
      }
    }
  }
  const gain = (at: number, now: string) =>
    Math.max(0, masksIn(now) - masksIn(lines[at] as string));
  let uncounted = 0;
  for (const [at, now] of applied) uncounted += gain(at, now);
  for (const [at, now] of result) uncounted -= gain(at, now);
  for (const [at, now] of applied) lines[at] = now;
  return { text: lines.join("\n"), uncounted };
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
 * Las formas de la 3.10. Leen lo que las de antes ya han tapado, así que solo pueden añadir: nada de
 * lo tapado vuelve a verse. Las reglas de siempre se repiten sobre la copia con los nombres nuevos.
 */
function laterKeys(text: string, reading: Reading): Finding[] {
  const view = aliased(text);
  const seen = view?.text ?? text;
  const found: Finding[] = [];
  if (view) {
    const near = view.focus();
    const { basic, extra } = findings(near.text, reading, true);
    for (const list of [basic, extra]) {
      for (const finding of list) {
        const placed = near.place(finding.start, finding.end);
        if (placed) found.push({ ...finding, start: placed[0], end: placed[1] });
      }
    }
  }
  orderKeys(seen, found, reading.isCode);
  if (reading.isLoose) labelKeys(seen, found, reading.isComment);
  const allowed = found.filter((finding) => !isAllowed(seen, finding, reading.isLoose));
  if (!view) return merged(allowed);
  return merged(
    allowed.map((finding) => {
      const [start, end] = view.place(finding.start, finding.end);
      return { ...finding, start, end };
    }),
  ).flatMap((finding) => withoutInterpolations(text, finding, reading.extended));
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
    const again = reread(text, current, (digest) => {
      const found = redact(digest, reading, true);
      count += found.count;
      return found.text;
    });
    current = again.text;
    count = Math.max(0, count + again.uncounted);
  }
  const later = mask(current, laterKeys(current, reading), new Set(), true);
  count += later.count;
  // Tapado algo más, puede quedar a la vista lo que iba pegado: tapar dos veces es como una.
  if (later.cuts.length === 0 || text.length > MAX_REREAD) return { text: later.text, count };
  // Lo que alarga algo ya tapado no se cuenta otra vez.
  const again = redact(later.text, reading, true);
  return { text: again.text, count: count + again.count };
}

export function redactSecrets(
  text: string,
  { extended = true }: SecretOptions = {},
): { text: string; count: number } {
  return redact(text, { isCode: false, extended, isLoose: true });
}

/**
 * Como `redactSecrets`, para un texto que se sabe que es código, como una firma o un valor por
 * defecto: sus líneas no se leen como las de un archivo de configuración, así que en él
 * `password: supersecret` es un tipo o un nombre y se queda. Las demás reglas que tapan un valor sin
 * comillas sí valen: las de asignación de la 3.6, las líneas `NOMBRE=valor`, las listas de YAML, los
 * elementos de XML, las órdenes, sus opciones y direcciones, las cadenas de conexión, los textos con
 * pinta de clave y los formatos conocidos.
 */
export function redactCode(
  text: string,
  { extended = true }: SecretOptions = {},
): { text: string; count: number } {
  return redact(text, { isCode: false, extended, isLoose: false });
}

/** Como `redactSecrets`, para el texto de un comentario (fallo 180 de la 3.9). */
export function redactComment(
  text: string,
  { extended = true }: SecretOptions = {},
): { text: string; count: number } {
  return redact(text, { isCode: false, extended, isLoose: true, isComment: true });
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
  return hideAll(source, { isCode: true, extended, isLoose: false }, marksFor(source));
}

/** `hideSecrets`: las pasadas de siempre y, sobre lo que dejan, las de la 3.10. */
function hideAll(source: string, reading: Reading, marks: string): string {
  const text = hideWith(source, reading, marks);
  const later = hide(text, laterKeys(text, reading), new Set(), marks);
  if (later === text || source.length > MAX_REREAD) return later;
  return hideAll(later, reading, marks);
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
  return reread(source, text, (digest) => hideWith(digest, reading, marks)).text;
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
