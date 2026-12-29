// El proyecto extraído, preparado para buscar por nombre. Todo en `Map`: un símbolo puede llamarse
// `__proto__`.

import type {
  ExtractedSymbol,
  FileExtraction,
  HasHeirs,
  HasUnits,
  ImportResolution,
  LanguageAdapter,
  ProjectIndex,
  RawImport,
} from "../adapters/types";
import type {
  ExportEntry,
  FilePath,
  LanguageId,
  ModuleId,
  SymbolId,
  SymbolKind,
} from "../model/project";
import type { Steps } from "./steps";

/**
 * Los símbolos de un mismo sitio que se llaman igual: sobrecargas, interfaces que se suman, o un
 * tipo y un valor. Sus miembros van juntos.
 */
export interface Group {
  symbols: ExtractedSymbol[];
  /** Qué hay entre ellos. Puede haber miles, y mirarlos en cada llamada sería cuadrático. */
  isNamespace: boolean;
  /** Un tipo, algo que hereda, un método, o algo que no es ni método ni constructor. */
  isType: boolean;
  isClass: boolean;
  hasMethod: boolean;
  hasOther: boolean;
  /** Una constante o un campo: guarda algo que no se sabe qué es. */
  isHolder: boolean;
  /** Se ven desde la clase misma, `A.f()`, y desde un objeto suyo, `this.f()`. */
  hasStatic: boolean;
  hasInstance: boolean;
  parent: Group | null;
  members: Map<string, Group>;
  /** De qué clases o interfaces hereda, en cuanto se sabe. */
  bases: Set<Group>;
  /** Cuántas bases conocidas van antes de la primera que no se sabe cuál es. */
  unknownBaseAt: number | null;
  /** Alguna de esas puede traerle verbos a una vista. */
  mayBringVerbs: boolean;
  /** El único archivo desde el que se ve, si no se ve desde todos. */
  only: ModuleId | null;
}

export interface ImportBinding {
  specifier: string;
  imported: string;
  local: string;
  submodule?: string;
}

/** Un tipo de primer nivel de un lenguaje que los ve por su espacio de nombres. */
export interface SpacedType {
  group: Group;
  space: string;
  /** El proyecto del que es. */
  unit: string;
  arity: number;
  isPartial: boolean;
  only: ModuleId | null;
}

/** Un nombre más largo no se indexa: un `Map` con claves enormes es cuadrático en V8. */
const MAX_TYPE_NAME = 1_000;

const TYPES: ReadonlySet<SymbolKind> = new Set([
  "class",
  "interface",
  "struct",
  "record",
  "enum",
  "delegate",
]);
export const isType = (symbol: ExtractedSymbol): boolean => TYPES.has(symbol.kind);

export interface ModuleTable {
  /** El proyecto al que pertenece, si su lenguaje los tiene. */
  unit: string;
  /** El espacio de nombres de cada tipo de primer nivel. */
  spaces: Map<SymbolId, string>;
  /** Los de primer nivel que solo se ven en este archivo. */
  locals: Set<SymbolId>;
  extraction: FileExtraction;
  id: ModuleId;
  path: FilePath;
  /** Lo de primer nivel. */
  names: Map<string, Group>;
  /** Por el nombre de dentro. */
  imports: Map<string, ImportBinding[]>;
  /** Lo que se reexporta, por el nombre de fuera y de dónde viene. */
  reexports: Map<string, Map<string, ImportBinding>>;
  exports: Map<string, ExportEntry[]>;
  resolutions: Map<string, ImportResolution>;
  /** Adónde llevan sus `export *`, en cuanto alguien pregunta. */
  stars: Stars | null;
  /** Adónde llevan sus imports con `local: "*"`, de los que se lo lleva todo. */
  taken: Stars | null;
  /** Lo ya contestado por `declares`: hay archivos con miles de imports del mismo nombre. */
  declared: Map<string, boolean>;
}

interface Stars {
  modules: ModuleTable[];
  packages: (string | null)[];
  /** Alguno no lleva a nada analizado: podría traer cualquier nombre. */
  incomplete: boolean;
}

const EXHAUSTED: ImportResolution = { kind: "exhausted" };
/** Buscar un archivo prueba una docena de nombres, y cuesta más cuanto más largos son. */
const RESOLVE_COST = 50;
/** Más allá, un texto no es una ruta y no se busca. */
const MAX_SPECIFIER = 1024;

