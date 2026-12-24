// Los nombres de las páginas (R20 de la 1.6) y los de sus títulos (R19).
import type { FilePath } from "../../model/project";

const MODULES = "modulos";
const EXTENSION = ".md";
const MAX_PATH = 180;
/** Un nombre no puede pasar de 255 bytes en Linux: queda sitio para `~n.md`. */
const MAX_NAME_BYTES = 200;
/** Lo que ocupa el nombre de un archivo suelto, con sitio para `~n.md`. */
const MAX_FLAT = MAX_PATH - MODULES.length - 1 - EXTENSION.length - 8;

const FORBIDDEN = /[<>:"/\\|?*]|\p{Cc}|\p{Cf}|\p{Cs}/gu;
/** Los de Windows, con extensión o sin ella. */
const RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(?:\.|$)/i;

/** Lo que ocupa en UTF-8. */
function byteLength(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Sin puntos ni espacios al final. Sin expresión regular: con muchos puntos sería cuadrática. */
function trimEnd(name: string): string {
  let end = name.length;
  while (end > 0 && (name.charAt(end - 1) === "." || name.charAt(end - 1) === " ")) end -= 1;
  return name.slice(0, end) + "_".repeat(name.length - end);
}

/** Los primeros caracteres que caben, sin partir ninguno. */
export function cut(name: string, length: number): string {
  let result = "";
  let bytes = 0;
  for (const char of name) {
    bytes += byteLength(char);
    if (result.length + char.length > length || bytes > MAX_NAME_BYTES) break;
    result += char;
  }
  return result;
}

function safeName(name: string): string {
  const safe = trimEnd(name.replace(FORBIDDEN, "_"));
  if (safe === "") return "_";
  return RESERVED.test(safe) ? `_${safe}` : safe;
}

/** Como lo compara un sistema de archivos que no distingue mayúsculas ni normalizaciones. */
const fold = (path: string) => path.normalize("NFD").toUpperCase().toLowerCase();

/** Reparte nombres sin repetir. Archivos y carpetas comparten el sitio. */
function createNames() {
  const taken = new Set<string>();
  const next = new Map<string, number>();
  return (parent: string, base: string, extension: string): string => {
    let path = `${parent}/${base}${extension}`;
    const key = fold(path);
    let n = next.get(key) ?? 2;
    while (taken.has(fold(path))) {
      path = `${parent}/${base}~${n}${extension}`;
      n += 1;
    }
    next.set(key, n);
    taken.add(fold(path));
    return path;
  };
}

/** De cada ruta, la de su página dentro del zip. `paths` llega ordenado, y así no cambia. */
export function pagePaths(paths: readonly FilePath[]): Map<FilePath, string> {
  const unique = createNames();
  /** De cada carpeta del proyecto, la suya en el zip. */
  const folders = new Map<string, string>();
  const pages = new Map<FilePath, string>();

  const flatPage = (name: string) => unique(MODULES, safeName(cut(name, MAX_FLAT)), EXTENSION);

  for (const path of paths) {
    const names = path.split("/");
    const file = names.pop() as string;
    // Sanear no acorta: lo que ya es largo no se recorre carpeta a carpeta.
    if (path.length > MAX_PATH) {
      pages.set(path, flatPage(file));
      continue;
    }
    let folder = MODULES;
    let original = "";
    for (const name of names) {
      original += `${name}/`;
      let known = folders.get(original);
      if (known === undefined) {
        known = unique(folder, safeName(cut(name, MAX_PATH)), "");
        folders.set(original, known);
      }
      folder = known;
    }
    const base = safeName(file);
    // Con sitio para `~n`.
    const fits =
      folder.length + base.length + EXTENSION.length + 9 <= MAX_PATH &&
      byteLength(base) <= MAX_NAME_BYTES;
    pages.set(path, fits ? unique(folder, base, EXTENSION) : flatPage(file));
  }
  return pages;
}

/** El nombre que GitHub da a un título. */
export const slugOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{Nd}\p{Pc} -]/gu, "")
    .replaceAll(" ", "-");

/** Uno por página, al que se le dan todos sus títulos en orden. */
export function createSlugger(): (heading: string) => string {
  const used = new Set<string>();
  const next = new Map<string, number>();
  return (heading) => {
    const base = slugOf(heading);
    let slug = base;
    let n = next.get(base) ?? 0;
    while (used.has(slug)) {
      n += 1;
      slug = `${base}-${n}`;
    }
    next.set(base, n);
    used.add(slug);
    return slug;
  };
}

/**
 * Las uniones de un emoji compuesto y las marcas de una bandera como la de Inglaterra: son de formato,
 * y sin ellas se parte. Lo que mira hacia atrás está acotado.
 */
const EMOJI_JOINERS =
  /(?<=\p{Extended_Pictographic}\p{Emoji_Modifier}?\uFE0F?)\u200D(?=\p{Extended_Pictographic})|(?<=\u{1F3F4}[\u{E0020}-\u{E007E}]{0,30})[\u{E0020}-\u{E007F}]/u;
/** Uno de esos, que se queda, o uno de los prohibidos. */
const NOT_IN_A_ZIP_NAME = new RegExp(`(${EMOJI_JOINERS.source})|${FORBIDDEN.source}`, "gu");

/** Como `cut`, sin partir tampoco lo que se ve como un solo signo. */
function cutGraphemes(name: string, length: number): string {
  let result = "";
  let bytes = 0;
  for (const { segment } of new Intl.Segmenter().segment(name)) {
    bytes += byteLength(segment);
    if (result.length + segment.length > length || bytes > MAX_NAME_BYTES) break;
    result += segment;
  }
  return result;
}

/** El nombre del zip de un proyecto, válido en Windows (R2 de la 1.12). */
export function zipName(name: string): string {
  const safe = name
    .replace(NOT_IN_A_ZIP_NAME, (_, joiner: string | undefined) => joiner ?? "_")
    // Al principio esconden el archivo o el navegador los quita.
    .replace(/^[.\p{Z}]+/u, "");
  const file = `${cutGraphemes(safe, 100) || "proyecto"}-docs.zip`;
  // Windows mira lo que hay antes del primer punto.
  return RESERVED.test(file) ? `_${file}` : file;
}
