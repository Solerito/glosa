// A qué lleva un nombre: exportaciones, imports, ámbitos, miembros y herencia (R18 a R24 de la 1.4).
// Nada es recursivo: las cadenas pueden tener miles de eslabones y cerrarse en círculo.

import type { ExtractedSymbol } from "../adapters/types";
import type { ModuleId, SymbolId } from "../model/project";
import type { Steps } from "./steps";
import {
  canInherit,
  type Group,
  type ImportBinding,
  isClassLike,
  type ModuleTable,
  type Tables,
} from "./tables";

export type Entity =
  | { kind: "group"; group: Group; members: Members }
  | { kind: "module"; table: ModuleTable }
  /** `whole`: el paquete entero, y no algo suyo. `guessed`: solo llega por un `*`. */
  | {
      kind: "external";
      name: string;
      packageName: string | null;
      whole: boolean;
      guessed?: boolean;
    };

/** De los miembros de una clase, cuáles valen: `A.f()` solo ve los `static`, y `this.f()`, según. */
export type Members = "all" | Side;
type Side = "static" | "instance";

/** Para qué se busca el nombre. `construct`: se llama, y llamar a una clase la crea. */
export type Role = "call" | "construct" | "type";

const NOT_CALLABLE = new Set(["interface", "type-alias", "namespace", "enum"]);
const NOT_CONSTRUCTED = new Set(["interface", "type-alias", "namespace"]);

/** Algo que buscar en lo que exporta un módulo. `isStar`: lo pide quien se lo lleva todo. */
interface Wanted {
  table: ModuleTable;
  name: string;
  isStar: boolean;
}

/** Subir un nivel en la herencia cuesta más que mirar una exportación. */
const LEVEL_COST = 5;

export class Names {
  private readonly tables: Tables;
  private readonly steps: Steps;
  private readonly exported = new Map<ModuleTable, Map<string, Entity[]>>();
  private readonly bound = new Map<ModuleTable, Map<string, Entity[]>>();
  /** Los que llegan de lo que un módulo se lleva entero. */
  private readonly starred = new Map<ModuleTable, Map<string, Entity[]>>();
  private readonly picked = new Map<Group, Map<string, ExtractedSymbol | null>>();

  constructor(tables: Tables, steps: Steps) {
    this.tables = tables;
    this.steps = steps;
  }

  /** De los que se llaman igual, el que vale para lo que se busca. */
  pick(group: Group, role: Role, members: Members = "all"): ExtractedSymbol | null {
    const known = this.picked.get(group);
    const key = `${role} ${members}`;
    let found = known?.get(key);
    if (found === undefined) {
      found = this.choose(group, role, members);
      if (known) known.set(key, found);
      else this.picked.set(group, new Map([[key, found]]));
    }
    return found;
  }

  private choose(group: Group, role: Role, members: Members): ExtractedSymbol | null {
    const fits = group.symbols.filter(
      (symbol) => members === "all" || this.tables.isSeenFrom(symbol, members),
    );
    if (role !== "type") {
      const excluded = role === "call" ? NOT_CALLABLE : NOT_CONSTRUCTED;
      return fits.find(({ kind }) => !excluded.has(kind)) ?? null;
    }
    const isType = ({ kind }: ExtractedSymbol) => kind === "interface" || kind === "type-alias";
    return fits.find(isType) ?? fits.find(isClassLike) ?? null;
  }

  /** Lo que un módulo exporta con ese nombre, siguiendo reexportaciones y `export *`. */
  exportsOf(table: ModuleTable, name: string): Entity[] {
    let known = this.exported.get(table);
    if (!known) {
      known = new Map();
      this.exported.set(table, known);
    }
    let found = known.get(name);
    if (!found) {
      found = this.followExports([{ table, name, isStar: false }]);
      known.set(name, found);
    }
    return found;
  }