const CLASSES: ReadonlySet<SymbolKind> = new Set(["class", "interface", "struct", "record"]);
export const isClassLike = (symbol: ExtractedSymbol): boolean => CLASSES.has(symbol.kind);
/** Las que heredan y tienen métodos: hay lenguajes en los que un `enum` es una clase más. */
export const isClass = (symbol: ExtractedSymbol): boolean =>
  isClassLike(symbol) || symbol.kind === "enum";

export const canInherit = (group: Group): boolean => group.isClass;

const HOLDERS: ReadonlySet<SymbolKind> = new Set(["constant", "variable", "field", "property"]);

/** `localeCompare` depende del idioma del navegador. */
export const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

type Adapter = Pick<LanguageAdapter, "id" | "resolveImport"> & HasUnits & HasHeirs;

/** Los privados de cada clase, por nombre. De varias sobrecargas, la primera. */
interface Hidden {
  byOwner: Map<Group, Map<string, ExtractedSymbol[]>>;
  /** Los nombres que tiene alguno: sin estar, no hay nada que buscar. */
  names: Set<string>;
  /** Los que ya están. Uno `static` y otro que no lo es son dos. */
  seen: { static: Set<Group>; own: Set<Group> };
}

const hidden = (): Hidden => ({
  byOwner: new Map(),
  names: new Set(),
  seen: { static: new Set(), own: new Set() },
});

export class Tables {
  /** Por ruta: el resultado no depende del orden de llegada. */
  readonly modules: ModuleTable[];
  /**
   * Los métodos, por quién resuelve sus imports: TypeScript y JavaScript se llaman entre sí; otro
   * lenguaje, no. Las sobrecargas cuentan como uno.
   */
  private readonly methods = new Map<unknown, Map<string, ExtractedSymbol[]>>();
  /** Los de lo que solo se ve en su archivo, por archivo: no entran en los de todos. */
  private readonly localMethods = new Map<ModuleId, Map<string, ExtractedSymbol[]>>();
  /** Los que solo se ven dentro de su clase, y de esos, los que además ven las que heredan. */
  private readonly closed = hidden();
  private readonly inherited = hidden();
  private readonly heirs = new Set<SymbolId>();
  /** Algún import se ha quedado sin resolver porque se agotó el tope, el de aquí o el del adaptador. */
  cutShort = false;
  /** Los que ya están en `methods`. Uno `static` y otro que no lo es son dos. */
  private readonly staticMethods = new Set<Group>();
  private readonly ownMethods = new Set<Group>();
  private readonly byId = new Map<ModuleId, ModuleTable>();
  private readonly groups = new Map<SymbolId, Group>();
  private readonly symbols = new Map<SymbolId, ExtractedSymbol>();
  private readonly order = new Map<SymbolId, number>();
  /** Los tipos de primer nivel por su nombre, para buscarlos sin recorrer los archivos. */
  readonly types = new Map<string, SpacedType[]>();
  /** Los espacios de nombres declarados y los que los contienen. */
  readonly spaces = new Set<string>();
  private readonly partials = new Map<string, SpacedType>();
  private readonly adapters: Map<LanguageId, Adapter>;
  readonly index: ProjectIndex;
  private readonly steps: Steps;

  constructor(
    extractions: readonly FileExtraction[],
    adapters: readonly Adapter[],
    files: readonly FilePath[],
    configs: ReadonlyMap<FilePath, string>,
    steps: Steps,
  ) {
    this.steps = steps;
    this.adapters = new Map(adapters.map((adapter) => [adapter.id, adapter]));
    const known = new Set(files);
    const analyzed = new Set(extractions.map(({ module }) => module.path));
    const configPaths = [...configs.keys()].sort(compare);
    const namespaces = new Map<string, ModuleId[]>();
    this.index = {
      has: (path) => known.has(path),
      paths: () => files,
      isAnalyzed: (path) => analyzed.has(path),
      configPaths: () => configPaths,
      readConfig: (path) => configs.get(path) ?? null,
      modulesIn: (namespace) => namespaces.get(namespace) ?? [],
    };
    this.modules = [...extractions]
      .sort((a, b) => compare(a.module.path, b.module.path))
      .map((extraction) => this.table(extraction));
    for (const { id, extraction } of this.modules) {
      if (extraction.module.namespace !== null) push(namespaces, extraction.module.namespace, id);
      for (const space of extraction.scoped?.declared ?? []) {
        // También los de paso: `using App;` es del proyecto aunque solo haya `App.Models`.
        for (let at = space; at !== "" && !this.spaces.has(at); ) {
          this.spaces.add(at);
          if (at !== extraction.module.namespace) push(namespaces, at, id);
          at = at.slice(0, Math.max(at.lastIndexOf("."), 0));
        }
      }
    }
  }

