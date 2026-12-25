// Las carpetas desde las que se busca un import absoluto (R3 de la 3.2): lo que hay en el proyecto y
// lo que declara su `pyproject.toml`. Se prepara una sola vez por índice.
import { parse } from "smol-toml";
import type { FilePath } from "../../model/project";
import type { ProjectIndex } from "../types";

/** Un `pyproject.toml` más largo no se lee: nadie escribe uno así. */
const MAX_CONFIG = 256 * 1024;
const MAX_ROOTS = 20;
/** Carpetas de encima que se miran: más hondo no es un proyecto de verdad. */
const MAX_ABOVE = 32;
/** `pyproject.toml` que se leen para buscar en los demás. */
const MAX_PYPROJECTS = 200;

export const folderOf = (path: FilePath): string =>
  path.slice(0, Math.max(path.lastIndexOf("/"), 0));

export const under = (folder: string, path: string): string =>
  folder === "" ? path : `${folder}/${path}`;

/** Una carpeta y las de encima, de dentro afuera, hasta la raíz del proyecto. */
function upwards(folder: string): string[] {
  const found: string[] = [];
  for (let at = folder; at !== "" && found.length < MAX_ABOVE; at = folderOf(at)) found.push(at);
  found.push("");
  return found;
}

export interface Roots {
  /** En el orden en que se busca. */
  all: string[];
  /** Las que valen para un nombre de la biblioteca estándar: las que Python tendría en su ruta. */
  strict: string[];
}

type Table = Record<string, unknown>;

const tableOf = (value: unknown): Table =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Table) : {};

/** `tool.a.b`, o una tabla vacía si algo no lo es. */
function dig(value: unknown, ...keys: string[]): Table {
  let found = tableOf(value);
  for (const key of keys) found = tableOf(Object.hasOwn(found, key) ? found[key] : null);
  return found;
}

const texts = (value: unknown): string[] =>
  (Array.isArray(value) ? value.slice(0, MAX_ROOTS) : [value]).filter(
    (item): item is string => typeof item === "string" && item.length <= 1024,
  );

const parents = (paths: readonly string[]) => paths.map((path) => folderOf(path) || ".");

/** Las carpetas que declara, tal como están escritas. */
function declared(data: unknown): string[] {
  const tool = dig(data, "tool");
  const packages = dig(tool, "poetry").packages;
  const fromPoetry = (Array.isArray(packages) ? packages.slice(0, MAX_ROOTS) : []).flatMap((item) =>
    texts(tableOf(item).from),
  );
  const wheel = dig(tool, "hatch", "build", "targets", "wheel");
  const mypyPath = texts(dig(tool, "mypy").mypy_path).flatMap((path) => path.split(/[:,]/));
  return [
    ...texts(dig(tool, "setuptools", "packages", "find").where),
    ...texts(dig(tool, "setuptools", "package-dir")[""]),
    ...fromPoetry,
    ...parents(texts(wheel.packages)),
    ...texts(wheel.sources),
    ...texts(dig(tool, "hatch", "build").sources),
    ...texts(dig(tool, "pytest", "ini_options").pythonpath),
    ...texts(dig(tool, "pdm", "build")["package-dir"]),
    ...texts(dig(tool, "maturin")["python-source"]),
    ...texts(dig(tool, "uv", "build-backend")["module-root"]),
    ...texts(dig(tool, "pyright").extraPaths),
    ...mypyPath,
  ].slice(0, MAX_ROOTS);
}

/** Junta y resuelve los `.` y los `..`. `null` si se sale del proyecto. */
function join(folder: string, path: string): string | null {
  if (path.startsWith("/")) return null;
  const parts: string[] = folder === "" ? [] : folder.split("/");
  for (const part of path.trim().split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return null;
  }
  return parts.join("/");
}

const SOURCE = /\.pyi?$/;

export class PythonProject {
  /** Las que tienen algo de Python, ellas o las de dentro. */
  readonly folders = new Set<string>([""]);
  /** Las que tienen `__init__`. */
  readonly packages = new Set<string>();
  /**
   * Los archivos y paquetes que se importan por su nombre suelto. Una carpeta sin `__init__` no:
   * no tapa a un paquete instalado que se llame igual.
   */
  readonly topNames = new Set<string>();
  private readonly sources: FilePath[] = [];
  /** Para cada nombre suelto, en qué raíces de algún `pyproject.toml` está. */
  private others: Map<string, Set<string>> | null = null;
  private readonly index: ProjectIndex;
  private readonly pyprojects = new Map<string, FilePath>();
  private readonly declaredBy = new Map<FilePath, string[]>();
  private readonly roots = new Map<string, Roots>();

