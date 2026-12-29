/**
 * Lo que la referencia consulta de un proyecto: `buildReference` una sola vez y los índices para
 * encontrar cada cosa. Sin React y sin recursión: los datos pueden traer miles de niveles.
 */
import type {
  FailReason,
  LanguageId,
  MarkdownSection,
  ProjectModel,
  Reference,
  ReferenceCalls,
  ReferenceEndpoint,
  ReferenceLink,
  ReferenceModule,
  ReferenceSymbol,
  Relation,
  StoredProject,
  SymbolNode,
} from "@glosa/engine";
import { shownDeclarations } from "@glosa/engine";

export interface SymbolEntry {
  symbol: ReferenceSymbol;
  module: ReferenceModule;
  parent: SymbolEntry | null;
}

export interface IndexFile {
  path: string;
  name: string;
  /** `null`: el archivo falló y no hay módulo. */
  module: ReferenceModule | null;
  symbols: number;
  failure: FailReason | null;
  /** El del archivo que ha fallado; en los demás, `null`. */
  language: LanguageId | null;
}

export interface Folder {
  /** Vacía en la raíz. */
  path: string;
  name: string;
  folders: Folder[];
  files: IndexFile[];
}

export interface ReferenceData {
  model: ProjectModel;
  sources: ReadonlyMap<string, string>;
  files: ReadonlyMap<string, IndexFile>;
  /** Todos, por ruta. */
  ordered: readonly IndexFile[];
  tree: Folder;
  symbols: ReadonlyMap<string, SymbolEntry>;
  /** De nombre (o nombre completo) a las entradas que lo llevan. */
  names: ReadonlyMap<string, ReadonlySet<SymbolEntry>>;
  relations: ReadonlyMap<string, readonly Relation[]>;
  endpoints: readonly (ReferenceEndpoint & { path: string })[];
  partial: ReadonlySet<string>;
  /** El Markdown de un módulo o de un símbolo, como va en el zip; `null`, el zip no lo lleva. */
  section: (section: MarkdownSection) => string | null;
}

/** La primera de las que se enseñan: una sobrecarga privada no decide, si hay otra que no lo es. */
export const firstOf = (symbol: ReferenceSymbol) =>
  shownDeclarations(symbol.declarations)[0] as SymbolNode;

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function buildFolders(files: readonly IndexFile[]): Folder {
  const root: Folder = { path: "", name: "", folders: [], files: [] };
  const folders = new Map<string, Folder>([["", root]]);
  for (const file of files) {
    let at = folders.get(folderOf(file.path));
    if (!at) {
      let parent = root;
      let path = "";
      for (const part of folderOf(file.path).split("/")) {
        path = path ? `${path}/${part}` : part;
        let folder = folders.get(path);
        if (!folder) {
          folder = { path, name: part, folders: [], files: [] };
          folders.set(path, folder);
          parent.folders.push(folder);
        }
        parent = folder;
      }
      at = parent;
    }
    at.files.push(file);
  }
  return root;
}

/** Sin repetir destino, y lo seguro gana a lo posible. */
function joinCalls(own: ReferenceCalls, more: ReferenceCalls): ReferenceCalls {
  const key = (link: ReferenceLink) => (link.kind === "external" ? link.name : link.id);
  const seen = new Set<string>();
  const unseen = (link: ReferenceLink) => !seen.has(key(link)) && Boolean(seen.add(key(link)));
  return {
    exact: [...own.exact, ...more.exact].filter(unseen),
    possible: [...own.possible, ...more.possible].filter(unseen),
  };
}

/**
 * Quién la llama. Las de `new C()` se apuntan en la clase: su constructor también las enseña. Sin
 * cambiar la referencia, que es de la que se copia.
 */
export function callersOf({ symbol, parent }: SymbolEntry): ReferenceCalls {
  return parent && firstOf(symbol).kind === "constructor"
    ? joinCalls(symbol.calledBy, parent.symbol.calledBy)
    : symbol.calledBy;
}

