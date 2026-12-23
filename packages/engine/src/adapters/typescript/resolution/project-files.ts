// A qué archivo lleva una ruta (R12 de la 1.4). Las rutas son relativas a la raíz del proyecto y la
// raíz es el texto vacío.
import type { FilePath } from "../../../model/project";
import type { ProjectIndex } from "../../types";

/** Una ruta más larga no es de ningún archivo: la entrada tampoco las admite. */
export const MAX_PATH = 1024;

export const folderOf = (path: FilePath): string =>
  path.slice(0, Math.max(path.lastIndexOf("/"), 0));

/** Junta y resuelve los `.` y los `..`. `null` si se sale del proyecto. */
export function join(folder: string, path: string): string | null {
  if (path.length > MAX_PATH || path.startsWith("/")) return null;
  const parts: string[] = folder === "" ? [] : folder.split("/");
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return null;
  }
  return parts.join("/");
}

/** Una carpeta y todas las que la contienen, de dentro afuera. */
export function* upwards(folder: string): Generator<string> {
  for (let current = folder; current !== ""; current = folderOf(current)) yield current;
  yield "";
}

const CODE = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
/** Solo tipos: siempre detrás del código. */
const DECLARATIONS = [".d.ts", ".d.mts", ".d.cts"];
/** `./datos` también lleva a un JSON, aunque no se analice. */
const IMPLICIT = [...CODE, ...DECLARATIONS, ".json"];

/** Lo que TypeScript busca cuando el import lleva la extensión del archivo compilado. */
const COMPILED: readonly [string, readonly string[], string][] = [
  [".js", [".ts", ".tsx"], ".d.ts"],
  [".jsx", [".tsx", ".ts"], ".d.ts"],
  [".mjs", [".mts"], ".d.mts"],
  [".cjs", [".cts"], ".d.cts"],
];

const firstOf = (index: ProjectIndex, base: string, extensions: readonly string[]) => {
  const found = extensions.find((extension) => index.has(base + extension));
  return found === undefined ? null : base + found;
};

/** El archivo que nombra `path`, con extensión o sin ella. */
export function findFile(index: ProjectIndex, path: string): FilePath | null {
  if (path === "") return null;
  const compiled = COMPILED.find(([extension]) => path.endsWith(extension));
  const base = compiled ? path.slice(0, -compiled[0].length) : path;
  const source = compiled && firstOf(index, base, compiled[1]);
  if (source) return source;
  if (index.has(path)) return path;
  return (compiled && firstOf(index, base, [compiled[2]])) ?? firstOf(index, path, IMPLICIT);
}

export const findIndex = (index: ProjectIndex, folder: string): FilePath | null =>
  firstOf(index, folder === "" ? "index" : `${folder}/index`, IMPLICIT);

/** El código del que sale algo compilado: `util.mjs` puede venir de `util.mts` o de `util.ts`. */
export function findSource(index: ProjectIndex, path: string): FilePath | null {
  for (const [extension, sources, types] of COMPILED) {
    const written = [types, extension].find((candidate) => path.endsWith(candidate));
    if (!written) continue;
    const base = path.slice(0, -written.length);
    return firstOf(index, base, [...sources, ...CODE, ...DECLARATIONS]);
  }
  return findFile(index, path);
}
