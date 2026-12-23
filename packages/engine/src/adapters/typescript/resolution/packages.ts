// Los paquetes del propio proyecto, por su `package.json` (R14 de la 1.4).
import type { FilePath } from "../../../model/project";
import { asObject, field, type JsonObject, textField } from "./config-json";
import { Patterns } from "./patterns";
import type { OwnPackage, ProjectConfig } from "./project-config";
import { findFile, findIndex, findSource, folderOf, join, MAX_PATH } from "./project-files";

/** Lo que cuesta mirar un destino, aunque no se busque. */
const TARGET_COST = 10;
/** Lo que se mira de una entrada de `exports` con sus condiciones. */
const MAX_TARGETS = 100;
const MAX_NODES = 1000;

/** Carpetas donde se deja lo compilado, que casi nunca está en el repositorio. */
const OUTPUT: ReadonlySet<string> = new Set(
  "dist build out output lib es esm cjs umd types typings dist-types compiled".split(" "),
);
/** De esas, las que también son nombres corrientes: si `./types` no está, no es la raíz de `src`. */
const COMMON: ReadonlySet<string> = new Set(["lib", "es", "types", "typings"]);
/** Las que se prueban de una misma ruta. */
const MAX_OUTPUTS = 4;

const knownTargets = new WeakMap<object, string[]>();

/** Los textos de una entrada, en orden, con los `.d.ts` al final. Con tope: puede anidarse sin fin. */
function targetsOf(value: unknown): string[] {
  if (typeof value !== "object" || value === null) return typeof value === "string" ? [value] : [];
  // Se recorre una vez: pueden ser miles de condiciones y miles de imports.
  let known = knownTargets.get(value);
  if (!known) {
    known = readTargets(value);
    knownTargets.set(value, known);
  }
  return known;
}

function readTargets(value: object): string[] {
  const found: string[] = [];
  const stack: unknown[] = [value];
  for (let count = 0; count < MAX_NODES && stack.length > 0; count += 1) {
    const current = stack.pop();
    if (typeof current === "string") {
      found.push(current);
      if (found.length >= MAX_TARGETS) break;
      continue;
    }
    const inner = Array.isArray(current) ? current : Object.values(asObject(current) ?? {});
    for (const item of inner.slice(0, MAX_NODES).reverse()) stack.push(item);
  }
  const isTypes = (target: string) => /\.d\.[cm]?ts$/.test(target);
  return [...found.filter((target) => !isTypes(target)), ...found.filter(isTypes)];
}

/** Lo que se va encontrando al buscar un import. */
export interface Search {
  /** El primer destino que está pero no se analiza: solo vale si no hay otro. */
  fallback: FilePath | null;
}

/** El archivo, si se analiza. Si no, queda como último recurso. */
function accept(config: ProjectConfig, search: Search, path: FilePath | null): FilePath | null {
  if (path === null || config.index.isAnalyzed(path)) return path;
  search.fallback ??= path;
  return null;
}

/**
 * El archivo de `src` del que sale algo de una carpeta de salida: `ui/dist/x.js` es `ui/src/x.ts`.
 * Tiene que llamarse igual. Se mira solo por debajo de `folder`, si la ruta está dentro.
 */
function findInSource(
  config: ProjectConfig,
  folder: string,
  path: string,
  search: Search,
): FilePath | null {
  const { index } = config;
  const parts = path.split("/");
  const isInside = folder !== "" && (path === folder || path.startsWith(`${folder}/`));
  const first = isInside ? folder.split("/").length : 0;
  let left = MAX_OUTPUTS;
  for (let at = parts.length - 1; at >= first && left > 0; at -= 1) {
    const name = parts[at] ?? "";
    if (!OUTPUT.has(name)) continue;
    left -= 1;
    const next = parts[at + 1];
    // La carpeta entera, sin un nombre que comparar.
    if (next === undefined && COMMON.has(name)) continue;
    // `dist/x.js`, y también `dist/esm/x.js` y `dist/src/x.js`.
    const isFormat =
      next !== undefined && (next === "src" || OUTPUT.has(next)) && at + 2 < parts.length;
    for (const skip of isFormat ? [1, 2] : [1]) {
      if (!config.spendSearch(path.length)) return null;
      const target = [...parts.slice(0, at), "src", ...parts.slice(at + skip)].join("/");
      const file = next === undefined ? null : findSource(index, target);
      const found = accept(config, search, file ?? findIndex(index, target));
      if (found) return found;
    }
  }
  return null;
}