export function indexReference(
  project: StoredProject,
  reference: Reference,
  section: ReferenceData["section"] = () => null,
): ReferenceData {
  const { model } = project;
  const files = new Map<string, IndexFile>();
  const symbols = new Map<string, SymbolEntry>();
  const names = new Map<string, Set<SymbolEntry>>();
  const endpoints: (ReferenceEndpoint & { path: string })[] = [];
  const named = (name: string, entry: SymbolEntry) => {
    const set = names.get(name);
    if (set) set.add(entry);
    else names.set(name, new Set([entry]));
  };

  for (const module of reference.modules) {
    const { path } = module;
    files.set(path, {
      path,
      name: nameOf(path),
      module,
      symbols: 0,
      failure: null,
      language: null,
    });
    for (const endpoint of module.endpoints) endpoints.push({ ...endpoint, path });
    const pending: SymbolEntry[] = module.symbols.map((symbol) => ({
      symbol,
      module,
      parent: null,
    }));
    for (let at = 0; at < pending.length; at += 1) {
      const entry = pending[at] as SymbolEntry;
      for (const declaration of entry.symbol.declarations) {
        symbols.set(declaration.id, entry);
        named(declaration.name, entry);
        if (declaration.qualifiedName !== declaration.name) {
          named(declaration.qualifiedName, entry);
        }
      }
      for (const symbol of entry.symbol.children) pending.push({ symbol, module, parent: entry });
    }
    // Las sobrecargas son un solo símbolo.
    (files.get(path) as IndexFile).symbols = pending.length;
  }

  const partial = new Set<string>();
  for (const { path, status, language } of model.files) {
    if (status.kind === "partial") partial.add(path);
    if (status.kind !== "failed") continue;
    const file = files.get(path);
    if (file) Object.assign(file, { failure: status.reason, language });
    else {
      files.set(path, {
        path,
        name: nameOf(path),
        module: null,
        symbols: 0,
        failure: status.reason,
        language,
      });
    }
  }
  for (const { code, at } of model.diagnostics) {
    if (code === "syntax-error" && at) partial.add(at.path);
  }

  const relations = new Map<string, Relation[]>();
  for (const relation of model.relations) {
    if (relation.kind !== "calls" && relation.kind !== "instantiates") continue;
    const list = relations.get(relation.from);
    if (list) list.push(relation);
    else relations.set(relation.from, [relation]);
  }

  const ordered = [...files.values()].sort((a, b) => compare(a.path, b.path));
  return {
    model,
    sources: new Map(project.sources),
    files,
    ordered,
    tree: buildFolders(ordered),
    symbols,
    names,
    relations,
    endpoints,
    partial,
    section,
  };
}

const cache = new WeakMap<StoredProject, Promise<ReferenceData>>();
const ready = new WeakMap<StoredProject, ReferenceData>();

export const readyReference = (project: StoredProject) => ready.get(project) ?? null;

/** El motor se descarga al usarlo, como al leer una carpeta. Una vez por proyecto. */
export function loadReference(project: StoredProject): Promise<ReferenceData> {
  let data = cache.get(project);
  if (!data) {
    // Cada paso en su tarea: la página atiende entre uno y otro, y ninguno se suma al de recibir
    // el resultado del análisis.
    const later = () => new Promise((resolve) => setTimeout(resolve));
    data = import("@glosa/engine").then(async ({ buildReference, createSectionRenderer }) => {
      await later();
      const reference = buildReference(project.model);
      await later();
      // Los enlaces se preparan la primera vez que se copia algo.
      const section = createSectionRenderer(project.model, reference);
      const built = indexReference(project, reference, section);
      ready.set(project, built);
      return built;
    });
    cache.set(project, data);
    // Si falla la descarga, se puede reintentar.
    data.catch(() => cache.delete(project));
  }
  return data;
}

const privateOnly = (symbol: ReferenceSymbol) =>
  symbol.declarations.every(
    ({ visibility, parentId }) => visibility === "private" && parentId !== null,
  );

/**
 * La regla del zip, sin preparar sus páginas: un miembro privado no sale, ni lo que cuelga de él.
 * Una prueba la compara con lo que dice el motor.
 */
export function isExported(entry: SymbolEntry): boolean {
  for (let at: SymbolEntry | null = entry; at; at = at.parent) {
    if (privateOnly(at.symbol)) return false;
  }
  return true;
}

/** El único símbolo que se llama así, o nada. */
export function uniqueSymbol(data: ReferenceData, name: string): SymbolEntry | null {
  const found = data.names.get(name);
  return found?.size === 1 ? (found.values().next().value as SymbolEntry) : null;
}

/** La dirección de unas líneas en GitHub; `null` si el proyecto no viene de allí. */
export function githubUrl(
  { origin }: ProjectModel,
  path: string,
  start?: number,
  end?: number,
): string | null {
  if (origin.kind !== "github") return null;
  const encode = (text: string) => text.split("/").map(encodeURIComponent).join("/");
  const { owner, repo, ref } = origin;
  const base = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const anchor = start === undefined ? "" : `#L${start}${end && end > start ? `-L${end}` : ""}`;
  return `${base}/blob/${encode(ref)}/${encode(path)}${anchor}`;
}
