// A qué lleva un nombre en los lenguajes que ven los tipos por su espacio de nombres (R1 a R12 de la
// 3.4). Todo (tipos, bases, llamadas, constantes y relaciones) pregunta aquí qué es un nombre y si
// es seguro. No conoce ningún lenguaje. Nada es recursivo sin tope: la herencia puede ser un círculo.

import type {
  ExtractedSymbol,
  OpenName,
  RawReference,
  ScopedOpen,
  TypeRef,
} from "../adapters/types";
import type { ModuleId, SymbolId } from "../model/project";
import type { Names } from "./names";
import type { Outcome, References } from "./references";
import type { Steps } from "./steps";
import { type Group, isType, type ModuleTable, type SpacedType, type Tables } from "./tables";

/** Espacios de nombres y tipos unos dentro de otros. */
const MAX_DEPTH = 32;
const MAX_PARTS = 64;
/** Con más destinos, una llamada no dice cuál. */
const MAX_CANDIDATES = 10;
/**
 * De un grupo se guardan los primeros que valen, por orden: con uno más del tope ya se sabe que son
 * demasiados, y copiar miles en cada llamada sería cuadrático.
 */
const KEPT = MAX_CANDIDATES + 2;
/** Partes de un tipo a las que se enlaza quien lo nombra. */
const MAX_PART_FILES = 16;
/**
 * Tipos con el mismo nombre completo que no se funden en uno. Más de uno en el mismo proyecto no
 * compila; con miles, recorrerlos en cada archivo sería cuadrático. Se miran los primeros por orden,
 * que son más que `MAX_CANDIDATES`: quien nombra el tipo sigue enlazando hacia el primero, como
 * probable. Lo que solo está en los demás, como un método de uno de ellos, no sale, y sin aviso.
 */
const MAX_SAME_NAME = 32;
/** Cualquier número de argumentos genéricos. */
const ANY_ARITY = -1;

interface Captured {
  type: TypeRef | null;
  /** El tipo que lo declara: desde él se lee el nombre del suyo. */
  its: ExtractedSymbol;
}

export interface Heritage {
  table: ModuleTable;
  reference: RawReference;
}

type Inherited = { kind: "extends" | "implements"; outcome: Outcome } | null;

/** Desde dónde se busca un nombre. */
export interface Place {
  table: ModuleTable;
  /** El símbolo más interno, del que se sube hacia fuera. */
  group: Group | null;
  space: string;
}

export interface Types {
  groups: Group[];
  arity: number;
  doubtful: boolean;
}

type Entity = ({ kind: "type" } & Types) | { kind: "space"; name: string };

type Side = "static" | "instance" | "all";

/**
 * Lo que hay antes de un punto. `opaque`: es del proyecto pero no se sabe de qué tipo; `none`: un
 * método o un valor del que no sale nada; `null`: no está en el proyecto.
 */
type Value =
  | { kind: "value"; types: Group[]; side: Side; doubtful: boolean }
  | { kind: "opaque" }
  | { kind: "none" }
  | null;

interface Opened {
  spaces: Set<string>;
  /** Tipos cuyos miembros estáticos se ven. */
  statics: Set<string>;
  aliases: Map<string, string>;
  /** Los espacios abiertos dentro de un `namespace`, por cuál: ganan a los que lo contienen. */
  inner: Map<string, Set<string>>;
  /** Los alias de dentro de un `namespace`, por cuál: solo valen en él, y antes que lo de fuera. */
  innerAliases: Map<string, Map<string, string>>;
}

interface Methods {
  symbols: ExtractedSymbol[];
  /** Algo con ese nombre tapa a los de fuera. */
  hidden: boolean;
  unknown: boolean;
  doubtful: boolean;
}

/** Las extensiones de un nombre, por espacio. */
type BySpace = Map<string, ExtractedSymbol[]>;

/** Desde qué archivo se miran los tipos; sin ninguno, no se ven los de un solo archivo. */
interface Viewer {
  id: ModuleId | null;
  unit: string;
}

/** Los tipos de un nombre en un espacio: los que ven todos, y los de un solo archivo. */
interface Named {
  shared: SpacedType[];
  local: Map<ModuleId, SpacedType[]>;
}

const parentOf = (space: string): string => space.slice(0, Math.max(space.lastIndexOf("."), 0));
const join = (space: string, name: string): string => (space ? `${space}.${name}` : name);

/** El espacio y los que lo contienen, hasta el global. */
function chainOf(space: string): string[] {
  const chain: string[] = [];
  for (let at = space; at !== "" && chain.length < MAX_DEPTH; at = parentOf(at)) chain.push(at);
  chain.push("");
  return chain;
}

const newOpened = (): Opened => ({
  spaces: new Set(),
  statics: new Set(),
  aliases: new Map(),
  inner: new Map(),
  innerAliases: new Map(),
});

const isTypeGroup = (group: Group): boolean => group.isType;

/** Lo que sigue al prefijo de un nombre completo; `null` si no lo lleva. */
const fromRoot = ({ extraction }: ModuleTable, written: string): string | null => {
  const prefix = extraction.scoped?.root;
  return prefix && written.startsWith(prefix) ? written.slice(prefix.length) : null;
};
// Las partes de un tipo son de la misma clase: con miles, mirarlas todas sería cuadrático.
const isInterface = (group: Group): boolean => group.symbols[0]?.kind === "interface";

const HOLDERS = new Set(["constant", "variable", "field", "property"]);

/** ¿Se le pueden pasar tantos argumentos? */
function fits({ callable }: ExtractedSymbol, args: number | undefined): boolean {
  if (args === undefined || !callable) return true;
  let required = 0;
  let isOpen = false;
  for (const { optional, rest } of callable.parameters) {
    if (rest) isOpen = true;
    else if (!optional) required += 1;
  }
  return args >= required && (isOpen || args <= callable.parameters.length);
}

