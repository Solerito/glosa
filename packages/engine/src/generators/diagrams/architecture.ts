// Las partes del proyecto, los imports que las unen y los servicios de Docker (R19 a R21 de la 2.5).
//
// Una parte es cada carpeta con un manifiesto de proyecto y código. Si no hay más de una, cada carpeta
// de primer nivel con código, o de `src` si, quitando los archivos sueltos de la raíz, todo está ahí.
// Lo que no cae en ninguna es de la raíz. Una parte sin módulos, endpoints ni tablas no sale. Las
// carpetas de ejemplos y de datos de prueba no entran, salvo que se pidan las pruebas.
import { isExampleEndpoint, LANGUAGE_NAMES } from "../../model/conventions";
import type { DiagramGraph } from "../../model/output";
import type { ModuleNode, ProjectModel } from "../../model/project";
import { assemble, type Box, Lines } from "./graph";
import { KeyMap } from "./key-map";
import { folderOf, pathFilter } from "./scope";
import { DIAGRAM_TEXTS as TEXTS } from "./texts";
import { type DiagramRequest, MAX_DIAGRAM_NODES } from "./types";

/** Los manifiestos que declaran un proyecto: ni bloqueos, ni soluciones, ni ajustes comunes. */
const PROJECT_MANIFESTS = new Set(["package.json", "pyproject.toml", "setup.cfg", "pipfile"]);

const isProjectManifest = (path: string): boolean => {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (PROJECT_MANIFESTS.has(name) || name.endsWith(".csproj")) return true;
  return name.startsWith("requirements") && name.endsWith(".txt");
};

interface Trie {
  children: KeyMap<Trie>;
  /** La parte que es esta carpeta, o `null` si solo está de paso. */
  part: string | null;
}

const trie = (): Trie => ({ children: new KeyMap(), part: null });

/** De una ruta, la parte más honda que la contiene; `""` si no es de ninguna. */
function partFinder(parts: Iterable<string>): (path: string) => string {
  const root = trie();
  for (const part of parts) {
    if (part === "") continue;
    let node = root;
    for (const name of part.split("/")) {
      let child = node.children.get(name);
      if (!child) {
        child = trie();
        node.children.set(name, child);
      }
      node = child;
    }
    node.part = part;
  }
  return (path) => {
    let node = root;
    let part = "";
    let start = 0;
    for (let slash = path.indexOf("/"); slash >= 0; slash = path.indexOf("/", start)) {
      const child = node.children.get(path.slice(start, slash));
      if (!child) break;
      node = child;
      part = node.part ?? part;
      start = slash + 1;
    }
    return part;
  };
}

/** Las partes cuando no lo dicen los manifiestos. */
function codeFolders(modules: readonly ModuleNode[]): string[] {
  const inFolders = modules.filter(({ path }) => path.includes("/"));
  const isAllInSrc = inFolders.length > 0 && inFolders.every(({ path }) => path.startsWith("src/"));
  const base = isAllInSrc ? "src/" : "";
  const parts = new KeyMap<true>();
  const found: string[] = [];
  for (const { path } of modules) {
    const slash = path.indexOf("/", base.length);
    // Lo que está suelto en `src` es de `src`; en la raíz, de la raíz.
    const part = slash >= 0 ? path.slice(0, slash) : folderOf(path);
    if (parts.get(part)) continue;
    parts.set(part, true);
    found.push(part);
  }
  return found;
}

interface Part {
  folder: string;
  languages: Set<string>;
  modules: number;
  endpoints: number;
  tables: number;
}

function rows({ languages, modules, endpoints, tables }: Part): string[] {
  return [
    ...(languages.size > 0
      ? [TEXTS.languages([...languages].sort().map((id) => LANGUAGE_NAMES.get(id) ?? id))]
      : []),
    ...(modules > 0 ? [TEXTS.modules(modules)] : []),
    ...(endpoints > 0 ? [TEXTS.endpoints(endpoints)] : []),
    ...(tables > 0 ? [TEXTS.tables(tables)] : []),
  ];
}