  constructor(index: ProjectIndex) {
    this.index = index;
    const { sources } = this;
    for (const path of index.paths()) {
      if (!SOURCE.test(path) || !index.isAnalyzed(path)) continue;
      sources.push(path);
      const folder = folderOf(path);
      if (/(?:^|\/)__init__\.pyi?$/.test(path)) this.packages.add(folder);
      for (let at = folder; !this.folders.has(at); at = folderOf(at)) this.folders.add(at);
    }
    for (const path of sources) {
      const stem = path.slice(path.lastIndexOf("/") + 1).replace(SOURCE, "");
      if (stem !== "__init__" && !this.packages.has(folderOf(path))) this.topNames.add(stem);
    }
    for (const folder of this.packages) {
      if (folder !== "" && !this.packages.has(folderOf(folder))) {
        this.topNames.add(folder.slice(folder.lastIndexOf("/") + 1));
      }
    }
    for (const path of index.configPaths()) {
      if (path.slice(path.lastIndexOf("/") + 1) === "pyproject.toml") {
        this.pyprojects.set(folderOf(path), path);
      }
    }
  }

  private declaredRoots(folder: string): string[] {
    const near = upwards(folder).find((at) => this.pyprojects.has(at));
    return near === undefined ? [] : this.declaredIn(near);
  }

  private declaredIn(near: string): string[] {
    const path = this.pyprojects.get(near);
    if (path === undefined) return [];
    let found = this.declaredBy.get(path);
    if (!found) {
      found = [];
      const text = this.index.readConfig(path);
      if (text !== null && text.length <= MAX_CONFIG) {
        try {
          found = declared(parse(text)).flatMap((root) => join(near, root) ?? []);
        } catch {
          // No es TOML: no declara nada.
        }
      }
      this.declaredBy.set(path, found);
    }
    return found;
  }

  /**
   * Las raíces de los `pyproject.toml` del proyecto que tienen ese nombre: su carpeta, su `src` y
   * las que declaran.
   */
  otherRoots(name: string): ReadonlySet<string> | undefined {
    if (!this.others) {
      const roots = new Set<string>();
      for (const folder of [...this.pyprojects.keys()].sort().slice(0, MAX_PYPROJECTS)) {
        for (const root of [folder, under(folder, "src"), ...this.declaredIn(folder)]) {
          if (this.folders.has(root)) roots.add(root);
        }
      }
      this.others = new Map();
      for (const path of this.sources) {
        for (const root of upwards(folderOf(path))) {
          if (!roots.has(root)) continue;
          const inside = root === "" ? path : path.slice(root.length + 1);
          const slash = inside.indexOf("/");
          const first = slash < 0 ? inside.replace(SOURCE, "") : inside.slice(0, slash);
          const known = this.others.get(first);
          if (known) known.add(root);
          else this.others.set(first, new Set([root]));
        }
      }
    }
    return this.others.get(name);
  }

  /** Desde las que se busca lo que importa un archivo de esa carpeta. */
  rootsOf(folder: string): Roots {
    let found = this.roots.get(folder);
    if (found) return found;
    // La que contiene su paquete más externo: la suya si no está en ninguno.
    let code = folder;
    while (code !== "" && this.packages.has(code)) code = folderOf(code);

    const sources = upwards(folder).flatMap((at) => {
      if (at.slice(at.lastIndexOf("/") + 1) === "src") return [at];
      const inside = under(at, "src");
      return this.folders.has(inside) ? [inside] : [];
    });
    const declared = this.declaredRoots(folder);
    const all = [...new Set([code, ...sources, ...declared, ...upwards(code)])];
    // La de un archivo suelto no está en la ruta de Python salvo que sea un guion: un `logging.py`
    // al lado no es `logging`.
    const own = this.packages.has(folder) || folder === "" ? [code] : [];
    const strict = [...new Set([...own, ...sources, ...declared, ""])];
    found = { all, strict };
    this.roots.set(folder, found);
    return found;
  }
}

const projects = new WeakMap<ProjectIndex, PythonProject>();

export function projectOf(index: ProjectIndex): PythonProject {
  let found = projects.get(index);
  if (!found) {
    found = new PythonProject(index);
    projects.set(index, found);
  }
  return found;
}