function firstOf(
  symbols: readonly ExtractedSymbol[],
  accepts: (symbol: ExtractedSymbol) => boolean,
): ExtractedSymbol[] {
  const found: ExtractedSymbol[] = [];
  for (const symbol of symbols) {
    if (accepts(symbol)) found.push(symbol);
    if (found.length >= KEPT) break;
  }
  return found;
}

const signatureOf = ({ callable }: ExtractedSymbol): string =>
  callable?.parameters.map(({ type }) => type?.text ?? "").join(",") ?? "";

export class Scoped {
  private readonly tables: Tables;
  private readonly names: Names;
  private readonly references: References;
  private readonly steps: Steps;
  private readonly opened = new Map<ModuleTable, Opened>();
  private readonly shared = new Map<string, Opened>();
  private readonly ownNames = new Map<ModuleTable, Set<string>>();
  /** Los tipos de un nombre, por espacio. */
  private readonly bySpace = new Map<string, Map<string, Named>>();
  private readonly resolved = new Map<string, Types | null>();
  private readonly fitting = new Map<Group, Map<string, ExtractedSymbol[]>>();
  private readonly built = new Map<Group, Map<number | undefined, ExtractedSymbol[]>>();
  private readonly functions = new Map<Group, ExtractedSymbol[]>();
  private readonly sameName = new Map<Named, Map<string, SpacedType[]>>();
  private readonly grouped = new WeakMap<readonly SpacedType[], Group[]>();
  private readonly unknownBases = new Map<Group, boolean>();
  private readonly memberTypes = new Map<SymbolId, TypeRef>();
  /** Las que se ven desde cualquier archivo, por nombre. */
  private readonly extensions = new Map<string, BySpace>();
  /** Las de clases que solo se ven en su archivo, por archivo y nombre. */
  private readonly localExtensions = new Map<ModuleId, Map<string, BySpace>>();
  /** De una lista, las primeras que admiten tantos argumentos. */
  private readonly admitted = new Map<
    ExtractedSymbol[],
    Map<number | undefined, ExtractedSymbol[]>
  >();
  /** Las de los espacios que abre un proyecto o un archivo. */
  private readonly reached = new Map<string, ExtractedSymbol[]>();
  private readonly extended = new Map<string, ExtractedSymbol[]>();
  private readonly statics = new Map<string, Group[]>();
  private readonly groupIds = new Map<Group, number>();
  /** Con la herencia ya puesta: lo que se resuelve se puede recordar. */
  isReady = false;

  private readonly captured = new Map<Group, Map<string, Captured>>();

  /** Las clases cuyas bases aún no se han mirado, y las que la última búsqueda ha necesitado. */
  private readonly waiting = new Map<Group, Heritage[]>();
  private readonly blocked = new Set<Group>();

  constructor(tables: Tables, names: Names, references: References, steps: Steps) {
    this.tables = tables;
    this.names = names;
    this.references = references;
    this.steps = steps;
    for (const table of tables.modules) {
      const { scoped } = table.extraction;
      if (!scoped) continue;
      for (const { symbol, type } of scoped.members) this.memberTypes.set(symbol, type);
      for (const { symbol, name, type } of scoped.captured) {
        const group = tables.groupOf(symbol);
        const its = tables.symbol(symbol);
        if (!group || !its) continue;
        const same = this.captured.get(group) ?? new Map();
        same.set(name, { type, its });
        this.captured.set(group, same);
      }
      for (const id of scoped.extensions) {
        const symbol = tables.symbol(id);
        if (!symbol) continue;
        const space = this.spaceOf(table, id);
        const only = tables.groupOf(id)?.only ?? null;
        let byName = only === null ? this.extensions : this.localExtensions.get(only);
        if (!byName) {
          byName = new Map();
          this.localExtensions.set(only as ModuleId, byName);
        }
        let bySpace = byName.get(symbol.name);
        if (!bySpace) {
          bySpace = new Map();
          byName.set(symbol.name, bySpace);
        }
        const same = bySpace.get(space);
        if (same) same.push(symbol);
        else bySpace.set(space, [symbol]);
      }
    }
  }

  private spaceOf(table: ModuleTable, from: SymbolId | ModuleId): string {
    let symbol = this.tables.symbol(from);
    for (let depth = 0; symbol?.parentId && depth < MAX_DEPTH; depth += 1) {
      symbol = this.tables.symbol(symbol.parentId);
    }
    return (symbol && table.spaces.get(symbol.id)) ?? "";
  }

  placeOf(table: ModuleTable, from: SymbolId | ModuleId): Place {
    return { table, group: this.tables.groupOf(from), space: this.spaceOf(table, from) };
  }

  /** El lugar de un símbolo, esté en el archivo que esté. */
  placeAt(symbol: ExtractedSymbol): Place | null {
    const table = this.tables.module(symbol.moduleId);
    return table ? this.placeOf(table, symbol.id) : null;
  }

  private open(into: Opened, { name, alias, isStatic }: OpenName, within: string): void {
    // Dentro de un `namespace`, el nombre puede ser relativo a él.
    let full = name;
    for (const space of chainOf(within)) {
      const candidate = join(space, name);
      const known = isStatic || alias !== null ? parentOf(candidate) : candidate;
      if (this.tables.spaces.has(known)) {
        full = candidate;
        break;
      }
    }
    if (alias !== null && within === "") into.aliases.set(alias, full);
    else if (alias !== null) {
      const same = into.innerAliases.get(within);
      if (same) same.set(alias, full);
      else into.innerAliases.set(within, new Map([[alias, full]]));
    } else if (isStatic) into.statics.add(full);
    else {
      into.spaces.add(full);
      if (within === "") return;
      const same = into.inner.get(within);
      if (same) same.add(full);
      else into.inner.set(within, new Set([full]));
    }
  }

  /** Lo que abre un archivo y lo que abren para todo su proyecto. */
  private openedBy(table: ModuleTable): [Opened, Opened] {
    if (this.shared.size === 0) this.share();
    let own = this.opened.get(table);
    if (!own) {
      own = newOpened();
      for (const open of table.extraction.scoped?.opens ?? []) {
        if (!open.isGlobal) this.open(own, open, open.within);
      }
      this.opened.set(table, own);
    }
    return [own, this.shared.get(table.unit) ?? newOpened()];
  }

