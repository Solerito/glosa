// Un texto con pinta de clave aunque su nombre no diga nada (R12 y R13 de la 3.6): 32 caracteres o
// más, sin espacios, con letras y cifras mezcladas al azar.
//
// La medida de «al azar»: que las cifras salgan en dos tiras o más y que, de cada par de letras o
// cifras seguidas, al menos el 28 % cambie de clase (minúscula, mayúscula o cifra; el paso de
// mayúscula a minúscula no cuenta, que es como empieza una palabra). Un texto al azar de letras y
// cifras cambia en torno al 45 %, y un nombre hecho de palabras, menos del 25 %. Un hexadecimal de
// 32 o más, salvo el de 40 de Git, se tapa siempre.
import { isName, isRoute } from "./context";
import { type Finding, isPlaceholder } from "./finding";
import { isAlphabet } from "./judge";
import { closingOf } from "./literals";
import { zonesOf } from "./zones";

const RUN = /[A-Za-z0-9+/_~-]{32,}={0,2}/g;
/** Detrás de una barra, como en `\n` o `\u0041`, lo primero es parte del escape. */
const ESCAPE = /^(?:u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[abfnrtv0])/;
const MIN_LENGTH = 32;
const MIN_CHANGES = 0.28;
const UUIDS = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi;
const GIT_HASH = /^[0-9a-f]{40}$/i;
const HEX = /^[0-9a-f]+$/i;
/** La suma de comprobación de un paquete, con su prefijo o su campo delante. */
const CHECKSUM_PREFIX =
  /(?:(?:sha\d{1,3}|md5|h1)(?:[-.:=]|["']?[ \t]{0,2}[:=])[ \t]{0,2}["']?|(?:checksum|integrity|content-?hash)["']?[ \t]{0,4}[:=][ \t]{0,4}["']?(?:\d{1,3}[a-z]\d{1,3}\/)?)$/i;
const CHECKSUM = /^sha\d{1,3}-/i;
/** Lo que, detrás de un texto, dice que es el nombre de un archivo. */
const EXTENSION =
  /^\.(?:[cm]?[jt]sx?|css|scss|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|eot|map|json|ya?ml|toml|md|txt|html?|pyc?|cs|dll|exe|zip|gz|pdf|mp4|webm|sql|prisma|lock|xml|csv|wasm)(?![A-Za-z0-9])/i;
const PATH_START = /^(?:\.{0,2}\/|~\/|[A-Za-z]:\\|data:)/;
const URL_START = /^[a-z][a-z0-9+.-]{1,20}:\/\//i;
/** El dibujo de un trazo de SVG. */
const SVG = /^[Mm] ?-?\d[MmLlHhVvCcSsQqTtAaZzEe\d\s.,+-]*$/;
/** Lo que puede haber a cada lado de un texto suelto, sin comillas. */
const BEFORE_LOOSE = /^[\s`"'=:([,>*]?$/;
const AFTER_LOOSE = /^[\s`"'.,;:)\]<*]?$/;
/** Cuánto se mira alrededor. */
const WORD_BEHIND = 300;
const WORD_AHEAD = 100;
const MAX_LITERAL = 4_000;

const classOf = (char: string): number => {
  if (char >= "a" && char <= "z") return 0;
  if (char >= "A" && char <= "Z") return 1;
  return char >= "0" && char <= "9" ? 2 : -1;
};

/** `abc123abc123…` */
function isRepeated(value: string): boolean {
  for (let period = 1; period <= 16; period += 1) {
    let at = period;
    while (at < value.length && value[at] === value[at - period]) at += 1;
    if (at === value.length) return true;
  }
  return false;
}

function isMixed(value: string): boolean {
  let pairs = 0;
  let changes = 0;
  for (let at = 1; at < value.length; at += 1) {
    const previous = classOf(value.charAt(at - 1));
    const current = classOf(value.charAt(at));
    if (previous < 0 || current < 0) continue;
    pairs += 1;
    if (previous !== current && !(previous === 1 && current === 0)) changes += 1;
  }
  return pairs > 0 && changes / pairs >= MIN_CHANGES;
}

/** Lo que queda sin los UUID ni los hashes de Git tiene que seguir siendo largo y mezclado. */
function looksRandom(run: string): boolean {
  if (CHECKSUM.test(run) || isPlaceholder(run)) return false;
  const value = run
    .replace(UUIDS, "")
    .split(/(?<=[-_/+=~])/)
    .filter((part) => !GIT_HASH.test(part.replace(/[-_/+=~]$/, "")))
    .join("");
  if (value.length < MIN_LENGTH || !/[A-Za-z]/.test(value) || !/\d/.test(value)) return false;
  if (isRepeated(value) || isAlphabet(value)) return false;
  if (HEX.test(value)) return true;
  return (value.match(/\d+/g)?.length ?? 0) >= 2 && isMixed(value);
}

/** La palabra entera en la que está, hasta un blanco o una comilla. */
function wordAround(text: string, start: number, end: number): string {
  let from = start;
  while (from > start - WORD_BEHIND && from > 0 && !/[\s"'`]/.test(text.charAt(from - 1))) {
    from -= 1;
  }
  let to = end;
  while (to < end + WORD_AHEAD && to < text.length && !/[\s"'`]/.test(text.charAt(to))) to += 1;
  return text.slice(from, to);
}

/** Forma parte de una URL, de una ruta o del nombre de un archivo. */
function isAddress(text: string, start: number, end: number): boolean {
  if (CHECKSUM_PREFIX.test(text.slice(Math.max(0, start - 24), start))) return true;
  if (EXTENSION.test(text.slice(end, end + 10))) return true;
  const word = wordAround(text, start, end).replace(/^[([{<]{1,4}/, "");
  if (word.includes("://") || PATH_START.test(word) || SVG.test(word)) return true;
  return word.includes("/") && /\.[A-Za-z0-9]{1,8}[)\].,;:]{0,4}$/.test(word);
}

/** La cadena entera dice que no lleva una clave, o que es un nombre. */
function isOtherLiteral(text: string, open: number, close: number): boolean {
  if (isName(text, open, close) || isRoute(text, open)) return true;
  const content = text.slice(open + 1, close < 0 ? open + 80 : close);
  return PATH_START.test(content) || URL_START.test(content) || SVG.test(content);
}

/** En el código, solo entre comillas; en un texto suelto, también entre blancos o acentos graves. */
export function randomKeys(text: string, found: Finding[], isCode: boolean): void {
  const zone = zonesOf(text);
  /** Lo que ya se sabe de cada cadena, por dónde se abre. */
  const literals = new Map<number, boolean>();
  for (const match of text.matchAll(RUN)) {
    const escaped = text.charAt(match.index - 1) === "\\" ? ESCAPE.exec(match[0]) : null;
    const run = match[0].slice(escaped?.[0].length ?? 0);
    const start = match.index + (escaped?.[0].length ?? 0);
    const end = start + run.length;
    if (!looksRandom(run.replace(/=+$/, "")) || isAddress(text, start, end)) continue;
    // Un texto entre dos comillas iguales es su propia cadena, aunque otra comilla suelta antes en la
    // línea, como la de una expresión regular, haga creer otra cosa: las zonas no suprimen (R13).
    const around = text.charAt(start - 1);
    const isQuoted = /["'`]/.test(around) && text.charAt(end) === around;
    const { quote, openedAt } = isQuoted ? { quote: around, openedAt: start - 1 } : zone(start);
    if (quote !== null) {
      let isOther = literals.get(openedAt);
      if (isOther === undefined) {
        const stop = Math.min(text.length, openedAt + MAX_LITERAL);
        isOther = isOtherLiteral(text, openedAt, closingOf(text, openedAt + 1, quote, false, stop));
        literals.set(openedAt, isOther);
      }
      if (isOther) continue;
    } else if (
      isCode ||
      !BEFORE_LOOSE.test(text.charAt(start - 1)) ||
      !AFTER_LOOSE.test(text.charAt(end))
    ) {
      continue;
    }
    found.push({ start, end, group: null });
  }
}
