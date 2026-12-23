// Los alias de `tsconfig*.json` y `jsconfig*.json` (R13 de la 1.4).
import type { FilePath } from "../../../model/project";
import { asObject, field, type JsonObject, textField } from "./config-json";
import { isPackageName, splitPackage } from "./package-name";
import { findTarget, type Search } from "./packages";
import { Patterns } from "./patterns";
import { FOLDER_COST, type ProjectConfig } from "./project-config";
import { folderOf, join, MAX_PATH } from "./project-files";

/** Los que se leen siguiendo los `extends` de uno. */
const MAX_EXTENDS = 32;

interface Aliases {
  patterns: Patterns<readonly string[]>;
  /** Desde dónde se miran los destinos de `paths`. */
  folder: string;
  baseUrl: string | null;
  /** La carpeta del `tsconfig` de partida, si algún destino la nombra. */
  root: string | null;
}

interface Settings {
  paths: { value: JsonObject; folder: string } | null;
  baseUrl: string | null;
}

/** `${configDir}`: la carpeta del `tsconfig` de partida, no la del que lo escribe. */
const CONFIG_DIR = "$" + "{configDir}";

interface Loaded {
  byPath: Map<FilePath, Aliases>;
  /** Los que buscan lo mismo y desde el mismo sitio son uno solo, y se prueban una vez. */
  shared: Map<Aliases["patterns"], Map<string, Aliases>>;
}

const loaded = new WeakMap<ProjectConfig, Loaded>();

/** Dónde puede estar el `tsconfig` que nombra un `extends`, sin terminar de escribir. */
function* extendedBases(
  config: ProjectConfig,
  from: string,
  written: string,
): Generator<string | null> {
  if (written.startsWith(".")) {
    yield join(from, written);
    return;
  }
  const { name, rest } = splitPackage(written);
  for (const { folder } of config.packages.get(name) ?? []) yield join(folder, rest);
}

/** El `tsconfig` que nombra un `extends`, por ruta o dentro de un paquete del proyecto. */
function extendedPath(config: ProjectConfig, from: string, written: string): FilePath | null {
  for (const base of extendedBases(config, from, written)) {
    // Puede haber miles de paquetes con el mismo nombre.
    if (!config.spendSearch(base?.length ?? 0)) return null;
    if (base === null) continue;
    const inside = base === "" ? "tsconfig.json" : `${base}/tsconfig.json`;
    const found = [base, `${base}.json`, inside].find((path) => config.read(path) !== null);
    if (found) return found;
  }
  return null;
}

/** Lo heredado y encima lo propio. Cada archivo se lee una vez: los `extends` pueden ir en círculo. */
function settingsOf(
  config: ProjectConfig,
  path: FilePath,
  root: string,
  seen: Set<string>,
): Settings {
  const found: Settings = { paths: null, baseUrl: null };
  if (seen.has(path) || seen.size >= MAX_EXTENDS) return found;
  seen.add(path);
  const json = config.read(path);
  const folder = folderOf(path);
  const parents = field(json, "extends");
  for (const parent of Array.isArray(parents) ? parents.slice(0, MAX_EXTENDS) : [parents]) {
    const from = typeof parent === "string" ? extendedPath(config, folder, parent) : null;
    if (from === null) continue;
    const inherited = settingsOf(config, from, root, seen);
    found.paths = inherited.paths ?? found.paths;
    found.baseUrl = inherited.baseUrl ?? found.baseUrl;
  }
  const options = asObject(field(json, "compilerOptions"));
  const baseUrl = textField(options, "baseUrl");
  if (baseUrl !== null) {
    found.baseUrl = baseUrl.startsWith(CONFIG_DIR)
      ? join(root, `.${baseUrl.slice(CONFIG_DIR.length)}`)
      : join(folder, baseUrl);
  }
  const paths = asObject(field(options, "paths"));
  if (paths) found.paths = { value: paths, folder };
  return found;
}

const NONE: JsonObject = {};
const prepared = new WeakMap<JsonObject, Aliases["patterns"]>();
/** Los que llevan la carpeta de partida en algún destino. */
const rooted = new WeakSet<Aliases["patterns"]>();