  private share(): void {
    const written: [string, ScopedOpen][] = [];
    for (const table of this.tables.modules) {
      const { scoped, module } = table.extraction;
      if (!scoped) continue;
      if (!this.shared.has(table.unit)) {
        const opened = newOpened();
        this.shared.set(table.unit, opened);
        const adapter = this.tables.unitOf(module.language, table.path);
        for (const open of adapter?.opens ?? []) this.open(opened, open, "");
      }
      for (const open of scoped.opens) if (open.isGlobal) written.push([table.unit, open]);
    }
    for (const [unit, open] of written) this.open(this.shared.get(unit) as Opened, open, "");
  }

  /**
   * ¿Es del proyecto lo que abre? Un espacio de nombres declarado, también relativo a aquel en el que
   * se está; en un `using static` o un alias, también un tipo suyo. Que exista el espacio que lo
   * contiene no basta: `Ardalis.Foo` no hace propio `Ardalis.ApiEndpoints`, ni `Ardalis.Result`.
   */
  isOwnName(table: ModuleTable, specifier: string): boolean {
    let found = this.ownNames.get(table);
    if (!found) {
      found = new Set();
      for (const { name, within, alias, isStatic } of table.extraction.scoped?.opens ?? []) {
        const isType = alias !== null || isStatic;
        for (const space of chainOf(within)) {
          const full = join(space, name);
          const isOwnType = isType && this.absolute(full, ANY_ARITY, table)?.kind === "type";
          if (this.tables.spaces.has(full) || isOwnType) {
            found.add(name);
            break;
          }
        }
      }
      this.ownNames.set(table, found);
    }
    return found.has(specifier);
  }

  /** ¿Está abierto ese espacio en el archivo o en todo su proyecto? */
  opens(table: ModuleTable, space: string): boolean {
    const [own, shared] = this.openedBy(table);
    return own.spaces.has(space) || shared.spaces.has(space);
  }

  private typesBySpace(name: string): Map<string, Named> {
    let found = this.bySpace.get(name);
    if (!found) {
      found = new Map();
      for (const type of this.tables.types.get(name) ?? []) {
        let same = found.get(type.space);
        if (!same) {
          same = { shared: [], local: new Map() };
          found.set(type.space, same);
        }
        if (type.only === null) same.shared.push(type);
        else {
          const file = same.local.get(type.only);
          if (file) file.push(type);
          else same.local.set(type.only, [type]);
        }
      }
      this.bySpace.set(name, found);
    }
    return found;
  }

  /**
   * De los de un espacio, lo que solo se ve en el archivo gana; si no hay, los del propio proyecto
   * si hay alguno.
   */
  private own(named: Named | undefined, { id, unit }: Viewer, arity: number): SpacedType[] {
    if (!named) return [];
    const fits = (type: SpacedType) => arity === ANY_ARITY || type.arity === arity;
    // Sin nada de este archivo, es lo mismo desde todo el proyecto: un tipo repetido en miles de
    // archivos no se vuelve a filtrar en cada uno.
    const local = id === null ? undefined : named.local.get(id);
    let known = this.sameName.get(named);
    if (!known) {
      known = new Map();
      this.sameName.set(named, known);
    }
    const key = `${arity} ${unit} ${local ? id : ""}`;
    let found = known.get(key);
    if (!found) {
      if (local) {
        this.steps.spend(local.length);
        found = local.filter(fits);
      }
      if (!found || found.length === 0) {
        this.steps.spend(named.shared.length);
        const fitted = named.shared.filter(fits);
        const mine = fitted.filter((type) => type.unit === unit);
        found = mine.length > 0 ? mine : fitted;
      }
      known.set(key, found);
    }
    return found;
  }

  private typed(found: readonly SpacedType[], arity: number): Entity {
    let groups = this.grouped.get(found);
    if (!groups) {
      const first = new Set<Group>();
      for (const { group } of found) {
        first.add(group);
        if (first.size >= MAX_SAME_NAME) break;
      }
      groups = [...first];
      this.grouped.set(found, groups);
    }
    return { kind: "type", groups, arity, doubtful: false };
  }

  /** Un tipo anidado, propio o heredado. */
  private nested(start: Group, name: string): Group | null {
    const seen = new Set<Group>();
    const pending = [start];
    for (let group = pending.pop(); group; group = pending.pop()) {
      if (seen.has(group)) continue;
      seen.add(group);
      if (!this.steps.spend(1 + group.bases.size)) return null;
      const member = group.members.get(name);
      if (member && isTypeGroup(member)) return member;
      if (this.waiting.has(group)) this.blocked.add(group);
      for (const base of group.bases) pending.push(base);
    }
    return null;
  }

  /** El primer tramo de un nombre: de dentro afuera y, al final, lo que se abre con `using`. */
  private first(place: Place, name: string, arity: number): Entity | null {
    for (let group = place.group; group; group = group.parent) {
      if (!isTypeGroup(group)) continue;
      const member = this.nested(group, name);
      if (member) return { kind: "type", groups: [member], arity, doubtful: false };
    }
    const types = this.typesBySpace(name);
    const { table } = place;
    const [own, shared] = this.openedBy(place.table);
    for (const space of chainOf(place.space)) {
      this.steps.spend();
      const found = this.own(types.get(space), table, arity);
      if (found.length > 0) return this.typed(found, arity);
      const inner = join(space, name);
      if (this.tables.spaces.has(inner)) return { kind: "space", name: inner };
      const local = own.innerAliases.get(space)?.get(name);
      if (local !== undefined && local !== name) return this.absolute(local, arity, table);
      const opened: SpacedType[] = [];
      for (const other of own.inner.get(space) ?? []) {
        if (!this.steps.spend()) return null;
        for (const type of this.own(types.get(other), table, arity)) opened.push(type);
      }
      if (opened.length > 0) return this.typed(opened, arity);
    }
    const alias = own.aliases.get(name) ?? shared.aliases.get(name);
    if (alias !== undefined && alias !== name) return this.absolute(alias, arity, table);
    const found: SpacedType[] = [];
    // Se recorre lo más corto: lo abierto o los espacios que tienen ese nombre.
    const opened = own.spaces.size + shared.spaces.size;
    const spaces = opened < types.size ? [...own.spaces, ...shared.spaces] : types.keys();
    for (const space of new Set(spaces)) {
      if (!this.steps.spend()) return null;
      if (!own.spaces.has(space) && !shared.spaces.has(space)) continue;
      for (const type of this.own(types.get(space), table, arity)) found.push(type);
    }
    return found.length > 0 ? this.typed(found, arity) : null;
  }