  private followExports(pending: Wanted[], found = new Found(), maybe = new Found()): Entity[] {
    /** Algún `export *` no se sabe qué trae. */
    let incomplete = false;
    // Por nombre y por cómo se pide: a quien lo pide por su nombre le vale más que a los demás.
    const seen = new Map<string, Set<ModuleTable>>();
    for (let next = pending.pop(); next; next = pending.pop()) {
      if (!this.steps.spend()) return [];
      const { table, name, isStar } = next;
      const key = `${isStar ? "*" : " "}${name}`;
      let visited = seen.get(key);
      if (!visited) {
        visited = new Set();
        seen.set(key, visited);
      }
      if (visited.has(table)) continue;
      visited.add(table);

      const { open } = table.extraction;
      const entries = name === "*" ? undefined : table.exports.get(name);
      if (entries) {
        const before = found.items.length + pending.length;
        for (const { symbolId, from: specifier } of entries) {
          const group = symbolId === null ? null : this.tables.groupOf(symbolId);
          if (group) found.add({ kind: "group", group, members: "all" });
          else if (specifier !== null) {
            const again = table.reexports.get(name)?.get(specifier);
            if (again) this.follow(table, again, found, pending);
          }
        }
        // En uno abierto, lo que dice exportar puede haber llegado de otro sitio.
        if (!open || found.items.length + pending.length > before) continue;
      }
      if (open) {
        // Quien se lo lleva todo solo ve lo exportado: lo demás hay que pedirlo por su nombre.
        if (!entries && isStar) {
          if (!open.passesStars) continue;
        } else {
          const own = table.names.get(name);
          if (own) {
            found.add({ kind: "group", group: own, members: "all" });
            continue;
          }
          const bindings = table.imports.get(name);
          if (bindings) {
            for (const binding of bindings) {
              if (!this.steps.spend()) return [];
              this.follow(table, binding, found, pending);
            }
            continue;
          }
        }
      } else if (name === "default") {
        // Un módulo de CommonJS se importa como `default`, y ningún `export *` lo lleva.
        found.add({ kind: "module", table });
        continue;
      }
      const stars = open ? this.tables.takenBy(table) : this.tables.starsOf(table);
      const { modules, packages } = stars;
      if (!this.steps.spend(modules.length + packages.length)) return [];
      incomplete ||= stars.incomplete;
      for (const packageName of packages) {
        const guessed = open !== undefined;
        maybe.add({ kind: "external", name, packageName, whole: false, guessed });
      }
      for (const target of modules) {
        const wanted = { table: target, name, isStar: open !== undefined };
        if (!visited.has(target)) pending.push(wanted);
      }
    }
    if (found.items.length > 0) return found.items;
    // Con un `export *` que no se sabe qué trae, tampoco se sabe que el nombre sea del paquete.
    return incomplete ? [] : maybe.items;
  }

  /** Lo que trae un import. Lo que haya que buscar en otro módulo se deja en `pending`. */
  private follow(
    table: ModuleTable,
    binding: ImportBinding,
    found: Found,
    pending: Wanted[],
  ): void {
    const { imported, local } = binding;
    const specifier = this.tables.targetOf(table, binding);
    // El submódulo se trae entero.
    const isWhole = specifier !== binding.specifier;
    const resolution = this.tables.resolve(table, specifier);
    if (resolution?.kind === "external") {
      const whole = isWhole || imported === "*" || imported === "default";
      const { packageName } = resolution;
      found.add({ kind: "external", name: whole ? local : imported, packageName, whole });
    }
    for (const target of this.tables.analyzed(resolution)) {
      if (isWhole || imported === "*") found.add({ kind: "module", table: target });
      else pending.push({ table: target, name: imported, isStar: false });
    }
  }

  /** Un nombre que puede venir de lo que el módulo se lleva entero. `null`: de ahí no viene. */
  private fromStars(table: ModuleTable, name: string): Entity[] | null {
    if (!table.imports.has("*")) return null;
    let known = this.starred.get(table);
    if (!known) {
      known = new Map();
      this.starred.set(table, known);
    }
    let found = known.get(name);
    if (!found) {
      const { modules, packages, incomplete } = this.tables.takenBy(table);
      if (!this.steps.spend(modules.length + packages.length)) return null;
      const maybe = new Found();
      const guessed = table.extraction.open !== undefined;
      for (const packageName of packages) {
        maybe.add({ kind: "external", name, packageName, whole: false, guessed });
      }
      const pending = modules.map((target) => ({ table: target, name, isStar: true }));
      found = this.followExports(pending, new Found(), incomplete ? new Found() : maybe);
      known.set(name, found);
    }
    return found.length > 0 ? found : null;
  }

  /** Lo que trae un nombre importado, buscado una sola vez. */
  private imported(table: ModuleTable, name: string): Entity[] | null {
    const bindings = table.imports.get(name);
    if (!bindings) return null;
    let known = this.bound.get(table);
    if (!known) {
      known = new Map();
      this.bound.set(table, known);
    }
    let found = known.get(name);
    if (!found) {
      found = this.followImports(table, bindings);
      known.set(name, found);
    }
    return found;
  }

