// A qué lleva un nombre: exportaciones, imports, ámbitos, miembros y herencia (R18 a R24 de la 1.4).
// Nada es recursivo: las cadenas pueden tener miles de eslabones y cerrarse en círculo.

import type { ExtractedSymbol } from "../adapters/types";
import type { ModuleId, SymbolId } from "../model/project";
import type { Steps } from "./steps";
import {
  type Group,
  type ImportBinding,
  isClassLike,
  type ModuleTable,
  type Tables,
} from "./tables";

export type Entity =
  | { kind: "group"; group: Group; members: Members }
  | { kind: "module"; table: ModuleTable }
  /** `whole`: el paquete entero, y no algo suyo. */
  | { kind: "external"; name: string; packageName: string | null; whole: boolean };

/** De los miembros de una clase, cuáles valen: `A.f()` solo ve los `static`, y `this.f()`, según. */
export type Members = "all" | Side;
type Side = "static" | "instance";

/** Para qué se busca el nombre. */
export type Role = "call" | "type";

const NOT_CALLABLE = new Set(["interface", "type-alias", "namespace", "enum"]);

/** Subir un nivel en la herencia cuesta más que mirar una exportación. */
const LEVEL_COST = 5;

export class Names {
  private readonly tables: Tables;
  private readonly steps: Steps;
  private readonly exported = new Map<ModuleTable, Map<string, Entity[]>>();
  private readonly bound = new Map<ModuleTable, Map<string, Entity[]>>();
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
    if (role === "call") return fits.find(({ kind }) => !NOT_CALLABLE.has(kind)) ?? null;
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
      found = this.followExports(table, name);
      known.set(name, found);
    }
    return found;
  }

  private followExports(from: ModuleTable, wanted: string): Entity[] {
    const found = new Found();
    /** Lo que quizá venga de un `export *` de un paquete, si no aparece en el proyecto. */
    const maybe = new Found();
    let incomplete = false;
    const seen = new Map<string, Set<ModuleTable>>();
    const pending = [{ table: from, name: wanted }];
    for (let next = pending.pop(); next; next = pending.pop()) {
      if (!this.steps.spend()) return [];
      const { table, name } = next;
      let visited = seen.get(name);
      if (!visited) {
        visited = new Set();
        seen.set(name, visited);
      }
      if (visited.has(table)) continue;
      visited.add(table);

      const entries = name === "*" ? undefined : table.exports.get(name);
      if (entries) {
        for (const { symbolId, from: specifier } of entries) {
          const group = symbolId === null ? null : this.tables.groupOf(symbolId);
          if (group) found.add({ kind: "group", group, members: "all" });
          else if (specifier !== null) {
            const again = table.reexports.get(name)?.get(specifier);
            if (again) this.follow(table, again, found, pending);
          }
        }
      } else if (name === "default") {
        // Un módulo de CommonJS se importa como `default`, y ningún `export *` lo lleva.
        found.add({ kind: "module", table });
      } else {
        const stars = this.tables.starsOf(table);
        const { modules, packages } = stars;
        if (!this.steps.spend(modules.length + packages.length)) return [];
        incomplete ||= stars.incomplete;
        for (const packageName of packages) {
          maybe.add({ kind: "external", name, packageName, whole: false });
        }
        for (const target of modules) {
          if (!visited.has(target)) pending.push({ table: target, name });
        }
      }
    }
    if (found.items.length > 0) return found.items;
    // Con un `export *` que no se sabe qué trae, tampoco se sabe que el nombre sea del paquete.
    return incomplete ? [] : maybe.items;
  }

  /** Lo que trae un import. Lo que haya que buscar en otro módulo se deja en `pending`. */
  private follow(
    table: ModuleTable,
    { specifier, imported, local }: ImportBinding,
    found: Found,
    pending: { table: ModuleTable; name: string }[],
  ): void {
    const resolution = this.tables.resolve(table, specifier);
    if (resolution?.kind === "external") {
      const whole = imported === "*" || imported === "default";
      const { packageName } = resolution;
      found.add({ kind: "external", name: whole ? local : imported, packageName, whole });
    }
    for (const target of this.tables.analyzed(resolution)) {
      if (imported === "*") found.add({ kind: "module", table: target });
      else pending.push({ table: target, name: imported });
    }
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
      const pending: { table: ModuleTable; name: string }[] = [];
      this.follow(table, binding, found, pending);
      for (const { table: target, name } of pending) {
        for (const entity of this.exportsOf(target, name)) found.add(entity);
      }
    }
    return found.items;
  }

  /**
   * Un nombre suelto: en los `namespace` que contienen a quien lo usa, en lo importado y en el
   * módulo. Lo importado va antes: `const a = require("…")` es también una constante, y lo que
   * interesa es de dónde viene. `null`: no está en el proyecto, es un global.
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
    return group ? [{ kind: "group", group, members: "all" }] : null;
  }

  /**
   * El miembro de cada cosa. `unknown`: alguna es una constante o un campo, y no se sabe qué tiene.
   */
  members(entities: readonly Entity[], name: string, inherited: boolean) {
    const found = new Found();
    let unknown = false;
    const seen = new Set<ModuleTable>();
    const pending = [...entities];
    for (let entity = pending.pop(); entity; entity = pending.pop()) {
      if (!this.steps.spend()) return { entities: [], unknown: false };
      if (entity.kind === "external") {
        const { packageName, whole } = entity;
        const full = whole ? name : `${entity.name}.${name}`;
        found.add({ kind: "external", name: full, packageName, whole: false });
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
      else {
        const level = [entity.group];
        for (const item of this.findMember(level, name, "static", inherited)) found.add(item);
      }
    }
    return { entities: found.items, unknown };
  }

  /** El miembro más cercano: en `level`, y si no, en aquello de lo que hereda, nivel a nivel. */
  findMember(level: Iterable<Group>, name: string, members: Side, inherited: boolean): Entity[] {
    const seen = new Set<Group>();
    for (let current = [...level]; current.length > 0; ) {
      const found: Entity[] = [];
      const next = new Set<Group>();
      for (const group of current) {
        if (!this.steps.spend(LEVEL_COST + group.bases.size)) return [];
        if (seen.has(group)) continue;
        seen.add(group);
        const member = group.members.get(name);
        if (member && (members === "static" ? member.hasStatic : member.hasInstance)) {
          found.push({ kind: "group", group: member, members });
        }
        if (inherited) for (const base of group.bases) next.add(base);
      }
      if (found.length > 0) return found;
      current = [...next];
    }
    return [];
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