  private step(from: Entity, name: string, arity: number, viewer: Viewer): Entity | null {
    if (!this.steps.spend()) return null;
    if (from.kind === "space") {
      const found = this.own(this.typesBySpace(name).get(from.name), viewer, arity);
      if (found.length > 0) return this.typed(found, arity);
      const inner = join(from.name, name);
      return this.tables.spaces.has(inner) ? { kind: "space", name: inner } : null;
    }
    const groups = from.groups.flatMap((group) => this.nested(group, name) ?? []);
    return groups.length > 0 ? { kind: "type", groups, arity, doubtful: from.doubtful } : null;
  }

  /** Un nombre completo, desde el espacio global. */
  private absolute(dotted: string, arity: number, viewer: Viewer): Entity | null {
    let found: Entity | null = { kind: "space", name: "" };
    const parts = dotted.split(".", MAX_PARTS);
    for (const [at, part] of parts.entries()) {
      const wanted = at === parts.length - 1 ? arity : ANY_ARITY;
      found = found && this.step(found, part, wanted, viewer);
    }
    return found;
  }

  private placeKey({ table, group, space }: Place): string {
    let id = 0;
    if (group) {
      id = this.groupIds.get(group) ?? this.groupIds.size + 1;
      this.groupIds.set(group, id);
    }
    return `${table.path.length} ${table.path} ${id} ${space}`;
  }

  /** A qué tipos lleva un nombre escrito; `null` si no es un tipo del proyecto. */
  typeOf(place: Place, written: string, arity: number): Types | null {
    const key = `${this.placeKey(place)} ${arity} ${written}`;
    const known = this.resolved.get(key);
    if (known !== undefined) return known;
    const rooted = fromRoot(place.table, written);
    const parts = (rooted ?? written).split(".", MAX_PARTS + 1);
    let found: Entity | null = null;
    if (parts.length > MAX_PARTS || !this.steps.spend()) found = null;
    else if (rooted !== null) found = this.absolute(rooted, arity, place.table);
    else {
      const last = parts.length - 1;
      found = this.first(place, parts[0] as string, last === 0 ? arity : ANY_ARITY);
      for (let at = 1; at <= last && found; at += 1) {
        const wanted = at === last ? arity : ANY_ARITY;
        found = this.step(found, parts[at] as string, wanted, place.table);
      }
    }
    const types = found?.kind === "type" ? found : null;
    if (this.isReady && !this.steps.exhausted) this.resolved.set(key, types);
    return types;
  }

  /** El símbolo de un tipo con tantos argumentos genéricos. */
  private symbolOf(group: Group, arity: number): ExtractedSymbol | null {
    const found = group.symbols.find(
      (symbol) => isType(symbol) && symbol.typeParameters.length === arity,
    );
    return found ?? group.symbols.find(isType) ?? null;
  }

  outcome(symbols: readonly ExtractedSymbol[], doubtful: boolean): Outcome | null {
    this.steps.spend(symbols.length);
    const unique = [...new Map(symbols.map((symbol) => [symbol.id, symbol])).values()];
    unique.sort((a, b) => this.tables.compareSymbols(a.id, b.id));
    const [first] = unique;
    if (!first) return null;
    if (unique.length > MAX_CANDIDATES) {
      return { targets: [{ kind: "symbol", id: first.id }], confidence: "inferred" };
    }
    const targets = unique.map(({ id }) => ({ kind: "symbol" as const, id }));
    if (targets.length > 1) return { targets, confidence: "ambiguous" };
    return { targets, confidence: doubtful ? "inferred" : "exact" };
  }

  /**
   * La herencia de todos. Para encontrar un tipo anidado que se hereda hay que saber antes de quién
   * hereda la clase en la que se busca: la que espera a otra va después, sea cual sea su archivo.
   * Sin recursión, y un círculo se corta donde se cierra.
   */
  inheritAll(all: readonly Heritage[], done: (of: Heritage, found: Inherited) => void): void {
    for (const item of all) {
      const origin = this.tables.symbol(item.reference.from);
      const group = origin && this.tables.groupOf(origin.id);
      if (!group) continue;
      const same = this.waiting.get(group);
      if (same) same.push(item);
      else this.waiting.set(group, [item]);
    }
    const active = new Set<Group>();
    for (const start of this.waiting.keys()) {
      const stack = [start];
      for (let group = stack.at(-1); group; group = stack.at(-1)) {
        const items = this.waiting.get(group);
        if (!items) {
          stack.pop();
          continue;
        }
        active.add(group);
        this.blocked.clear();
        for (const { table, reference } of items) this.base(table, reference);
        const before = [...this.blocked].filter((other) => !active.has(other));
        if (before.length > 0 && this.steps.spend(before.length + items.length)) {
          for (const other of before) stack.push(other);
          continue;
        }
        for (const item of items) done(item, this.inheritance(item.table, item.reference));
        this.waiting.delete(group);
        active.delete(group);
        stack.pop();
      }
    }
  }