  private table(extraction: FileExtraction): ModuleTable {
    const { id, path, exports } = extraction.module;
    const adapter = this.adapters.get(extraction.module.language);
    const table: ModuleTable = {
      unit: extraction.scoped ? (adapter?.unitOf?.(path, this.index).folder ?? "") : "",
      spaces: new Map(
        (extraction.scoped?.spaces ?? []).map(({ symbol, space }) => [symbol, space]),
      ),
      locals: new Set(
        (extraction.scoped?.spaces ?? []).flatMap(({ symbol, isLocal }) => (isLocal ? symbol : [])),
      ),
      extraction,
      id,
      path,
      names: new Map(),
      imports: new Map(),
      reexports: new Map(),
      exports: new Map(),
      resolutions: new Map(),
      stars: null,
      taken: null,
      declared: new Map(),
    };
    // Los padres vienen antes que sus hijos.
    for (const symbol of extraction.symbols) this.addSymbol(table, symbol);
    for (const entry of exports) push(table.exports, entry.name, entry);
    for (const { kind, specifier, names } of extraction.imports) {
      for (const { imported, local, submodule } of names) {
        const binding = {
          specifier,
          imported,
          local,
          ...(submodule !== undefined && { submodule }),
        };
        if (kind !== "reexport") {
          push(table.imports, local, binding);
          continue;
        }
        const same = table.reexports.get(local);
        if (!same) table.reexports.set(local, new Map([[specifier, binding]]));
        else if (!same.has(specifier)) same.set(specifier, binding);
      }
    }
    this.byId.set(id, table);
    return table;
  }

  /** Los métodos de todo el proyecto que puede estar llamando un archivo de ese lenguaje. */
  methodsFor(language: LanguageId): Map<string, ExtractedSymbol[]> {
    const key = this.adapters.get(language)?.resolveImport ?? language;
    let found = this.methods.get(key);
    if (!found) {
      found = new Map();
      this.methods.set(key, found);
    }
    return found;
  }

  /** Los métodos de ese nombre que solo se ven desde ese archivo. */
  localMethodsFor(id: ModuleId, name: string): readonly ExtractedSymbol[] {
    return this.localMethods.get(id)?.get(name) ?? [];
  }

  private addSymbol(table: ModuleTable, symbol: ExtractedSymbol): void {
    const parent = symbol.parentId === null ? null : (this.groups.get(symbol.parentId) ?? null);
    const siblings = parent ? parent.members : table.names;
    const only = parent ? parent.only : table.locals.has(symbol.id) ? table.id : null;
    let key = symbol.name;
    let spaced: Omit<SpacedType, "group"> | null = null;
    if (!parent && table.extraction.scoped) {
      // Con su espacio de nombres y sus argumentos genéricos, dos tipos no se mezclan.
      const space = table.spaces.get(symbol.id) ?? "";
      const arity = symbol.typeParameters.length;
      key = isType(symbol) ? `${space} ${arity} ${symbol.name}` : symbol.name;
      if (isType(symbol) && symbol.name.length <= MAX_TYPE_NAME) {
        const isPartial = symbol.modifiers.includes("partial");
        spaced = { space, unit: table.unit, arity, isPartial, only };
      }
    }
    // Lo de un solo archivo no se junta con lo de otro que se llame igual.
    const part = spaced && `${spaced.unit} ${only ?? ""} ${key}`;
    const merged = spaced?.isPartial ? this.partials.get(part as string) : undefined;
    // Un `partial` es un solo tipo, esté en los archivos que esté.
    let group = merged?.group ?? siblings.get(key);
    if (merged && group) siblings.set(key, group);
    if (!group) {
      group = {
        symbols: [],
        isNamespace: false,
        isType: false,
        isClass: false,
        hasMethod: false,
        hasOther: false,
        isHolder: false,
        hasStatic: false,
        hasInstance: false,
        parent,
        members: new Map(),
        bases: new Set(),
        unknownBaseAt: null,
        mayBringVerbs: false,
        only,
      };
      siblings.set(key, group);
      if (spaced) {
        const type = { ...spaced, group };
        const same = this.types.get(symbol.name);
        if (same) same.push(type);
        else this.types.set(symbol.name, [type]);
        if (type.isPartial) this.partials.set(part as string, type);
      }
    }
    if (this.isSeenFrom(symbol, "static")) group.hasStatic = true;
    if (this.isSeenFrom(symbol, "instance")) group.hasInstance = true;
    if (symbol.kind === "method" && parent && this.isClosed(table, symbol, parent)) {
      this.hide(this.closed, parent, group, symbol);
      if (this.adapters.get(table.extraction.module.language)?.isSeenByHeirs?.(symbol)) {
        this.heirs.add(symbol.id);
        this.hide(this.inherited, parent, group, symbol);
      }
    } else if (symbol.kind === "method") {
      const first = symbol.modifiers.includes("static") ? this.staticMethods : this.ownMethods;
      if (!first.has(group)) {
        let methods = group.only ? this.localMethods.get(group.only) : null;
        if (methods === undefined) {
          methods = new Map();
          this.localMethods.set(group.only as ModuleId, methods);
        }
        push(methods ?? this.methodsFor(symbol.language), symbol.name, symbol);
      }
      first.add(group);
    }
    group.symbols.push(symbol);
    group.isNamespace ||= symbol.kind === "namespace";
    group.isType ||= isType(symbol);
    group.isClass ||= isClass(symbol);
    group.hasMethod ||= symbol.kind === "method";
    group.hasOther ||= symbol.kind !== "method" && symbol.kind !== "constructor";
    group.isHolder ||= HOLDERS.has(symbol.kind);
    this.groups.set(symbol.id, group);
    this.symbols.set(symbol.id, symbol);
    this.order.set(symbol.id, this.order.size);
  }