/** Por el objeto escrito: cientos de `tsconfig` pueden heredar los mismos miles de alias. */
function patternsOf(paths: JsonObject): Aliases["patterns"] {
  let found = prepared.get(paths);
  if (!found) {
    const entries = Object.entries(paths).map(([key, targets]) => {
      const texts = Array.isArray(targets) ? targets : [];
      return [key, [...new Set(texts.filter((target) => typeof target === "string"))]] as const;
    });
    found = new Patterns(entries);
    prepared.set(paths, found);
    const isRooted = (target: string) => target.startsWith(CONFIG_DIR);
    if (entries.some(([, targets]) => targets.some(isRooted))) rooted.add(found);
  }
  return found;
}

function aliasesOf(config: ProjectConfig, path: FilePath): Aliases {
  let known = loaded.get(config);
  if (!known) {
    known = { byPath: new Map(), shared: new Map() };
    loaded.set(config, known);
  }
  let found = known.byPath.get(path);
  if (!found) {
    const start = folderOf(path);
    const { paths, baseUrl } = settingsOf(config, path, start, new Set());
    const patterns = patternsOf(paths?.value ?? NONE);
    const folder = baseUrl ?? paths?.folder ?? start;
    const root = rooted.has(patterns) ? start : null;
    let same = known.shared.get(patterns);
    if (!same) {
      same = new Map();
      known.shared.set(patterns, same);
    }
    const key = JSON.stringify([folder, baseUrl, root]);
    found = same.get(key) ?? { patterns, folder, baseUrl, root };
    same.set(key, found);
    known.byPath.set(path, found);
  }
  return found;
}

export interface AliasResult {
  path: FilePath | null;
  /** Es un alias, aunque no lleve a ningún archivo: no puede ser un paquete. */
  isAlias: boolean;
}

/**
 * ¿El patrón puede valer también para un paquete de fuera? `*` a secas, y los que cortan por la mitad
 * el ámbito de un paquete: `@*` no hace un alias de `@nestjs/common`.
 */
const isOpen = (prefix: string, suffix: string, specifier: string): boolean =>
  (prefix === "" && suffix === "") ||
  (/^@[^/]*$/.test(prefix) && isPackageName(splitPackage(specifier).name));

export function resolveAlias(
  config: ProjectConfig,
  specifier: string,
  from: FilePath,
  search: Search,
): AliasResult {
  let isAlias = false;
  const tried = new Set<Aliases>();
  for (const [, paths] of config.around(config.tsconfigs, folderOf(from))) {
    for (const path of paths) {
      if (!config.spend(FOLDER_COST)) return { path: null, isAlias };
      const aliases = aliasesOf(config, path);
      // Los `tsconfig` de una biblioteca suelen heredar lo mismo.
      if (tried.has(aliases)) continue;
      tried.add(aliases);
      for (const { value, star, prefix, suffix } of aliases.patterns.match(specifier, config)) {
        const open = isOpen(prefix, suffix, specifier);
        for (const written of value) {
          // Un alias puede llevar miles de destinos: agotado el tope, no se recorren.
          if (config.exhausted) return { path: null, isAlias };
          const isLong = written.length > MAX_PATH;
          const filled = star === null || isLong ? written : written.replace("*", () => star);
          const root = filled.startsWith(CONFIG_DIR) ? aliases.root : null;
          const target = root === null ? filled : `.${filled.slice(CONFIG_DIR.length)}`;
          const found = findTarget(config, root ?? aliases.folder, target, search, true);
          if (found) return { path: found, isAlias: true };
          // Un alias a `node_modules` es de un paquete de fuera.
          if (!open && !isLong && !/(?:^|\/)node_modules\//.test(target)) isAlias = true;
        }
      }
      if (aliases.baseUrl !== null) {
        const found = findTarget(config, aliases.baseUrl, specifier, search, true);
        if (found) return { path: found, isAlias: true };
      }
    }
  }
  return { path: null, isAlias };
}
