// Lo que dicen los `.csproj` y `Directory.Build.props`: a qué proyecto pertenece cada archivo, qué
// paquetes usa y qué abre en todos sus archivos (R1, R4 y R20). Se leen como texto, a mano y con
// topes: ni entidades, ni archivos de fuera, ni nada de MSBuild que haya que calcular.
import type { FilePath } from "../../model/project";
import type { ImportResolution, OpenName, ProjectIndex, ProjectUnit } from "../types";

/** De un archivo de proyecto; más allá no se lee. */
const MAX_TEXT = 1_000_000;
const MAX_ITEMS = 2_000;
const MAX_NAME_PARTS = 64;
const MAX_VALUE = 300;
/** Carpetas hacia arriba. */
const MAX_DEPTH = 64;

interface Items {
  packages: string[];
  usings: OpenName[];
}

interface Projects {
  /** El `.csproj` de cada carpeta que tiene alguno. */
  files: Map<string, FilePath[]>;
  /** Los `Directory.Build.props`, por carpeta. */
  props: Map<string, FilePath>;
  units: Map<string, ProjectUnit & { packages: Set<string> }>;
  folders: Map<string, string>;
  items: Map<FilePath, Items>;
  /** Los nombres que, por su ruta, declaran los archivos generados. Se calcula al pedirlo. */
  generated?: Set<string>;
}

const known = new WeakMap<ProjectIndex, Projects>();

const folderOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

function projectsOf(index: ProjectIndex): Projects {
  let found = known.get(index);
  if (found) return found;
  found = {
    files: new Map(),
    props: new Map(),
    units: new Map(),
    folders: new Map(),
    items: new Map(),
  };
  for (const path of index.configPaths()) {
    const folder = folderOf(path);
    if (path.endsWith(".csproj")) {
      const same = found.files.get(folder);
      if (same) same.push(path);
      else found.files.set(folder, [path]);
    } else if (path.slice(folder ? folder.length + 1 : 0) === "Directory.Build.props") {
      found.props.set(folder, path);
    }
  }
  known.set(index, found);
  return found;
}

/** El texto sin sus comentarios. Una pasada con `indexOf`. */
function withoutComments(text: string): string {
  const parts: string[] = [];
  let from = 0;
  for (let open = text.indexOf("<!--"); open >= 0; open = text.indexOf("<!--", from)) {
    parts.push(text.slice(from, open));
    const close = text.indexOf("-->", open + 4);
    from = close < 0 ? text.length : close + 3;
  }
  parts.push(text.slice(from));
  return parts.join("");
}

/** El valor de un atributo dentro de una etiqueta ya recortada. */
function attribute(tag: string, name: string): string | null {
  for (let at = tag.indexOf(name); at >= 0; at = tag.indexOf(name, at + 1)) {
    if (!" \t\r\n".includes(tag.charAt(at - 1))) continue;
    let next = at + name.length;
    while (" \t\r\n".includes(tag.charAt(next)) && next < tag.length) next += 1;
    if (tag.charAt(next) !== "=") continue;
    next += 1;
    while (" \t\r\n".includes(tag.charAt(next)) && next < tag.length) next += 1;
    const quote = tag.charAt(next);
    if (quote !== '"' && quote !== "'") return null;
    const close = tag.indexOf(quote, next + 1);
    if (close < 0 || close - next - 1 > MAX_VALUE) return null;
    const value = tag.slice(next + 1, close);
    // Con entidades o propiedades habría que calcularlo.
    return value === "" || /[&$@%]/.test(value) ? null : value;
  }
  return null;
}

/** Las etiquetas `<name …>`, hasta su primer `>`. */
function tags(text: string, name: string): string[] {
  const found: string[] = [];
  const open = `<${name}`;
  for (let at = text.indexOf(open); at >= 0; ) {
    const close = text.indexOf(">", at);
    if (close < 0 || found.length >= MAX_ITEMS) break;
    if (" \t\r\n/>".includes(text.charAt(at + open.length))) found.push(text.slice(at, close));
    at = text.indexOf(open, close);
  }
  return found;
}

function itemsOf(projects: Projects, index: ProjectIndex, path: FilePath): Items {
  let found = projects.items.get(path);
  if (found) return found;
  const text = withoutComments((index.readConfig(path) ?? "").slice(0, MAX_TEXT));
  found = {
    packages: tags(text, "PackageReference").flatMap((tag) => attribute(tag, "Include") ?? []),
    usings: tags(text, "Using").flatMap((tag): OpenName[] => {
      const name = attribute(tag, "Include");
      if (name === null) return [];
      const isStatic = attribute(tag, "Static")?.toLowerCase() === "true";
      return [{ name, alias: attribute(tag, "Alias"), isStatic }];
    }),
  };
  projects.items.set(path, found);
  return found;
}

/** La carpeta del `.csproj` más cercano; vacía si no hay ninguno. */
function folderFor(projects: Projects, path: FilePath): string {
  const start = folderOf(path);
  let found = projects.folders.get(start);
  if (found !== undefined) return found;
  let folder = start;
  for (let depth = 0; depth < MAX_DEPTH && folder !== "" && !projects.files.has(folder); ) {
    folder = folderOf(folder);
    depth += 1;
  }
  found = projects.files.has(folder) ? folder : "";
  projects.folders.set(start, found);
  return found;
}