  /** A qué tipo lleva el nombre de una base. */
  private base(table: ModuleTable, reference: RawReference) {
    const origin = this.tables.symbol(reference.from);
    const group = origin && this.tables.groupOf(origin.id);
    if (!origin || !group || !isType(origin)) return null;
    // Las bases se nombran desde fuera de la clase.
    const place = { table, group: group.parent, space: this.spaceOf(table, origin.id) };
    return { origin, group, found: this.typeOf(place, reference.name, reference.arity ?? 0) };
  }

  /** `class A : B, I`: qué es cada base, y se apunta en la clase. */
  private inheritance(table: ModuleTable, reference: RawReference): Inherited {
    const base = this.base(table, reference);
    if (!base) return null;
    const { origin, group, found } = base;
    if (found) {
      const bases = found.groups.filter((base) => base !== group || found.groups.length === 1);
      const symbols = bases.flatMap((base) => this.symbolOf(base, found.arity) ?? []);
      const isImplemented =
        origin.kind !== "interface" && symbols.every((symbol) => symbol.kind === "interface");
      const kind = isImplemented ? ("implements" as const) : ("extends" as const);
      // Lo que una clase no escribe de una interfaz suya no se puede llamar desde ella.
      if (!isImplemented) for (const base of bases) group.bases.add(base);
      const outcome = this.outcome(symbols, found.doubtful);
      return outcome && { kind, outcome };
    }
    // Una clase o una interfaz de fuera puede tener cualquier cosa.
    if (reference.kind === "extends") group.unknownBaseAt ??= group.bases.size;
    const target = { kind: "external" as const, name: reference.name, packageName: null };
    const outcome: Outcome = { targets: [target], confidence: "inferred" };
    const written =
      reference.kind === "implements" ? ("implements" as const) : ("extends" as const);
    return { kind: written, outcome };
  }

  hasUnknownBase(start: Group): boolean {
    let found = this.unknownBases.get(start);
    if (found !== undefined) return found;
    found = false;
    const seen = new Set<Group>();
    const pending = [start];
    for (let group = pending.pop(); group && !found; group = pending.pop()) {
      if (seen.has(group)) continue;
      seen.add(group);
      if (!this.steps.spend(1 + group.bases.size)) return true;
      found = group.unknownBaseAt !== null;
      for (const base of group.bases) pending.push(base);
    }
    this.unknownBases.set(start, found);
    return found;
  }

  /** El miembro más cercano de un tipo, propio o heredado. */
  private member(group: Group, name: string): Group | null {
    const [found] = this.names.classMember(group, name, "all", false).found;
    // El constructor está entre los miembros con el nombre de su clase, y no es uno de ellos.
    if (found?.kind !== "group" || found.group.symbols[0]?.kind === "constructor") return null;
    return found.group;
  }

  private memberValue(member: Group, name: string): Value {
    const holder = member.isHolder ? member.symbols.find(({ kind }) => HOLDERS.has(kind)) : null;
    if (holder) {
      const type = this.memberTypes.get(holder.id);
      const place = type && this.placeAt(holder);
      const found = place && this.typeOf(place, type.name, type.arity);
      if (!found) return null;
      // `Color Color`: el nombre vale por la propiedad y por su tipo.
      const side = type.name === name ? "all" : "instance";
      return { kind: "value", types: found.groups, side, doubtful: found.doubtful };
    }
    if (!isTypeGroup(member)) return { kind: "none" };
    return { kind: "value", types: [member], side: "static", doubtful: false };
  }

  /** Un parámetro del constructor principal, visto desde otra parte del tipo. */
  private capturedValue({ type, its }: Captured): Value {
    const at = type && this.placeAt(its);
    const found = at && this.typeOf(at, type.name, type.arity);
    if (!found) return { kind: "none" };
    return { kind: "value", types: found.groups, side: "instance", doubtful: found.doubtful };
  }

  private through(from: Value, names: readonly string[]): Value {
    let value = from;
    for (const name of names) {
      if (value?.kind !== "value" || !this.steps.spend()) return value;
      // Con dos tipos que se llaman igual, no se sabe de cuál es el miembro: valen los dos.
      const found: Value[] = [];
      for (const type of value.types.slice(0, MAX_CANDIDATES + 1)) {
        const member = this.member(type, name);
        if (member) found.push(this.memberValue(member, name));
      }
      const values = found.flatMap((one) => (one?.kind === "value" ? [one] : []));
      const [first] = values;
      let next: Value = first ?? found.find((one) => one !== null) ?? null;
      if (first) {
        const types = [...new Set(values.flatMap((one) => one.types))];
        const doubtful =
          value.doubtful || value.types.length > 1 || values.some((one) => one.doubtful);
        next = { kind: "value", types, side: first.side, doubtful };
      }
      value = next;
    }
    return value;
  }

  /**
   * En qué tipo buscar la constante de `A.B.C`: un miembro que se llame como `A` tapa al tipo.
   * `null`: no se sabe.
   */
  holderOf(place: Place, parts: readonly string[]): Types | null {
    const [root = ""] = parts;
    for (let group = place.group; group; group = group.parent) {
      if (!isTypeGroup(group)) continue;
      if (this.member(group, root) || this.captured.get(group)?.has(root)) {
        const value = this.valueOf(place, parts);
        if (value?.kind !== "value") return null;
        return { groups: value.types, arity: ANY_ARITY, doubtful: value.doubtful };
      }
    }
    return this.typeOf(place, parts.join("."), ANY_ARITY);
  }

  /** `a.b.c`: un miembro de lo que lo rodea, un tipo o un espacio de nombres. */
  private valueOf(place: Place, parts: readonly string[], arity = 0): Value {
    const [root = ""] = parts;
    let doubtful = false;
    for (let group = place.group; group; group = group.parent) {
      if (!isTypeGroup(group)) continue;
      const member = this.member(group, root);
      if (member) return this.through(this.memberValue(member, root), parts.slice(1));
      const held = this.captured.get(group)?.get(root);
      if (held) return this.through(this.capturedValue(held), parts.slice(1));
      // De una base de fuera puede venir un miembro con ese nombre.
      doubtful ||= this.hasUnknownBase(group);
    }
    const rooted = fromRoot(place.table, root);
    let found: Entity | null =
      rooted !== null
        ? this.absolute(rooted, ANY_ARITY, place.table)
        : // Sin argumentos escritos es el no genérico, si lo hay.
          (this.first(place, root, parts.length === 1 ? arity : 0) ??
          this.first(place, root, ANY_ARITY));
    let used = 1;
    for (; found?.kind === "space" && used < parts.length; used += 1) {
      found = this.step(found, parts[used] as string, ANY_ARITY, place.table);
    }
    if (found?.kind !== "type") return null;
    const value: Value = { kind: "value", types: found.groups, side: "static", doubtful };
    return this.through(value, parts.slice(used));
  }