  private followImports(table: ModuleTable, bindings: readonly ImportBinding[]): Entity[] {
    const found = new Found();
    for (const binding of bindings) {
      if (!this.steps.spend()) return [];
      const pending: Wanted[] = [];
      this.follow(table, binding, found, pending);
      for (const { table: target, name } of pending) {
        for (const entity of this.exportsOf(target, name)) found.add(entity);
      }
    }
    return found.items;
  }

  /**
   * Un nombre suelto: en los `namespace` que contienen a quien lo usa, en lo importado, en el módulo
   * y en lo que este se lleva entero de otros. Lo importado va antes: `const a = require("…")` es
   * también una constante, y lo que interesa es de dónde viene. `null`: no está en el proyecto, es un
   * global.
   */
  lookup(
    table: ModuleTable,
    from: SymbolId | ModuleId,
    name: string,
    accepts: (group: Group) => boolean,
  ): Entity[] | null {
    for (let group = this.tables.groupOf(from); group; group = group.parent) {
      this.steps.spend();
      if (!group.isNamespace) continue;
      const member = group.members.get(name);
      if (member && accepts(member)) return [{ kind: "group", group: member, members: "all" }];
    }
    const imported = this.imported(table, name);
    if (imported) return imported;
    const group = table.names.get(name);
    return group ? [{ kind: "group", group, members: "all" }] : this.fromStars(table, name);
  }

  /**
   * El miembro de cada cosa. `unknown`: alguna es una constante o un campo, y no se sabe qué tiene.
   * `doubtful`: algo que no se sabe qué es podría tener otro que mande. `side`: cuáles de una clase
   * se ven desde su nombre.
   */
  members(
    entities: readonly Entity[],
    name: string,
    inherited: boolean,
    side: Members,
    /** Las bases mandan de izquierda a derecha, y no por lo cerca que estén. */
    isOrdered: boolean,
  ) {
    const found = new Found();
    let unknown = false;
    let doubtful = false;
    const seen = new Set<ModuleTable>();
    const pending = [...entities];
    for (let entity = pending.pop(); entity; entity = pending.pop()) {
      if (!this.steps.spend()) return { entities: [], unknown: false, doubtful };
      if (entity.kind === "external") {
        const { packageName, whole } = entity;
        const full = whole ? name : `${entity.name}.${name}`;
        const { guessed } = entity;
        found.add({
          kind: "external",
          name: full,
          packageName,
          whole: false,
          ...(guessed && { guessed }),
        });
      } else if (entity.kind === "module") {
        const { table } = entity;
        if (seen.has(table)) continue;
        seen.add(table);
        const exported = this.exportsOf(table, name);
        for (const item of exported) found.add(item);
        // `module.exports = Store`: lo suyo es lo de la clase.
        if (exported.length === 0 && table.exports.has("default")) {
          for (const item of this.exportsOf(table, "default")) pending.push(item);
        }
      } else if (entity.group.isHolder) unknown = true;
      else if (isOrdered && inherited && canInherit(entity.group)) {
        const member = this.classMember(entity.group, name, side, false, true);
        doubtful ||= member.doubtful;
        for (const item of member.found) found.add(item);
      } else {
        const level = [entity.group];
        for (const item of this.nearestMember(level, name, side, inherited)) found.add(item);
      }
    }
    return { entities: found.items, unknown, doubtful };
  }

  /** El miembro de ese nombre que tiene el grupo mismo, si se ve desde ese lado. */
  private member(group: Group, name: string, side: Members): Entity[] {
    const member = group.members.get(name);
    if (!member) return [];
    const isSeen =
      (side !== "instance" && member.hasStatic) || (side !== "static" && member.hasInstance);
    return isSeen ? [{ kind: "group", group: member, members: side }] : [];
  }

  /** ¿Declara la clase, o alguna de las que hereda, un método con ese nombre? */
  hasMethod(start: Group, name: string): boolean {
    const seen = new Set<Group>();
    const pending = [start];
    for (let group = pending.pop(); group; group = pending.pop()) {
      if (seen.has(group)) continue;
      seen.add(group);
      if (!this.steps.spend(LEVEL_COST + group.bases.size)) return true;
      if (group.members.get(name)?.hasMethod) return true;
      for (const base of group.bases) pending.push(base);
    }
    return false;
  }