function unitFor(projects: Projects, index: ProjectIndex, folder: string) {
  let found = projects.units.get(folder);
  if (found) return found;
  const sources = [...(projects.files.get(folder) ?? [])];
  // El `Directory.Build.props` más cercano por encima.
  let at = folder;
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    const props = projects.props.get(at);
    if (props) sources.push(props);
    if (props || at === "") break;
    at = folderOf(at);
  }
  const packages = new Set<string>();
  const opens: OpenName[] = [];
  for (const source of sources) {
    const items = itemsOf(projects, index, source);
    for (const name of items.packages) packages.add(name);
    for (const open of items.usings) opens.push(open);
  }
  found = { folder, packages, opens };
  projects.units.set(folder, found);
  return found;
}

export function unitOf(path: FilePath, index: ProjectIndex): ProjectUnit {
  const projects = projectsOf(index);
  return unitFor(projects, index, folderFor(projects, path));
}

const isWithin = (name: string, root: string): boolean =>
  name === root || (name.startsWith(root) && name.charAt(root.length) === ".");

/** De un archivo generado, el nombre del tipo que suele declarar va delante de esto. */
const GENERATED = [".designer.cs", ".g.cs", ".generated.cs"];

/** Un nombre de carpeta, como lo escribe .NET en un espacio de nombres. */
const identifier = (name: string): string =>
  name.replace(/[^\p{L}\p{M}\p{N}_.]/gu, "_").replace(/^(?=\p{N})/u, "_");

/** El espacio de nombres raíz de un proyecto, o `null` si habría que calcularlo. */
function rootNamespace(index: ProjectIndex, path: FilePath): string | null {
  const text = withoutComments((index.readConfig(path) ?? "").slice(0, MAX_TEXT));
  const open = "<RootNamespace>";
  const at = text.indexOf(open);
  if (at < 0) {
    return path.slice(path.lastIndexOf("/") + 1, -".csproj".length).replaceAll(" ", "_");
  }
  const close = text.indexOf("<", at + open.length);
  const value = close < 0 ? "" : text.slice(at + open.length, close).trim();
  return value === "" || value.length > MAX_VALUE || /[&$@%]/.test(value) ? null : value;
}

/**
 * Los archivos generados no se leen, así que lo que declaran se saca de dónde están, como lo nombra
 * .NET: la raíz del proyecto más las carpetas. Solo sirve para no llamar paquete a algo propio.
 */
function generatedNames(projects: Projects, index: ProjectIndex): Set<string> {
  if (projects.generated) return projects.generated;
  const names = new Set<string>();
  const roots = new Map<FilePath, string | null>();
  const spaces = new Map<string, string[]>();
  let seen = 0;
  for (const path of index.paths()) {
    const lower = path.toLowerCase();
    const suffix = GENERATED.find((end) => lower.endsWith(end));
    if (!suffix) continue;
    seen += 1;
    if (seen > MAX_ITEMS) break;
    const project = folderFor(projects, path);
    const folder = folderOf(path);
    let own = spaces.get(folder);
    if (!own) {
      own = [];
      const inside = folder.slice(project ? project.length + 1 : 0);
      const parts = inside === "" ? [] : inside.split("/").slice(0, MAX_NAME_PARTS);
      for (const file of projects.files.get(project) ?? []) {
        let root = roots.get(file);
        if (root === undefined) {
          root = rootNamespace(index, file);
          roots.set(file, root);
        }
        if (root === null) continue;
        // También los que lo contienen, desde la raíz.
        let space = root;
        names.add(space);
        for (const part of parts) {
          space += `.${identifier(part)}`;
          names.add(space);
        }
        own.push(space);
      }
      spaces.set(folder, own);
    }
    const type = path.slice(path.lastIndexOf("/") + 1, -suffix.length);
    for (const space of own) names.add(`${space}.${type}`);
  }
  projects.generated = names;
  return names;
}

/**
 * Lo que un `using` trae de fuera. Un espacio de nombres del proyecto no lleva a ningún archivo por
 * sí solo: las relaciones salen de los tipos que se nombran (R3). Si lo abierto es un tipo de uno
 * (`using static`, un alias), lo sabe el enlazador, que conoce los tipos.
 */
export function resolveImport(
  specifier: string,
  from: FilePath,
  index: ProjectIndex,
): ImportResolution {
  if (index.modulesIn(specifier).length > 0) {
    return { kind: "modules", ids: [] };
  }
  if (isWithin(specifier, "System")) return { kind: "external", packageName: null };
  const projects = projectsOf(index);
  if (generatedNames(projects, index).has(specifier)) return { kind: "modules", ids: [] };
  const { packages } = unitFor(projects, index, folderFor(projects, from));
  // Se prueban sus comienzos, del más largo al más corto, y no cada paquete: el coste es el del
  // nombre, que es lo que el enlazador ya gasta en `Steps` al pedirlo.
  let name = specifier;
  for (let part = 0; part < MAX_NAME_PARTS && name !== ""; part += 1) {
    if (packages.has(name)) return { kind: "external", packageName: name };
    name = name.slice(0, Math.max(name.lastIndexOf("."), 0));
  }
  return { kind: "external", packageName: null };
}