  private fit(group: Group, args: number | undefined, side: Side): ExtractedSymbol[] {
    let known = this.fitting.get(group);
    if (!known) {
      known = new Map();
      this.fitting.set(group, known);
    }
    const key = `${args} ${side}`;
    let found = known.get(key);
    if (!found) {
      this.steps.spend(group.symbols.length);
      found = firstOf(
        group.symbols,
        (symbol) =>
          symbol.kind === "method" &&
          (side === "all" || symbol.modifiers.includes("static") === (side === "static")) &&
          fits(symbol, args),
      );
      known.set(key, found);
    }
    return found;
  }

  /** Los métodos del nivel más cercano a los que les cuadran los argumentos. */
  private methodsIn(
    start: Group,
    name: string,
    args: number | undefined,
    side: Side,
    skipOwn: boolean,
  ): Methods {
    const ofClass: ExtractedSymbol[] = [];
    const ofInterface: ExtractedSymbol[] = [];
    let hidden = false;
    let unknown = false;
    let isOwn = false;
    let holder: Group | null = null;
    const seen = new Set<Group>();
    const pending = [start];
    for (let group = pending.pop(); group; group = pending.pop()) {
      if (seen.has(group)) continue;
      seen.add(group);
      if (!this.steps.spend(1 + group.bases.size)) break;
      const member = skipOwn && group === start ? undefined : group.members.get(name);
      if (member) {
        const found = this.fit(member, args, side);
        if (found.length > 0) {
          const list = isInterface(group) ? ofInterface : ofClass;
          for (const symbol of found) list.push(symbol);
          isOwn ||= group === start;
          holder = group;
          continue;
        }
        if (member.hasOther) {
          hidden = true;
          continue;
        }
      }
      unknown ||= group.unknownBaseAt !== null;
      // Al revés, para mirarlas en el orden en que están escritas.
      for (const base of [...group.bases].reverse()) pending.push(base);
    }
    const symbols = ofClass.length > 0 ? ofClass : ofInterface;
    let doubtful = !isOwn && unknown;
    const [only] = symbols;
    // Otra firma en una base, con los mismos argumentos: cuál se llama depende de sus tipos.
    if (symbols.length === 1 && only && holder && !only.modifiers.includes("override")) {
      doubtful ||= this.hasOverload(holder, only, args);
    }
    return { symbols, hidden, unknown, doubtful };
  }

  private hasOverload(holder: Group, method: ExtractedSymbol, args: number | undefined): boolean {
    const signature = signatureOf(method);
    const seen = new Set<Group>([holder]);
    const pending = [...holder.bases];
    for (let group = pending.pop(); group; group = pending.pop()) {
      if (seen.has(group)) continue;
      seen.add(group);
      if (!this.steps.spend(1 + group.bases.size)) return true;
      const member = group.members.get(method.name);
      const others = member ? this.fit(member, args, "all") : [];
      // Con más de los que se guardan, no se sabe si los demás tienen la misma firma.
      if (others.length >= KEPT || others.some((other) => signatureOf(other) !== signature)) {
        return true;
      }
      for (const base of group.bases) pending.push(base);
    }
    return false;
  }

  /** ¿Es la llamada a un método de extensión cuyo espacio está abierto? */
  isExtensionCall(table: ModuleTable, reference: RawReference, id: SymbolId): boolean {
    const found = this.extension(this.placeOf(table, reference.from), reference, []);
    return found?.targets.some((target) => target.kind === "symbol" && target.id === id) ?? false;
  }

  /** Un método de extensión del proyecto, por su nombre y si su espacio está abierto (R12). */
  private extension(
    place: Place,
    { name, args, builtinName }: RawReference,
    receiver: readonly Group[],
  ): Outcome | null {
    const shared = this.extensions.get(name);
    const local = this.localExtensions.get(place.table.id)?.get(name);
    // `Select` sobre algo de fuera es el de LINQ.
    if ((!shared && !local) || (builtinName && receiver.length === 0)) return null;
    const key = `${this.placeKey(place)} ${args} ${name}`;
    let found = this.extended.get(key);
    if (!found) {
      const count = args === undefined ? undefined : args + 1;
      found = this.extensionsSeen(place, name, shared, local, count);
      this.extended.set(key, found);
    }
    return found.length > MAX_CANDIDATES ? null : this.outcome(found, true);
  }

  /**
   * Las que se ven desde aquí, hasta una más de las que dicen cuál es. Lo que abre un proyecto se
   * mira una vez por nombre, y no una por archivo ni por llamada: el coste no depende de cuántas se
   * llamen igual.
   */
  private extensionsSeen(
    place: Place,
    name: string,
    shared: BySpace | undefined,
    local: BySpace | undefined,
    args: number | undefined,
  ): ExtractedSymbol[] {
    const [mine, theirs] = this.openedBy(place.table);
    const chain = new Set(chainOf(place.space));
    const { path, unit } = place.table;
    const found = new Set<ExtractedSymbol>();
    const add = (symbols: readonly ExtractedSymbol[]) => {
      for (const symbol of symbols) {
        if (found.size > MAX_CANDIDATES) return;
        found.add(symbol);
      }
    };
    const call = `${args} ${name}`;
    const file = `${path.length} ${path}`;
    if (shared) {
      add(this.reach(shared, [chain], args));
      const project = `u${unit.length} ${unit} ${call}`;
      add(this.reachedOnce(project, () => this.reach(shared, [theirs.spaces], args)));
      const own = `f${file} ${call}`;
      add(this.reachedOnce(own, () => this.reach(shared, [mine.spaces], args)));
    }
    if (local) {
      const visible = [chain, mine.spaces, theirs.spaces];
      const own = `l${file} ${place.space.length} ${place.space} ${call}`;
      add(this.reachedOnce(own, () => this.reach(local, visible, args)));
    }
    return [...found];
  }

