// A qué archivo o paquete apunta un import (R2 a R5 de la 3.2). Solo mira qué rutas hay y los
// `pyproject.toml`: no abre ningún otro archivo.
import { moduleId } from "../../model/ids";
import type { FilePath } from "../../model/project";
import type { ImportResolution, ProjectIndex } from "../types";
import { folderOf, type PythonProject, projectOf, under } from "./roots";
import { isStdlib } from "./stdlib";

/** Un texto más largo no es un módulo de este proyecto. */
const MAX_SPECIFIER = 1024;

const UNRESOLVED: ImportResolution = { kind: "unresolved" };
/** Una carpeta sin `__init__.py`: existe, y no tiene archivo al que apuntar. */
const FOLDER: ImportResolution = { kind: "modules", ids: [] };

const module_ = (path: FilePath): ImportResolution => ({ kind: "modules", ids: [moduleId(path)] });
/** `name`: cómo se enseña si no tiene paquete. `os.path` es de `os`. */
const external = (packageName: string | null, name: string): ImportResolution => ({
  kind: "external",
  packageName,
  name,
});

/** Raíces de otros `pyproject.toml` que se miran: un nombre en más no se sabe de cuál es. */
const MAX_OTHERS = 20;

/** En las raíces de los demás `pyproject.toml`, si lo tiene una nada más. */
function elsewhere(
  project: PythonProject,
  index: ProjectIndex,
  first: string,
  path: string,
  except: FilePath | null,
): ImportResolution | null {
  const roots = project.otherRoots(first);
  if (!roots || roots.size > MAX_OTHERS) return null;
  const files = new Set<FilePath>();
  let folders = 0;
  for (const root of roots) {
    const found = fileAt(index, under(root, path), except);
    if (found) files.add(found);
    else if (project.folders.has(under(root, path))) folders += 1;
  }
  const [only, other] = files;
  if (only !== undefined) return other === undefined ? module_(only) : null;
  return folders === 1 ? FOLDER : null;
}

/** El paquete antes que el módulo, y un `.pyi` detrás de su `.py`. `except`: el que no vale. */
function fileAt(
  index: ProjectIndex,
  path: string,
  except: FilePath | null = null,
): FilePath | null {
  const candidates = [`${path}/__init__.py`, `${path}.py`, `${path}/__init__.pyi`, `${path}.pyi`];
  return candidates.find((candidate) => candidate !== except && index.has(candidate)) ?? null;
}

function relative(
  project: PythonProject,
  index: ProjectIndex,
  specifier: string,
  from: FilePath,
): ImportResolution {
  let dots = 0;
  while (specifier[dots] === ".") dots += 1;
  let base = folderOf(from);
  for (let level = 1; level < dots; level += 1) {
    if (base === "") return UNRESOLVED;
    base = folderOf(base);
  }
  const rest = specifier.slice(dots);
  if (rest === "") {
    const own = ["__init__.py", "__init__.pyi"].map((name) => under(base, name));
    const found = own.find((candidate) => index.has(candidate));
    if (found) return module_(found);
    return project.folders.has(base) ? FOLDER : UNRESOLVED;
  }
  const parts = rest.split(".");
  if (parts.includes("")) return UNRESOLVED;
  const path = under(base, parts.join("/"));
  const found = fileAt(index, path);
  if (found) return module_(found);
  return project.folders.has(path) ? FOLDER : UNRESOLVED;
}

function absolute(
  project: PythonProject,
  index: ProjectIndex,
  specifier: string,
  from: FilePath,
): ImportResolution {
  const parts = specifier.split(".");
  const [first = ""] = parts;
  if (parts.includes("")) return UNRESOLVED;
  const path = parts.join("/");
  const { all, strict } = project.rootsOf(folderOf(from));
  const isStandard = isStdlib(first);
  const roots = isStandard ? strict : all;
  // Un archivo que importa un nombre suelto como el suyo pide el de fuera.
  const own = parts.length === 1 ? from : null;
  let isShadowed = false;
  for (const root of roots) {
    const found = fileAt(index, under(root, path), own);
    if (found) return module_(found);
    // Python se queda con el primer paquete que se llame así: lo que le falta no se busca más allá.
    isShadowed = parts.length > 1 && fileAt(index, under(root, first)) !== null;
    if (isShadowed) break;
  }
  if (roots.some((root) => project.folders.has(under(root, path)))) return FOLDER;
  if (isStandard) return external(null, first);
  const other = isShadowed ? null : elsewhere(project, index, first, path, own);
  if (other) return other;
  // Un nombre del proyecto que no se encuentra, salvo que sea el del propio archivo.
  const stem = from.slice(from.lastIndexOf("/") + 1).replace(/\.pyi?$/, "");
  return project.topNames.has(first) && specifier !== stem ? UNRESOLVED : external(first, first);
}

export function resolveImport(
  specifier: string,
  from: FilePath,
  index: ProjectIndex,
): ImportResolution {
  if (specifier === "" || specifier.length > MAX_SPECIFIER) return UNRESOLVED;
  const project = projectOf(index);
  return specifier.startsWith(".")
    ? relative(project, index, specifier, from)
    : absolute(project, index, specifier, from);
}
