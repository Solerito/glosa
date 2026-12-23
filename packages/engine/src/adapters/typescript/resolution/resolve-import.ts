// A qué archivo o paquete apunta un import (R12 a R16 de la 1.4). Solo mira qué rutas hay y la
// configuración del proyecto: no abre ningún otro archivo.
import { moduleId } from "../../../model/ids";
import type { FilePath } from "../../../model/project";
import type { ImportResolution, ProjectIndex } from "../../types";
import { resolveAlias } from "./aliases";
import { hasScheme, isNodeModule, isPackageName, splitPackage } from "./package-name";
import { findInPackage, findMain, privateImports, type Search } from "./packages";
import { configOf, type ProjectConfig } from "./project-config";
import { findFile, findIndex, folderOf, join, MAX_PATH } from "./project-files";

const UNRESOLVED: ImportResolution = { kind: "unresolved" };
const EXHAUSTED: ImportResolution = { kind: "exhausted" };
const external = (packageName: string | null): ImportResolution => ({
  kind: "external",
  packageName,
});
const modules = (paths: readonly FilePath[]): ImportResolution => ({
  kind: "modules",
  ids: [...new Set(paths)].map(moduleId),
});

function relative(config: ProjectConfig, specifier: string, from: FilePath): ImportResolution {
  const { index, manifests } = config;
  const path = join(folderOf(from), specifier);
  if (path === null) return UNRESOLVED;
  // `./`, `.` y `..` son siempre una carpeta, aunque haya un archivo que se llame igual.
  const isFolder = /(?:^|\/)\.{0,2}$/.test(specifier);
  const file = isFolder ? null : findFile(index, path);
  if (file) return modules([file]);
  const manifest = manifests.get(path);
  const search: Search = { fallback: null };
  const found = manifest
    ? (findMain(config, { folder: path, manifest }, search) ?? search.fallback)
    : findIndex(index, path);
  // Sin haber mirado su `package.json` entero, no se sabe a qué archivo va.
  if (manifest && config.exhausted) return EXHAUSTED;
  return found ? modules([found]) : UNRESOLVED;
}

/** Los paquetes del proyecto con ese nombre. `null` si no hay ninguno. */
function ownPackage(
  config: ProjectConfig,
  specifier: string,
  search: Search,
): ImportResolution | null {
  const { name, rest } = splitPackage(specifier);
  const own = config.packages.get(name);
  if (!own) return null;
  const found: FilePath[] = [];
  for (const candidate of own) {
    // Buscar en cada uno prueba una docena de rutas, y puede haber miles con el mismo nombre.
    if (!config.spendSearch(candidate.folder.length)) break;
    const path = findInPackage(config, candidate, rest, search);
    if (path) found.push(path);
  }
  return found.length > 0 ? modules(found) : UNRESOLVED;
}

function outside(specifier: string): ImportResolution {
  if (hasScheme(specifier)) return external(null);
  const { name } = splitPackage(specifier);
  if (isNodeModule(name)) return external(null);
  return isPackageName(name) ? external(name) : UNRESOLVED;
}

export function resolveImport(
  written: string,
  from: FilePath,
  index: ProjectIndex,
): ImportResolution {
  // `./a.svg?raw`: lo de detrás es para el empaquetador.
  const specifier = written.split("?", 1)[0] ?? "";
  const isRelative = /^\.{1,2}(?:\/|$)/.test(specifier);
  if (specifier.length > MAX_PATH) return isRelative ? UNRESOLVED : external(null);
  if (specifier === "") return UNRESOLVED;
  const config = configOf(index);
  if (isRelative) return relative(config, specifier, from);
  const search: Search = { fallback: null };
  const named = byName(config, specifier, from, search);
  const { fallback } = search;
  // Lo que está pero no se analiza no es un fallo ni un paquete de fuera.
  const found = named.kind !== "modules" && fallback ? modules([fallback]) : named;
  // Lo que se ha dejado de mirar podría cambiarlo todo: ni es externo ni se da por no encontrado.
  return config.exhausted ? EXHAUSTED : found;
}

/** Un alias, un paquete del proyecto o uno de fuera. */
function byName(
  config: ProjectConfig,
  specifier: string,
  from: FilePath,
  search: Search,
): ImportResolution {
  const alias = resolveAlias(config, specifier, from, search);
  if (alias.path) return modules([alias.path]);
  const own = ownPackage(config, specifier, search);
  if (own?.kind === "modules") return own;
  if (specifier.startsWith("#")) {
    for (const { target, path } of privateImports(config, specifier, from, search)) {
      if (path) return modules([path]);
      if (target.startsWith(".") || target.startsWith("#")) continue;
      return ownPackage(config, target, search) ?? outside(target);
    }
  }
  return own || alias.isAlias ? UNRESOLVED : outside(specifier);
}