/** Adónde lleva un destino escrito en la configuración, si se analiza: ese archivo o su fuente. */
export function findTarget(
  config: ProjectConfig,
  folder: string,
  written: string,
  search: Search,
  /** Una carpeta con `package.json` se busca por él. */
  useManifest = false,
): FilePath | null {
  if (!config.spendSearch(folder.length + Math.min(written.length, MAX_PATH))) return null;
  const path = join(folder, written);
  if (path === null) return null;
  const file = accept(config, search, findFile(config.index, path));
  if (file) return file;
  const manifest = useManifest ? config.manifests.get(path) : undefined;
  const inside = manifest
    ? findMain(config, { folder: path, manifest }, search)
    : accept(config, search, findIndex(config.index, path));
  return inside ?? findInSource(config, folder, path, search);
}

type Subpaths = Patterns<unknown>;
const subpaths = new WeakMap<JsonObject, Subpaths>();

/** Las claves de `exports` o de `imports`, preparadas una vez. */
function subpathsOf(map: JsonObject): Subpaths {
  let found = subpaths.get(map);
  if (!found) {
    found = new Patterns(Object.entries(map));
    subpaths.set(map, found);
  }
  return found;
}

/** Los destinos de una clave de `exports` o de `imports`, del patrón más concreto al más general. */
function* lookup(config: ProjectConfig, map: JsonObject, key: string): Generator<string> {
  for (const { value, star } of subpathsOf(map).match(key, config)) {
    for (const target of targetsOf(value)) {
      if (!config.spend(TARGET_COST + target.length + (star?.length ?? 0))) return;
      if (target.length > MAX_PATH) continue;
      const parts = star === null ? [target] : target.split("*");
      // Con miles de `*`, el destino mediría miles de veces lo escrito.
      const length = target.length + (parts.length - 1) * (star?.length ?? 0);
      if (length <= 2 * MAX_PATH) yield parts.join(star ?? "");
    }
  }
}

/** `exports` puede ser la entrada principal, o llevar una clave por cada ruta. */
function exportsOf(manifest: JsonObject): JsonObject | null {
  const value = field(manifest, "exports");
  const map = asObject(value);
  if (map && Object.keys(map).some((key) => key.startsWith("."))) return map;
  return value === undefined || value === null ? null : { ".": value };
}

const mains = new WeakMap<JsonObject, string[]>();

/** La entrada principal de una carpeta con `package.json`. */
export function findMain(
  config: ProjectConfig,
  { folder, manifest }: OwnPackage,
  search: Search,
): FilePath | null {
  let targets = mains.get(manifest);
  if (!targets) {
    const exported = exportsOf(manifest);
    targets = exported ? [...lookup(config, exported, ".")] : [];
    for (const name of ["module", "main", "types", "typings"]) {
      const target = textField(manifest, name);
      if (target) targets.push(target);
    }
    mains.set(manifest, targets);
  }
  for (const target of targets) {
    const found = findTarget(config, folder, target, search);
    if (found) return found;
  }
  return accept(config, search, findIndex(config.index, folder));
}

const wrapped = new WeakMap<JsonObject, JsonObject | null>();

/** Un archivo de un paquete del proyecto. `rest` es lo que va detrás de su nombre. */
export function findInPackage(
  config: ProjectConfig,
  own: OwnPackage,
  rest: string,
  search: Search,
): FilePath | null {
  if (rest === "") return findMain(config, own, search);
  let exported = wrapped.get(own.manifest);
  if (exported === undefined) {
    exported = exportsOf(own.manifest);
    wrapped.set(own.manifest, exported);
  }
  for (const target of exported ? lookup(config, exported, `./${rest}`) : []) {
    const found = findTarget(config, own.folder, target, search);
    if (found) return found;
  }
  return findTarget(config, own.folder, rest, search);
}

/** Los destinos de un import que empieza por `#`, con la carpeta de su `package.json`. */
export function* privateImports(
  config: ProjectConfig,
  specifier: string,
  from: FilePath,
  search: Search,
): Generator<{ target: string; path: FilePath | null }> {
  for (const [folder, manifest] of config.around(config.manifests, folderOf(from))) {
    const imports = asObject(field(manifest, "imports"));
    if (!imports) continue;
    for (const target of lookup(config, imports, specifier)) {
      const path = target.startsWith(".") ? findTarget(config, folder, target, search) : null;
      yield { target, path };
    }
  }
}
