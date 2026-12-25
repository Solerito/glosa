// Un `ProjectIndex` hecho de una lista de rutas y de los textos de la configuración.
import {
  type FilePath,
  type ImportResolution,
  languageAdapters,
  moduleId,
  type ProjectIndex,
} from "../src";
import { adapterFor } from "./adapter-helpers";

export type Configs = Record<FilePath, string | object>;

const EXTENSIONS = languageAdapters.flatMap(({ extensions }) => extensions);
/** Como en el inventario: el código, salvo lo compilado. */
const isAnalyzed = (path: FilePath) =>
  EXTENSIONS.some((extension) => path.endsWith(`.${extension}`)) && !/(?:^|\/)dist\//.test(path);

export function indexOf(files: readonly FilePath[], configs: Configs = {}): ProjectIndex {
  const texts = new Map(
    Object.entries(configs).map(([path, value]) => [
      path,
      typeof value === "string" ? value : JSON.stringify(value),
    ]),
  );
  const all = new Set([...files, ...texts.keys()]);
  return {
    has: (path) => all.has(path),
    paths: () => [...all],
    isAnalyzed: (path) => all.has(path) && isAnalyzed(path),
    configPaths: () => [...texts.keys()],
    readConfig: (path) => texts.get(path) ?? null,
    modulesIn: () => [],
  };
}

export const resolve = (specifier: string, from: FilePath, index: ProjectIndex): ImportResolution =>
  adapterFor(from).resolveImport(specifier, from, index);

/** En una línea: las rutas, `externo paquete`, `agotado` o `no`. */
export function resolved(specifier: string, from: FilePath, index: ProjectIndex): string {
  const result = resolve(specifier, from, index);
  if (result.kind === "modules") {
    const paths = new Map(result.ids.map((id) => [id, id.slice(2)]));
    for (const [id, path] of paths) if (moduleId(path) !== id) throw new Error(id);
    return [...paths.values()].join(" ");
  }
  if (result.kind === "exhausted") return "agotado";
  return result.kind === "external" ? `externo ${result.packageName}` : "no";
}