  /**
   * ¿Solo se puede llamar desde dentro de su clase? En un módulo abierto, lo privado es un
   * convenio y se llama desde donde sea.
   */
  private isClosed(table: ModuleTable, symbol: ExtractedSymbol, parent: Group): boolean {
    return symbol.visibility === "private" && parent.isClass && !table.extraction.open;
  }

  private hide(into: Hidden, owner: Group, group: Group, symbol: ExtractedSymbol): void {
    const seen = symbol.modifiers.includes("static") ? into.seen.static : into.seen.own;
    if (seen.has(group)) return;
    seen.add(group);
    let byName = into.byOwner.get(owner);
    if (!byName) {
      byName = new Map();
      into.byOwner.set(owner, byName);
    }
    push(byName, symbol.name, symbol);
    into.names.add(symbol.name);
  }

  /**
   * Las clases que ven los privados de otras desde `from`: las que lo contienen y, con
   * `withBases`, aquellas de las que heredan.
   */
  private *around(from: SymbolId | ModuleId, withBases: boolean) {
    const seen = new Set<Group>();
    for (let group = this.groupOf(from); group; group = group.parent) {
      this.steps.spend();
      if (!group.isClass) continue;
      yield { owner: group, isHeir: false };
      const pending = withBases ? [...group.bases] : [];
      for (let base = pending.pop(); base; base = pending.pop()) {
        if (seen.has(base)) continue;
        seen.add(base);
        if (!this.steps.spend(1 + base.bases.size)) return;
        yield { owner: base, isHeir: true };
        for (const above of base.bases) pending.push(above);
      }
    }
  }

  /** Los privados de ese nombre que se pueden llamar desde `from`, hasta pasar de `most`. */
  hiddenMethodsFor(from: SymbolId | ModuleId, name: string, most: number): ExtractedSymbol[] {
    const found: ExtractedSymbol[] = [];
    if (!this.closed.names.has(name)) return found;
    for (const { owner, isHeir } of this.around(from, this.inherited.names.has(name))) {
      const { byOwner } = isHeir ? this.inherited : this.closed;
      for (const symbol of byOwner.get(owner)?.get(name) ?? []) found.push(symbol);
      if (found.length > most) break;
    }
    return found;
  }

  /** ¿Se puede llamar desde `from`? Solo un método privado puede que no. */
  isCallableFrom(symbol: ExtractedSymbol, from: SymbolId | ModuleId): boolean {
    const table = this.byId.get(symbol.moduleId);
    const parent = symbol.parentId === null ? undefined : this.groups.get(symbol.parentId);
    if (symbol.kind !== "method" || !table || !parent) return true;
    if (!this.isClosed(table, symbol, parent)) return true;
    const isHeirs = this.heirs.has(symbol.id);
    for (const { owner, isHeir } of this.around(from, isHeirs)) {
      if (owner === parent && (!isHeir || isHeirs)) return true;
    }
    return false;
  }

  /** ¿Son sobrecargas de un mismo método? */
  isSameMethod(a: ExtractedSymbol, b: ExtractedSymbol): boolean {
    return (
      this.groups.get(a.id) === this.groups.get(b.id) &&
      a.modifiers.includes("static") === b.modifiers.includes("static")
    );
  }