  private reachedOnce(key: string, find: () => ExtractedSymbol[]): ExtractedSymbol[] {
    let found = this.reached.get(key);
    if (!found) {
      found = find();
      this.reached.set(key, found);
    }
    return found;
  }

  /** Las de los espacios a la vista. Se recorre lo más corto: ellos o los que tienen ese nombre. */
  private reach(
    bySpace: BySpace,
    visible: readonly ReadonlySet<string>[],
    args: number | undefined,
  ): ExtractedSymbol[] {
    const found = new Set<ExtractedSymbol>();
    const size = visible.reduce((total, spaces) => total + spaces.size, 0);
    const spaces = size < bySpace.size ? visible.flatMap((one) => [...one]) : bySpace.keys();
    for (const space of spaces) {
      if (found.size > MAX_CANDIDATES || !this.steps.spend()) break;
      if (!visible.some((one) => one.has(space))) continue;
      for (const symbol of this.admittedOf(bySpace.get(space), args)) found.add(symbol);
    }
    return [...found];
  }

  private admittedOf(
    symbols: ExtractedSymbol[] | undefined,
    args: number | undefined,
  ): ExtractedSymbol[] {
    if (!symbols) return [];
    let known = this.admitted.get(symbols);
    if (!known) {
      known = new Map();
      this.admitted.set(symbols, known);
    }
    let found = known.get(args);
    if (!found) {
      this.steps.spend(symbols.length);
      found = firstOf(symbols, (symbol) => fits(symbol, args));
      known.set(args, found);
    }
    return found;
  }

  private invoke(place: Place, reference: RawReference, value: Value): Outcome | null {
    if (value?.kind === "opaque") return this.byName(place, reference);
    if (value?.kind === "none") return null;
    if (!value) return this.extension(place, reference, []);
    const { name, args } = reference;
    const symbols: ExtractedSymbol[] = [];
    let doubtful = value.doubtful || value.types.length > 1;
    let hidden = false;
    for (const type of value.types) {
      const found = this.methodsIn(type, name, args, value.side, false);
      for (const symbol of found.symbols) symbols.push(symbol);
      doubtful ||= found.doubtful;
      hidden ||= found.hidden;
    }
    if (symbols.length > 0) {
      return this.outcome(symbols, doubtful || reference.isDoubtful === true);
    }
    return hidden ? null : this.extension(place, reference, value.types);
  }

  private byName(place: Place, reference: RawReference): Outcome | null {
    return (
      this.extension(place, reference, []) ?? this.references.byMethodName(place.table, reference)
    );
  }

  /** El tipo en el que se está. */
  private enclosing(place: Place): Group | null {
    for (let group = place.group; group; group = group.parent) {
      if (isTypeGroup(group)) return group;
    }
    return null;
  }

  private functionsIn(group: Group): ExtractedSymbol[] {
    let found = this.functions.get(group);
    if (!found) {
      this.steps.spend(group.symbols.length);
      found = firstOf(group.symbols, ({ kind }) => kind === "function");
      this.functions.set(group, found);
    }
    return found;
  }

  /** `F()`: la clase, lo heredado, las que la contienen y lo que abre `using static` (R9). */
  private bare(place: Place, reference: RawReference): Outcome | null {
    const { name, args } = reference;
    let doubtful = false;
    for (let group = place.group; group; group = group.parent) {
      if (!isTypeGroup(group)) continue;
      const found = this.methodsIn(group, name, args, "all", false);
      if (found.symbols.length > 0) {
        return this.outcome(found.symbols, found.doubtful || doubtful);
      }
      // Ese nombre es de algo de aquí, aunque no cuadre: no se sigue hacia fuera.
      if (found.hidden || this.member(group, name)) return null;
      doubtful ||= found.unknown;
    }
    // Las funciones de las sentencias de primer nivel.
    const local = place.table.names.get(name);
    const functions = local ? this.functionsIn(local) : [];
    if (functions.length > 0) return this.outcome(functions, doubtful);
    const symbols: ExtractedSymbol[] = [];
    for (const type of this.staticTypes(place, name)) {
      for (const symbol of this.fit(type, args, "static")) symbols.push(symbol);
    }
    return this.outcome(symbols, doubtful);
  }

  /**
   * Los miembros con ese nombre de lo que se abre con `using static`. Lo de todo un proyecto se
   * busca una vez, y no una por cada archivo suyo.
   */
  private staticTypes(place: Place, name: string): Group[] {
    const [own, shared] = this.openedBy(place.table);
    const { path, unit } = place.table;
    const mine = this.staticsNamed(place.table, own, `f${path.length} ${path} ${name}`, name);
    // Lo compartido no ve lo de ningún archivo: se recuerda para todos los del proyecto.
    const anyFile = { id: null, unit };
    const theirs = this.staticsNamed(anyFile, shared, `u${unit.length} ${unit} ${name}`, name);
    return theirs.length === 0 ? mine : [...mine, ...theirs];
  }

  private staticsNamed(viewer: Viewer, { statics }: Opened, key: string, name: string) {
    if (statics.size === 0) return [];
    let found = this.statics.get(key);
    if (found) return found;
    found = [];
    for (const full of statics) {
      if (!this.steps.spend()) return [];
      const types = this.absolute(full, ANY_ARITY, viewer);
      for (const group of types?.kind === "type" ? types.groups : []) {
        const member = group.members.get(name);
        if (member) found.push(member);
      }
    }
    this.statics.set(key, found);
    return found;
  }

