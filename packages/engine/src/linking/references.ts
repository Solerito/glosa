// A qué apunta cada referencia (R19 a R25 de la 1.4).

import type { ExtractedSymbol, RawReference } from "../adapters/types";
import type { Confidence, RelationTarget, SymbolId } from "../model/project";
import type { Entity, Names, Role } from "./names";
import type { Steps } from "./steps";
import { isClassLike, type ModuleTable, type Tables } from "./tables";

/** Con más, un nombre de método no dice nada (R22). */
const MAX_CANDIDATES = 10;
/** `namespace A.B {}` es un solo símbolo: se prueba con los primeros tramos juntos. */
const MAX_JOINED = 8;
/** Un receptor con más tramos no es de nadie. */
const MAX_PARTS = 64;

export interface Outcome {
  targets: RelationTarget[];
  confidence: Confidence;
}

export type Reference = Omit<RawReference, "span">;

const symbolTargets = (symbols: readonly ExtractedSymbol[]): RelationTarget[] =>
  symbols.map(({ id }) => ({ kind: "symbol", id }));

const exactly = (targets: RelationTarget[]): Outcome | null =>
  targets.length === 0
    ? null
    : { targets, confidence: targets.length === 1 ? "exact" : "ambiguous" };

export class References {
  /** Las que no salen por tener demasiados candidatos. */
  crowded = 0;
  private readonly tables: Tables;
  private readonly names: Names;
  private readonly steps: Steps;

  constructor(tables: Tables, names: Names, steps: Steps) {
    this.tables = tables;
    this.names = names;
    this.steps = steps;
  }

  /**
   * Lo que hereda cada clase. Va antes que las llamadas, porque `this.f()` puede ser de otra clase,
   * y no mira lo heredado: si no, haría falta la herencia para saber la herencia.
   */
  inheritance(table: ModuleTable, reference: Reference): Outcome | null {
    const origin = this.tables.symbol(reference.from);
    // `function f() { return class extends B {} }`: quien hereda no es `f`.
    if (!origin || !isClassLike(origin)) return null;
    const isType = reference.kind === "implements" || origin.kind === "interface";
    const found = this.find(table, reference, isType ? "type" : "call", false);
    if (reference.kind === "extends") {
      const group = this.tables.groupOf(origin.id);
      for (const target of found?.targets ?? []) {
        const base = target.kind === "symbol" ? this.tables.groupOf(target.id) : null;
        if (base) group?.bases.add(base);
      }
    }
    return found;
  }

  call(table: ModuleTable, reference: Reference): Outcome | null {
    return this.find(table, reference, "call", true);
  }

  private find(
    table: ModuleTable,
    reference: Reference,
    role: Role,
    inherited: boolean,
  ): Outcome | null {
    const { kind, from, name, receiver } = reference;
    const inherits = kind === "extends" || kind === "implements";
    if (receiver.kind !== "none" && receiver.kind !== "name") {
      if (kind !== "calls") return null;
      if (receiver.kind === "expression") return this.byMethodName(table, reference);
      return this.inClass(from, name, receiver.kind === "super");
    }

    let entities: Entity[] | null = null;
    let unknown = false;
    if (receiver.kind === "name") {
      const path = receiver.name.split(".", MAX_PARTS + 1);
      if (path.length > MAX_PARTS) return null;
      let used = 0;
      while (!entities && used < Math.min(path.length, MAX_JOINED)) {
        used += 1;
        entities = this.names.lookup(table, from, path.slice(0, used).join("."), () => true);
      }
      for (const part of entities ? [...path.slice(used), name] : []) {
        ({ entities, unknown } = this.names.members(entities ?? [], part, inherited));
        if (unknown || entities.length === 0) break;
      }
    } else {
      entities = this.names.lookup(table, from, name, (g) => this.names.pick(g, role) !== null);
    }

    if (!entities) {
      if (!inherits) return null;
      const full = receiver.kind === "name" ? `${receiver.name}.${name}` : name;
      const target = { kind: "external", name: full, packageName: null } as const;
      return { targets: [target], confidence: "inferred" };
    }
    // `a.b.f()` con `b` una constante: solo queda el nombre del método.
    if (unknown) return kind === "calls" ? this.byMethodName(table, reference) : null;
    const symbols = this.names.symbols(entities, role);
    if (symbols.length > 0) return exactly(symbolTargets(symbols));
    if (!inherits) return null;
    return exactly(
      entities.flatMap((entity): RelationTarget[] =>
        entity.kind === "external"
          ? [{ kind: "external", name: entity.name, packageName: entity.packageName }]
          : [],
      ),
    );
  }

  /** `this.f()` y `super.f()`. */
  private inClass(from: SymbolId, name: string, isSuper: boolean): Outcome | null {
    let member: ExtractedSymbol | null = null;
    let owner = this.tables.symbol(from);
    while (owner && !isClassLike(owner)) {
      this.steps.spend();
      member = owner;
      owner = this.tables.symbol(owner.parentId);
    }
    const group = owner && this.tables.groupOf(owner.id);
    if (!group) return null;
    // Sin miembro es un bloque `static`.
    const isStatic = member === null || member.modifiers.includes("static");
    // Con `class A extends A`, `super` no es la misma clase.
    const level = isSuper ? [...group.bases].filter((base) => base !== group) : [group];
    const found = this.names.findMember(level, name, isStatic ? "static" : "instance", true);
    return exactly(symbolTargets(this.names.symbols(found, "call")));
  }

  private byMethodName(table: ModuleTable, { name, builtinName }: Reference): Outcome | null {
    if (builtinName) return null;
    const methods = this.tables.methodsFor(table.extraction.module.language).get(name) ?? [];
    if (methods.length === 0) return null;
    if (methods.length > MAX_CANDIDATES) {
      this.crowded += 1;
      return null;
    }
    this.steps.spend(methods.length);
    const confidence = methods.length === 1 ? "inferred" : "ambiguous";
    return { targets: symbolTargets(methods), confidence };
  }
}