  /**
   * ¿Declara el módulo ese nombre? Pedírselo a sí mismo como submódulo no es declararlo.
   */
  declares(table: ModuleTable, name: string): boolean {
    let found = table.declared.get(name);
    if (found === undefined) {
      found =
        table.names.has(name) ||
        (table.imports.get(name)?.some(({ specifier, submodule }) => {
          if (submodule === undefined) return true;
          const [first] = this.analyzed(this.resolve(table, specifier));
          return first !== table;
        }) ??
          false);
      table.declared.set(name, found);
    }
    return found;
  }

  /** El especificador al que lleva de verdad un nombre que puede ser un submódulo. */
  targetOf(table: ModuleTable, { specifier, imported, submodule }: ImportBinding): string {
    if (submodule === undefined) return specifier;
    const resolution = this.resolve(table, specifier);
    if (resolution?.kind !== "modules") return specifier;
    if (this.analyzed(resolution).some((target) => this.declares(target, imported))) {
      return specifier;
    }
    if (this.resolve(table, submodule)?.kind === "modules") return submodule;
    // De una carpeta sin archivo no se puede importar nada más: lo que falta es el submódulo.
    return resolution.ids.length === 0 ? submodule : specifier;
  }

  /** Lo que dice el adaptador del proyecto de un archivo. */
  unitOf(language: LanguageId, path: FilePath) {
    return this.adapters.get(language)?.unitOf?.(path, this.index) ?? null;
  }

  module(id: ModuleId): ModuleTable | null {
    return this.byId.get(id) ?? null;
  }

  groupOf(id: SymbolId | ModuleId): Group | null {
    return this.groups.get(id) ?? null;
  }

  symbol(id: SymbolId | null): ExtractedSymbol | null {
    return (id !== null && this.symbols.get(id)) || null;
  }

  /** Solo los miembros de una clase se reparten entre la clase y sus objetos. */
  isSeenFrom(symbol: ExtractedSymbol, side: "static" | "instance"): boolean {
    const parent = this.symbol(symbol.parentId);
    if (!parent || !isClassLike(parent)) return true;
    return symbol.modifiers.includes("static") === (side === "static");
  }

  /** Por archivo y posición. */
  compareSymbols = (a: SymbolId, b: SymbolId): number =>
    (this.order.get(a) ?? 0) - (this.order.get(b) ?? 0);

  /** A qué apunta un import de un módulo. `null` si nadie sabe resolver los de su lenguaje. */
  resolve(table: ModuleTable, specifier: RawImport["specifier"]): ImportResolution | null {
    const known = table.resolutions.get(specifier);
    if (known) return known;
    const adapter = this.adapters.get(table.extraction.module.language);
    if (!adapter) return null;
    const length = table.path.length + Math.min(specifier.length, MAX_SPECIFIER);
    const found = this.steps.spend(RESOLVE_COST + length)
      ? adapter.resolveImport(specifier, table.path, this.index)
      : EXHAUSTED;
    if (found.kind === "exhausted") this.cutShort = true;
    table.resolutions.set(specifier, found);
    return found;
  }

  /** Los módulos y los paquetes de los `export *` de un módulo, sin repetir. */
  starsOf(table: ModuleTable): Stars {
    table.stars ??= this.gather(
      table,
      (table.exports.get("*") ?? []).map(({ from }) => from),
    );
    return table.stars;
  }

  /** Los de sus imports con `local: "*"`. */
  takenBy(table: ModuleTable): Stars {
    table.taken ??= this.gather(
      table,
      (table.imports.get("*") ?? []).map(({ specifier }) => specifier),
    );
    return table.taken;
  }

  private gather(table: ModuleTable, froms: readonly (string | null)[]): Stars {
    const modules = new Set<ModuleTable>();
    const packages = new Set<string | null>();
    let incomplete = false;
    for (const from of froms) {
      const resolution = from === null ? null : this.resolve(table, from);
      if (resolution?.kind === "external") {
        packages.add(resolution.packageName);
        continue;
      }
      const found = this.analyzed(resolution);
      if (resolution?.kind !== "modules" || found.length < resolution.ids.length) {
        incomplete = true;
      }
      for (const target of found) modules.add(target);
    }
    return { modules: [...modules], packages: [...packages], incomplete };
  }

  /** Los módulos analizados a los que apunta. Uno que falló o no se analiza no está. */
  analyzed(resolution: ImportResolution | null): ModuleTable[] {
    if (resolution?.kind !== "modules") return [];
    return resolution.ids.flatMap((id) => this.byId.get(id) ?? []);
  }
}