  /** Sin orden entre las bases: gana el nivel más cercano, y con varios en él no se sabe cuál. */
  nearestMember(
    level: readonly Group[],
    name: string,
    side: Members,
    inherited: boolean,
  ): Entity[] {
    const seen = new Set<Group>();
    for (let current = [...level]; current.length > 0; ) {
      const found: Entity[] = [];
      const next = new Set<Group>();
      for (const group of current) {
        if (!this.steps.spend(LEVEL_COST + group.bases.size)) return [];
        if (seen.has(group)) continue;
        seen.add(group);
        for (const item of this.member(group, name, side)) found.push(item);
        if (inherited) for (const base of group.bases) next.add(base);
      }
      if (found.length > 0) return found;
      current = [...next];
    }
    return [];
  }

  /**
   * El miembro más cercano de una clase: el suyo, y si no, el de cada rama de lo que hereda, de
   * izquierda a derecha. Con varias ramas que lo tienen no se sabe cuál manda, salvo con
   * `isOrdered`: la de la izquierda, o la que sustituye a las demás. `doubtful`: antes de la que
   * manda hay una base que no se sabe cuál es, y podría tenerlo. Con `skipOwn`, desde la de encima.
   */
  classMember(start: Group, name: string, side: Members, skipOwn: boolean, isOrdered = false) {
    const found = new Found();
    /** De cada clase que lo tiene: cuál, lo suyo y si antes había una base desconocida. */
    const holders: { group: Group; items: Entity[]; doubtful: boolean }[] = [];
    let doubtful = false;
    /** Se ha pasado ya por una base que no se sabe cuál es. */
    let unknown = false;
    const seen = new Set<Group>();
    const pending: (Group | null)[] = [start];
    for (let group = pending.pop(); group !== undefined; group = pending.pop()) {
      if (group === null) {
        unknown = true;
        continue;
      }
      if (!this.steps.spend(LEVEL_COST + group.bases.size)) return { found: [], doubtful };
      if (seen.has(group)) continue;
      seen.add(group);
      const own = skipOwn && group === start ? [] : this.member(group, name, side);
      if (own.length > 0) {
        if (found.items.length === 0) doubtful = unknown;
        for (const item of own) found.add(item);
        holders.push({ group, items: own, doubtful: unknown });
        continue;
      }
      // Al revés, que es como salen de la pila.
      const bases = [...group.bases];
      for (let at = bases.length; at >= 0; at -= 1) {
        const base = bases[at];
        if (base) pending.push(base);
        if (at === group.unknownBaseAt) pending.push(null);
      }
    }
    const first = isOrdered && holders.length > 1 ? this.unshadowed(holders) : null;
    if (first) return { found: first.items, doubtful: first.doubtful };
    return { found: found.items, doubtful };
  }

  /** La primera de las que lo tienen que no quede tapada por otra que hereda de ella. */
  private unshadowed<T extends { group: Group }>(holders: readonly T[]): T | null {
    const above = new Set<Group>();
    const pending = holders.flatMap(({ group }) => [...group.bases]);
    for (let group = pending.pop(); group; group = pending.pop()) {
      if (above.has(group)) continue;
      if (!this.steps.spend(LEVEL_COST + group.bases.size)) return null;
      above.add(group);
      for (const base of group.bases) pending.push(base);
    }
    return holders.find(({ group }) => !above.has(group)) ?? null;
  }

  /** Los símbolos que valen de cada cosa. Llamar a un módulo es llamar a su `default`. */
  symbols(entities: readonly Entity[], role: Role): ExtractedSymbol[] {
    const found = new Map<SymbolId, ExtractedSymbol>();
    const seen = new Set<ModuleTable>();
    const pending = [...entities];
    for (let entity = pending.pop(); entity; entity = pending.pop()) {
      if (!this.steps.spend()) return [];
      if (entity.kind === "group") {
        const symbol = this.pick(entity.group, role, entity.members);
        if (symbol) found.set(symbol.id, symbol);
      } else if (entity.kind === "module" && !seen.has(entity.table)) {
        seen.add(entity.table);
        if (entity.table.exports.has("default")) {
          for (const item of this.exportsOf(entity.table, "default")) pending.push(item);
        }
      }
    }
    return [...found.values()].sort((a, b) => this.tables.compareSymbols(a.id, b.id));
  }
}

/** Sin repetidos. */
class Found {
  readonly items: Entity[] = [];
  private readonly seen = new Set<unknown>();

  add(entity: Entity): void {
    let key: unknown;
    if (entity.kind === "group") key = entity.group;
    else if (entity.kind === "module") key = entity.table;
    else key = `${entity.packageName} ${entity.name}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.items.push(entity);
  }
}