export function architectureDiagram(
  model: ProjectModel,
  { tests }: Extract<DiagramRequest, { kind: "architecture" }>,
): DiagramGraph {
  const passes = pathFilter(model, null, tests);
  // El criterio del README para el código: dentro de él, `templates` es una carpeta más.
  let lastFolder: string | null = null;
  let isExample = false;
  const isInside = (path: string) => {
    if (!passes(path)) return false;
    if (tests) return true;
    // Depende solo de la carpeta, y partir rutas larguísimas una a una cuesta.
    const folder = folderOf(path);
    if (folder !== lastFolder) isExample = isExampleEndpoint(path);
    lastFolder = folder;
    return !isExample;
  };
  const modules = model.modules.filter(({ path }) => isInside(path));
  const manifests = new KeyMap<true>();
  const declared: string[] = [];
  for (const { path, role, status } of model.files) {
    if (role !== "manifest" || status.kind === "skipped") continue;
    if (!isProjectManifest(path) || !isInside(path)) continue;
    const folder = folderOf(path);
    if (manifests.get(folder)) continue;
    manifests.set(folder, true);
    declared.push(folder);
  }
  // Solo cuentan las que tienen código: un `docs/requirements.txt` no parte el proyecto.
  const innermost = partFinder(declared);
  const withCode = new KeyMap<true>();
  const used: string[] = [];
  for (const { path } of modules) {
    const folder = innermost(path);
    if (!manifests.get(folder) || withCode.get(folder)) continue;
    withCode.set(folder, true);
    used.push(folder);
  }
  const partOf = partFinder(used.length > 1 ? used : codeFolders(modules));

  const parts = new KeyMap<Part>();
  const found: Part[] = [];
  const at = (path: string): Part => {
    const folder = partOf(path);
    let part = parts.get(folder);
    if (!part) {
      part = { folder, languages: new Set(), modules: 0, endpoints: 0, tables: 0 };
      parts.set(folder, part);
      found.push(part);
    }
    return part;
  };
  const partOfModule = modules.map(({ path, language }) => {
    const part = at(path);
    part.modules += 1;
    part.languages.add(language);
    return part;
  });
  for (const { at: source } of model.endpoints) {
    if (isInside(source.path)) at(source.path).endpoints += 1;
  }
  for (const { at: source } of model.entities) {
    if (isInside(source.path)) at(source.path).tables += 1;
  }

  const services = model.facts.docker.status === "found" ? model.facts.docker.items : [];
  const names = new KeyMap<true>();
  const docker: Box[] = [];
  for (const { value, sources } of services) {
    if (value.kind !== "service" || names.get(value.name)) continue;
    names.set(value.name, true);
    let path: string | null = null;
    for (const source of sources) if (path === null || source.path < path) path = source.path;
    const own = { id: `d:${value.name}`, label: value.name, rows: [], ref: null, folder: "" };
    const aside = { id: "docker", label: TEXTS.services };
    docker.push({ ...own, type: "service", path, aside });
  }

  // Solo si las partes no caben se agrupan, por la carpeta que las contiene.
  const isCrowded = found.length > MAX_DIAGRAM_NODES;
  const boxes: Box[] = found.map((part) => ({
    id: `p:${part.folder}`,
    label: part.folder || TEXTS.root,
    rows: rows(part),
    ref: null,
    type: "part",
    path: part.folder || null,
    folder: isCrowded ? folderOf(part.folder) : "",
  }));
  const boxOfPart = new Map(found.map((part, i) => [part, i]));

  // Cada import entre dos módulos cuenta una vez, y la línea entre dos partes los suma.
  const moduleIndexes = new KeyMap<number>();
  for (const [i, { id }] of modules.entries()) moduleIndexes.set(id, i);
  const moduleLines = new Lines();
  for (const { kind, from, targets, confidence } of model.relations) {
    const source = kind === "imports" ? moduleIndexes.get(from) : undefined;
    if (source === undefined) continue;
    for (const target of targets) {
      const to = target.kind === "module" ? moduleIndexes.get(target.id) : undefined;
      if (to === undefined) continue;
      moduleLines.add({ from: source, to, kind, confidence, inCycle: false, weight: 1 });
    }
  }
  const lines = new Lines();
  const boxOfModule = partOfModule.map((part) => boxOfPart.get(part) ?? -1);
  for (const line of moduleLines.all) {
    const from = boxOfModule[line.from] ?? -1;
    const to = boxOfModule[line.to] ?? -1;
    if (from !== to) lines.add({ ...line, from, to }, true);
  }

  // Sin `push(...docker)`: con cientos de miles de servicios desbordaría la pila.
  return assemble("architecture", boxes.concat(docker), lines.all, {
    groups: new Map(),
    root: "",
    closes: true,
  });
}