  private constructors(groups: readonly Group[], args: number | undefined): ExtractedSymbol[] {
    return groups.flatMap((group) => {
      const [type] = group.symbols;
      const members = type && group.members.get(type.name);
      if (!members) return [];
      let known = this.built.get(members);
      if (!known) {
        known = new Map();
        this.built.set(members, known);
      }
      let found = known.get(args);
      if (!found) {
        this.steps.spend(members.symbols.length);
        found = firstOf(
          members.symbols,
          (symbol) =>
            symbol.kind === "constructor" &&
            !symbol.modifiers.includes("static") &&
            fits(symbol, args),
        );
        known.set(args, found);
      }
      return found;
    });
  }

  /** `new A()`, `base(…)` y `this(…)` (R8). */
  private create(place: Place, reference: RawReference): Outcome | null {
    const { kind, name, args, receiver, from } = reference;
    if (kind === "instantiates") {
      const found = this.typeOf(place, name, reference.arity ?? 0);
      if (!found) return null;
      const symbols = found.groups
        .flatMap((group) => this.symbolOf(group, found.arity) ?? [])
        .filter((symbol) => symbol.kind !== "interface" && symbol.kind !== "enum");
      return this.outcome(symbols, found.doubtful);
    }
    const own = this.enclosing(place);
    if (!own) return null;
    const isBase = receiver.kind === "super";
    const groups = isBase ? [...own.bases].filter((base) => !isInterface(base)) : [own];
    const found = this.constructors(groups, args).filter(({ id }) => id !== from);
    return this.outcome(found, false);
  }

  call(table: ModuleTable, reference: RawReference): Outcome | null {
    const place = this.placeOf(table, reference.from);
    const { kind, name, receiver } = reference;
    if (kind === "instantiates" || name === ".ctor") return this.create(place, reference);
    const through = reference.through ?? [];
    switch (receiver.kind) {
      case "none":
        return this.bare(place, reference);
      case "expression":
        return this.byName(place, reference);
      case "name": {
        const parts = receiver.name.split(".", MAX_PARTS + 1);
        if (parts.length > MAX_PARTS) return null;
        const value = this.through(this.valueOf(place, parts, reference.receiverArity), through);
        return this.invoke(place, reference, value);
      }
      case "type": {
        const found =
          this.typeOf(place, receiver.name, reference.receiverArity ?? 0) ??
          this.typeOf(place, receiver.name, ANY_ARITY);
        const value: Value = found && {
          kind: "value",
          types: found.groups,
          side: "instance",
          doubtful: found.doubtful,
        };
        return this.invoke(place, reference, this.through(value, through));
      }
      default: {
        const own = this.enclosing(place);
        if (!own) return null;
        const isBase = receiver.kind === "super";
        if (through.length > 0) {
          const types = isBase ? [...own.bases] : [own];
          const value: Value = { kind: "value", types, side: "all", doubtful: false };
          return this.invoke(place, reference, this.through(value, through));
        }
        const found = this.methodsIn(own, name, reference.args, "all", isBase);
        if (found.symbols.length > 0) return this.outcome(found.symbols, found.doubtful);
        return found.hidden ? null : this.extension(place, reference, [own]);
      }
    }
  }

  /** Los archivos de los tipos que nombra un archivo (R3): uno por tipo, o varios si no se sabe. */
  imports(table: ModuleTable): { modules: ModuleId[]; doubtful: boolean; at: number }[] {
    const uses = table.extraction.scoped?.types ?? [];
    const found: { modules: ModuleId[]; doubtful: boolean; at: number }[] = [];
    for (const [at, use] of uses.entries()) {
      if (!this.steps.spend()) break;
      const place = this.placeOf(table, use.from);
      let types: Types | null = null;
      if (use.isChain) {
        const value = this.chainType(place, use.name.split(".", MAX_PARTS), use.arity);
        types = value;
      } else {
        types = this.typeOf(place, use.name, use.arity);
        if (!types && use.isAttribute) {
          types = this.typeOf(place, `${use.name}Attribute`, use.arity);
        }
      }
      if (!types) continue;
      const perGroup = types.groups.map((group) => this.modulesOf(group));
      if (perGroup.length === 1) {
        for (const id of perGroup[0] as ModuleId[]) {
          if (id !== table.id) found.push({ modules: [id], doubtful: types.doubtful, at });
        }
      } else {
        const modules = [...new Set(perGroup.flat())].slice(0, MAX_PART_FILES);
        // Si uno de ellos es este archivo, no depende de otro.
        if (!modules.includes(table.id)) found.push({ modules, doubtful: true, at });
      }
    }
    return found;
  }

  private readonly files = new Map<Group, ModuleId[]>();

  private modulesOf(group: Group): ModuleId[] {
    let found = this.files.get(group);
    if (!found) {
      const modules = new Set<ModuleId>();
      for (const symbol of group.symbols) {
        if (modules.size >= MAX_PART_FILES) break;
        if (isType(symbol)) modules.add(symbol.moduleId);
      }
      found = [...modules];
      this.files.set(group, found);
    }
    return found;
  }

  /** El primer tipo de `A.B.c`, si `A` no es un miembro de lo que lo rodea. */
  private chainType(place: Place, parts: readonly string[], arity: number): Types | null {
    const [root = ""] = parts;
    for (let group = place.group; group; group = group.parent) {
      // Un tipo anidado no lo tapa: es él mismo un tipo.
      const member = isTypeGroup(group) ? this.member(group, root) : null;
      if (member && !isTypeGroup(member)) return null;
    }
    const wanted = parts.length === 1 ? arity : ANY_ARITY;
    const rooted = fromRoot(place.table, root);
    let found =
      rooted !== null
        ? this.absolute(rooted, wanted, place.table)
        : this.first(place, root, wanted);
    for (let at = 1; found?.kind === "space" && at < parts.length; at += 1) {
      found = this.step(found, parts[at] as string, ANY_ARITY, place.table);
    }
    return found?.kind === "type" ? found : null;
  }
}
