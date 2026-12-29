// A qué apunta cada referencia (R19 a R25 de la 1.4).

import type { ExtractedSymbol, RawReference } from "../adapters/types";
import type { Confidence, ModuleId, RelationTarget, SymbolId } from "../model/project";
import type { Entity, Members, Names, Role } from "./names";
import type { Steps } from "./steps";
import { canInherit, isClass, type ModuleTable, type Tables } from "./tables";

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
  /** Los módulos que cada archivo carga con sus imports, por cómo se piden. */
  private readonly loaded = new Map<ModuleTable, Set<string>>();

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
    if (!origin || !isClass(origin)) return null;
    const isType = reference.kind === "implements" || origin.kind === "interface";
    const found = this.find(table, reference, isType ? "type" : "call", false);
    const group = reference.kind === "extends" ? this.tables.groupOf(origin.id) : null;
    if (group) {
      const bases = (found?.targets ?? []).map((target) =>
        target.kind === "symbol" ? this.tables.groupOf(target.id) : null,
      );
      for (const base of bases) if (base) group.bases.add(base);
      // Lo que no es una clase del proyecto puede tener cualquier cosa.
      if (bases.length === 0 || bases.some((base) => !base || !canInherit(base))) {
        group.unknownBaseAt ??= group.bases.size;
        group.mayBringVerbs ||= reference.bringsNoVerbs !== true;
      }
    }
    return found;
  }

  call(table: ModuleTable, reference: Reference): Outcome | null {
    const role = table.extraction.open?.mayConstruct ? "construct" : "call";
    return this.find(table, reference, role, true);
  }

  /** ¿Todos los destinos son clases? Entonces llamarlas es crearlas. */
  areClasses({ targets }: Outcome): boolean {
    return targets.every((target) => {
      const symbol = target.kind === "symbol" ? this.tables.symbol(target.id) : null;
      return symbol !== null && isClass(symbol);
    });
  }

  private find(
    table: ModuleTable,
    reference: Reference,
    role: Role,
    inherited: boolean,
  ): Outcome | null {
    const { kind, from, name, receiver } = reference;
    const inherits = kind === "extends" || kind === "implements";
    if (receiver.kind === "type") {
      return kind === "calls" ? this.typed(table, reference, receiver.name) : null;
    }
    if (receiver.kind !== "none" && receiver.kind !== "name") {
      if (kind !== "calls") return null;
      if (receiver.kind === "expression") return this.byMethodName(table, reference);
      return this.inClass(table, reference, receiver.kind === "super");
    }

    let entities: Entity[] | null = null;
    let unknown = false;
    let doubtful = false;
    if (receiver.kind === "name") {
      const side = table.extraction.open?.seesStatic ? "all" : "static";
      const path = this.follow(table, from, receiver.name, inherited, side);
      if (path === undefined) return null;
      if (path) {
        ({ entities, unknown, doubtful } = path);
        if (!unknown && entities.length > 0) {
          const isOrdered = table.extraction.open !== undefined;
          const last = this.names.members(entities, name, inherited, side, isOrdered);
          ({ entities, unknown } = last);
          doubtful ||= last.doubtful;
        }
      }
    } else {
      entities = this.names.lookup(table, from, name, (g) => this.names.pick(g, role) !== null);
    }

    const isGuess =
      !!entities?.length && entities.every((it) => it.kind === "external" && it.guessed);
    // Un nombre que el lenguaje ya tiene no es del paquete que se trae con `*`.
    if (isGuess && receiver.kind === "none" && reference.builtinName) entities = null;

    if (!entities) {
      if (!inherits) return null;
      const full = receiver.kind === "name" ? `${receiver.name}.${name}` : name;
      const target = { kind: "external", name: full, packageName: null } as const;
      return { targets: [target], confidence: "inferred" };
    }
    // `a.b.f()` con `b` una constante: solo queda el nombre del método.
    if (unknown) return kind === "calls" ? this.byMethodName(table, reference) : null;
    let symbols = this.names.symbols(entities, role);
    // En un módulo abierto, lo que se hereda puede estar declarado como una interfaz.
    if (symbols.length === 0 && kind === "extends" && table.extraction.open) {
      symbols = this.names.symbols(entities, "type");
    }
    if (symbols.length > 0) return this.outcome(symbols, doubtful);
    if (!inherits) return null;
    const outside = exactly(
      entities.flatMap((entity): RelationTarget[] =>
        entity.kind === "external"
          ? [{ kind: "external", name: entity.name, packageName: entity.packageName }]
          : [],
      ),
    );
    // De un `*` no se sabe qué trae.
    if (outside && isGuess && outside.confidence === "exact") outside.confidence = "inferred";
    return outside;
  }

  /**
   * A qué lleva `a.b.c`. `null`: `a` es un global. `undefined`: con tantos tramos no es de nadie.
   */
  private follow(
    table: ModuleTable,
    from: SymbolId | ModuleId,
    dotted: string,
    inherited: boolean,
    side: Members,
  ) {
    const path = dotted.split(".", MAX_PARTS + 1);
    if (path.length > MAX_PARTS) return undefined;
    let entities: Entity[] | null = null;
    let used = 0;
    // `import a.b` da un nombre con puntos, que manda sobre su principio.
    for (let length = Math.min(path.length, MAX_JOINED); length > 1 && !entities; length -= 1) {
      const joined = path.slice(0, length).join(".");
      if (!table.imports.has(joined)) continue;
      entities = this.names.lookup(table, from, joined, () => true);
      used = length;
    }
    while (!entities && used < Math.min(path.length, MAX_JOINED)) {
      used += 1;
      entities = this.names.lookup(table, from, path.slice(0, used).join("."), () => true);
    }
    if (!entities) return null;
    let unknown = false;
    let doubtful = false;
    const isOrdered = table.extraction.open !== undefined;
    const whole = this.wholeImport(table, path.slice(0, used).join("."));
    for (let at = used; at < path.length; at += 1) {
      const next = this.names.members(entities, path[at] as string, inherited, side, isOrdered);
      ({ entities, unknown } = next);
      doubtful ||= next.doubtful;
      if (unknown) break;
      if (entities.length > 0) continue;
      const found = whole && this.submodule(table, [whole, ...path.slice(used, at + 1)].join("."));
      if (!found) break;
      entities = found.entities;
      doubtful ||= !found.isLoaded;
    }
    return { entities, unknown, doubtful };
  }

  /** De qué paquete es un nombre que lo trae entero, si el lenguaje llega así a sus submódulos. */
  private wholeImport(table: ModuleTable, local: string): string | null {
    if (!table.extraction.open?.bindsSubmodules) return null;
    const found = table.imports.get(local);
    return found?.find(({ imported }) => imported === "*")?.specifier ?? null;
  }

  /**
   * El submódulo de un paquete que el paquete no trae él mismo. Si este archivo no lo carga, no se
   * sabe que lo haya hecho alguien antes de usarlo.
   */
  private submodule(table: ModuleTable, specifier: string) {
    const resolution = this.tables.resolve(table, specifier);
    if (resolution?.kind !== "modules") return null;
    let loaded = this.loaded.get(table);
    if (!loaded) {
      loaded = new Set();
      for (const bindings of table.imports.values()) {
        for (const { specifier: from, submodule } of bindings) {
          loaded.add(from);
          if (submodule !== undefined) loaded.add(submodule);
        }
      }
      this.loaded.set(table, loaded);
    }
    const entities: Entity[] = this.tables
      .analyzed(resolution)
      .map((target) => ({ kind: "module", table: target }));
    return { entities, isLoaded: loaded.has(specifier) };
  }

  private outcome(symbols: readonly ExtractedSymbol[], doubtful: boolean): Outcome | null {
    const found = exactly(symbolTargets(symbols));
    if (found && doubtful && found.confidence === "exact") found.confidence = "inferred";
    return found;
  }

  /** `x.f()` con el tipo de `x` escrito. */
  private typed(table: ModuleTable, reference: Reference, type: string): Outcome | null {
    const path = this.follow(table, reference.from, type, true, "all");
    // Un global o de fuera: lo suyo no está en el proyecto.
    if (!path) return null;
    if (path.unknown) return this.byMethodName(table, reference);
    const classes = path.entities.flatMap((entity) =>
      entity.kind === "group" && canInherit(entity.group) ? [entity.group] : [],
    );
    if (classes.length === 0) {
      // Una variable o un alias: no se sabe de qué es.
      const isValue = path.entities.some((entity) => entity.kind === "group");
      return isValue ? this.byMethodName(table, reference) : null;
    }
    const side = table.extraction.open?.seesStatic ? "all" : "instance";
    let doubtful = path.doubtful;
    const found: Entity[] = [];
    for (const group of classes) {
      const isOrdered = table.extraction.open !== undefined;
      const member = this.names.classMember(group, reference.name, side, false, isOrdered);
      doubtful ||= member.doubtful;
      for (const item of member.found) found.push(item);
    }
    return this.outcome(this.names.symbols(found, "call"), doubtful);
  }

  /** `this.f()` y `super.f()`. */
  private inClass(table: ModuleTable, reference: Reference, isSuper: boolean): Outcome | null {
    const { from, name, isDoubtful } = reference;
    const { open } = table.extraction;
    let member: ExtractedSymbol | null = null;
    let owner = this.tables.symbol(from);
    while (owner && !isClass(owner)) {
      this.steps.spend();
      member = owner;
      owner = this.tables.symbol(owner.parentId);
    }
    const group = owner && this.tables.groupOf(owner.id);
    if (!group) return null;
    // Sin miembro es un bloque `static`.
    const isStatic = member === null || member.modifiers.includes("static");
    const side = open?.seesStatic ? "all" : isStatic ? "static" : "instance";
    if (open) {
      const { found, doubtful } = this.names.classMember(group, name, side, isSuper, true);
      // Un campo que tapa a un método: cuál de los dos se llama no está escrito.
      const isHidden = isDoubtful === true && this.names.hasMethod(group, name);
      return this.outcome(this.names.symbols(found, "call"), doubtful || isHidden);
    }
    // Con `class A extends A`, `super` no es la misma clase.
    const level = isSuper ? [...group.bases].filter((base) => base !== group) : [group];
    const found = this.names.nearestMember(level, name, side, true);
    return this.outcome(this.names.symbols(found, "call"), false);
  }

  byMethodName(table: ModuleTable, { name, builtinName, from }: Reference): Outcome | null {
    if (builtinName) return null;
    const shared = this.tables.methodsFor(table.extraction.module.language).get(name) ?? [];
    const own = this.tables.localMethodsFor(table.id, name);
    let count = shared.length + own.length;
    // Los privados de otra clase ni se ofrecen ni cuentan para el tope.
    const mine =
      count > MAX_CANDIDATES ? [] : this.tables.hiddenMethodsFor(from, name, MAX_CANDIDATES);
    const merged = mine.length === 0 ? null : this.withHidden([...shared, ...own], mine);
    count = merged?.length ?? count;
    if (count === 0) return null;
    if (count > MAX_CANDIDATES) {
      this.crowded += 1;
      return null;
    }
    this.steps.spend(count);
    const methods =
      merged === null && own.length === 0
        ? shared
        : (merged ?? [...shared, ...own]).sort((a, b) => this.tables.compareSymbols(a.id, b.id));
    const confidence = methods.length === 1 ? "inferred" : "ambiguous";
    return { targets: symbolTargets(methods), confidence };
  }

  /** Junta los privados que se ven: con sobrecargas de las dos clases, queda la primera. */
  private withHidden(open: ExtractedSymbol[], hidden: readonly ExtractedSymbol[]) {
    for (const symbol of hidden) {
      if (open.length > MAX_CANDIDATES) break;
      const at = open.findIndex((other) => this.tables.isSameMethod(other, symbol));
      const other = open[at];
      if (!other) open.push(symbol);
      else if (this.tables.compareSymbols(symbol.id, other.id) < 0) open[at] = symbol;
    }
    return open;
  }

  /**
   * De una llamada que no es segura, sin los métodos privados que desde ahí no se pueden llamar.
   * `null` si no queda ninguno.
   */
  callable(from: SymbolId | ModuleId, found: Outcome): Outcome | null {
    const targets = found.targets.filter((target) => {
      const symbol = target.kind === "symbol" ? this.tables.symbol(target.id) : null;
      return !symbol || this.tables.isCallableFrom(symbol, from);
    });
    if (targets.length === found.targets.length) return found;
    if (targets.length === 0) return null;
    return { targets, confidence: targets.length === 1 ? "inferred" : found.confidence };
  }
}
