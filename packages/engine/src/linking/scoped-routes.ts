// Las rutas de los lenguajes que ven los tipos por su espacio de nombres (R13 a R18 de la 3.4): las
// de las clases controlador, que se heredan entre archivos, y las declaradas con llamadas, cuyos
// enrutadores se entregan de un método a otro. Las constantes se buscan como cualquier nombre.

import type {
  ExtractedSymbol,
  PathPiece,
  RawReference,
  RouteTemplate,
  ScopedAction,
  ScopedMount,
  ScopedReturn,
  ScopedRoute,
} from "../adapters/types";
import type { Endpoint, SymbolId } from "../model/project";
import type { Names } from "./names";
import type { Routes } from "./routes";
import type { Place, Scoped } from "./scoped";
import type { Steps } from "./steps";
import type { Group, ModuleTable, Tables } from "./tables";

const MAX_PATH = 1_000;
/** Rutas distintas de una clase. */
const MAX_CLASS_ROUTES = 64;
/** Constantes unas dentro de otras, y clases unas encima de otras. */
const MAX_DEPTH = 8;
const MAX_LEVELS = 64;

/** Lo que un método pone delante de lo que recibe. */
interface Composed {
  path: string;
  isSure: boolean;
  /** Métodos unos dentro de otros. */
  depth: number;
}

/** Un paso ya mirado: un prefijo, o el método al que se llama y si es seguro que sea ese. */
type Step = { path: string; isSure: boolean } | { id: SymbolId; isSure: boolean };

/** Un método a medio componer, con lo que pide el algoritmo de Tarjan. */
interface Visit {
  id: SymbolId;
  steps: Step[];
  /** El paso que toca mirar. */
  at: number;
  order: number;
  low: number;
  callsItself: boolean;
}

interface Resolved {
  text: string;
  isExact: boolean;
}

interface Template extends Resolved {
  raw: string;
}

interface Info {
  /** El nombre con el que sale en la ruta; `null`: ninguna parte es del marco. */
  name: string | null;
  isMarked: boolean;
  isExcluded: boolean;
  hasBase: boolean;
  routes: Template[];
  area: string | null;
}

/** Lo escrito en un método, y en cuál: sus nombres se leen desde él. */
type Written<T> = T & { from: SymbolId };

interface Action {
  written: ScopedAction;
  symbol: ExtractedSymbol;
  /** Sus atributos, si son del marco, y los de los métodos que sustituye. */
  verbs: Written<ScopedAction["verbs"][number]>[];
  routes: Written<RouteTemplate>[];
  name: string;
  /** El nombre escrito con una constante que no se conoce. */
  isNameDoubtful: boolean;
  isRenamed: boolean;
  isExcluded: boolean;
  /** No se sabe seguro a qué método sustituye, o si lo sustituyen. */
  isDoubtful: boolean;
}

/** Un método que otro de más abajo puede sustituir. */
interface Target {
  depth: number;
  action: Action;
}

const OVERRIDABLE: ReadonlySet<string> = new Set(["virtual", "override", "abstract"]);
/** Sobrecargas con el mismo número de parámetros que se comparan. */
const MAX_OVERLOADS = 16;

export class ScopedRoutes {
  private readonly tables: Tables;
  private readonly names: Names;
  private readonly scoped: Scoped;
  private readonly routes: Routes;
  private readonly steps: Steps;
  private readonly constants = new Map<SymbolId, PathPiece[]>();
  private readonly values = new Map<SymbolId, Resolved | null>();
  private readonly infos = new Map<Group, Info>();
  private readonly actions = new Map<Group, Action[]>();
  /** Lo que devuelve cada método que recibe un sitio de rutas. */
  private readonly returns = new Map<SymbolId, ScopedReturn>();
  private readonly composed = new Map<SymbolId, Composed>();
  /** Los que alguien del proyecto llama o pasa a otro sitio. */
  private readonly called = new Set<SymbolId>();
  private readonly hosted: [ModuleTable, ScopedMount][] = [];
  private readonly seen = new Set<string>();
  /** Los que heredan de una clase de atributo. */
  private readonly attributes = new Set<SymbolId>();
  /** Falta alguna ruta por un tope. */
  missing = false;
  /** Falta alguna que no se puede leer: las rutas convencionales. */
  unread = false;

  constructor(tables: Tables, names: Names, scoped: Scoped, routes: Routes, steps: Steps) {
    this.tables = tables;
    this.names = names;
    this.scoped = scoped;
    this.routes = routes;
    this.steps = steps;
    for (const table of tables.modules) {
      for (const { symbol, pieces } of table.extraction.scoped?.routes.constants ?? []) {
        this.constants.set(symbol, pieces);
      }
      for (const returned of table.extraction.scoped?.routes.returns ?? []) {
        this.returns.set(returned.symbol, returned);
      }
    }
    for (const table of tables.modules) {
      for (const { kind, from, name } of table.extraction.references) {
        const suffix = table.extraction.scoped?.routes.framework.attributeSuffix;
        if (suffix && kind === "extends" && name.endsWith(suffix)) {
          this.attributes.add(from as SymbolId);
        }
      }
    }
    for (const table of tables.modules) this.readClasses(table);
    for (const table of tables.modules) this.mount(table);
    this.host();
  }

  /**
   * ¿Es del proyecto un atributo que se daba por hecho que era del marco? Una clase que se llama
   * igual solo cuenta si es un atributo: `Route` puede ser algo del dominio.
   */
  private isOwn(place: Place, name: string, suffix: string): boolean {
    if (this.scoped.typeOf(place, `${name}${suffix}`, 0) !== null) return true;
    const groups = this.scoped.typeOf(place, name, 0)?.groups ?? [];
    return groups.some((group) =>
      this.levels(group).some((level) => level.symbols.some(({ id }) => this.attributes.has(id))),
    );
  }

  private readClasses(table: ModuleTable): void {
    const found = table.extraction.scoped?.routes;
    if (!found) return;
    const { space, attributeSuffix } = found.framework;
    const isImported = found.controllers.length > 0 && this.scoped.opens(table, space);
    for (const written of found.controllers) {
      const group = this.tables.groupOf(written.symbol);
      if (!group || !this.steps.spend()) continue;
      const place = this.scoped.placeOf(table, written.symbol);
      const isFramework = isImported || written.isQualified;
      const { guards } = written;
      const isShadowed = (names: readonly string[]) =>
        names.some((name) => this.isOwn(place, name, attributeSuffix));
      const info = this.infos.get(group) ?? {
        name: null,
        isMarked: false,
        isExcluded: false,
        hasBase: false,
        routes: [],
        area: null,
      };
      this.infos.set(group, info);
      // El nombre es el suyo, abra o no el archivo el espacio de nombres del marco.
      info.name = written.name;
      if (!isFramework) continue;
      info.isMarked ||= written.isMarked && !isShadowed(guards.marker);
      info.isExcluded ||= written.isExcluded;
      info.hasBase ||=
        written.hasFrameworkBase &&
        !guards.base.some((name) => this.scoped.typeOf(place, name, 0) !== null);
      if (!isShadowed(guards.routes)) {
        for (const route of written.routes) info.routes.push(this.template(place, route));
      }
      if (!isShadowed(guards.area)) info.area ??= written.area;
    }
    if (found.actions.length === 0) return;
    const isUsed = this.scoped.opens(table, space);
    for (const written of found.actions) {
      const symbol = this.tables.symbol(written.symbol);
      const group = symbol && this.tables.groupOf(symbol.parentId ?? table.id);
      if (!symbol || !group || !this.steps.spend()) continue;
      const place = this.scoped.placeOf(table, symbol.id);
      const isFramework =
        (isUsed || written.isQualified) &&
        !written.guards.some((name) => this.isOwn(place, name, attributeSuffix));
      const from = symbol.id;
      const renamed =
        isFramework && written.nameTemplate ? this.resolve(place, written.nameTemplate) : null;
      const action: Action = {
        written,
        symbol,
        verbs: isFramework ? written.verbs.map((verb) => ({ ...verb, from })) : [],
        routes: isFramework ? written.routes.map((route) => ({ ...route, from })) : [],
        name: renamed?.text ?? written.name,
        isNameDoubtful: renamed?.isExact === false,
        isRenamed: written.isRenamed === true,
        isExcluded: written.isExcluded,
        isDoubtful: false,
      };
      const same = this.actions.get(group);
      if (same) same.push(action);
      else this.actions.set(group, [action]);
    }
  }

  /**
   * La tubería del `Configure` de una clase de arranque es la aplicación, salvo que alguien en el
   * proyecto llame o pase el método: entonces cuelga de donde lo diga eso. La de otra clase se queda
   * sin montar, y sus rutas salen probables.
   */
  private host(): void {
    if (this.hosted.length === 0) return;
    const startups = this.startups();
    for (const [table, { child, host }] of this.hosted) {
      if (child.kind !== "router" || !host || this.called.has(host)) continue;
      const parent = this.tables.symbol(host)?.parentId;
      const group = parent ? this.tables.groupOf(parent) : null;
      if (!group || !startups.has(group)) continue;
      if (!this.steps.spend()) return;
      this.routes.attach(this.routes.local(table, child.name), null, "/", true);
    }
  }

  /**
   * Las clases de arranque y aquellas de las que heredan, donde puede estar escrito su `Configure`.
   * Cada clase se recorre una vez.
   */
  private startups(): Set<Group> {
    const roots: Group[] = [];
    /** Las que heredan del tipo de arranque del marco: las que heredan de ellas también lo son. */
    const marked: Group[] = [];
    for (const table of this.tables.modules) {
      const found = table.extraction.scoped?.routes;
      for (const { symbol, base } of found?.startups ?? []) {
        const group = this.tables.groupOf(symbol);
        if (!group || !this.steps.spend()) continue;
        if (base === null) roots.push(group);
        else if (this.scoped.typeOf(this.scoped.placeOf(table, symbol), base, 0) === null) {
          marked.push(group);
        }
      }
      for (const { type, from } of found?.started ?? []) {
        const types = this.scoped.typeOf(this.scoped.placeOf(table, from), type.name, type.arity);
        const [group] = types?.groups ?? [];
        if (types?.groups.length === 1 && group) roots.push(group);
      }
    }
    for (const group of this.closure(marked, this.derived(marked.length > 0))) roots.push(group);
    return this.closure(roots, (group) => group.bases);
  }

  /** Las que heredan directamente de cada clase. */
  private derived(isNeeded: boolean): (group: Group) => Iterable<Group> {
    const found = new Map<Group, Group[]>();
    const seen = new Set<Group>();
    for (const table of isNeeded ? this.tables.modules : []) {
      for (const { kind, from } of table.extraction.references) {
        if (kind !== "extends" && kind !== "implements") continue;
        const group = this.tables.groupOf(from as SymbolId);
        if (!group || seen.has(group) || !this.steps.spend(1 + group.bases.size)) continue;
        seen.add(group);
        for (const base of group.bases) {
          const same = found.get(base);
          if (same) same.push(group);
          else found.set(base, [group]);
        }
      }
    }
    return (group) => found.get(group) ?? [];
  }

  private closure(from: readonly Group[], next: (group: Group) => Iterable<Group>): Set<Group> {
    const found = new Set<Group>();
    const pending = [...from];
    for (let group = pending.pop(); group; group = pending.pop()) {
      if (found.has(group) || !this.steps.spend()) continue;
      found.add(group);
      for (const other of next(group)) pending.push(other);
    }
    return found;
  }

  /** Los enrutadores declarados con llamadas y a quién se entregan. */
  private mount(table: ModuleTable): void {
    for (const written of table.extraction.scoped?.routes.mounts ?? []) {
      if (!this.steps.spend()) return;
      if (written.host) {
        this.hosted.push([table, written]);
        continue;
      }
      if (written.isBranch && written.child.kind === "call") {
        const found = this.scoped.call(table, written.child.reference);
        for (const target of found?.targets ?? []) {
          if (target.kind === "symbol") this.called.add(target.id);
        }
        continue;
      }
      if (written.result) {
        this.mountResult(table, written, written.result);
        continue;
      }
      let child = written.child.kind === "router" ? written.child.name : null;
      let owner = table;
      let isSure = !written.isDoubtful;
      if (written.child.kind === "call") {
        const found = this.scoped.call(table, written.child.reference);
        const [target] = found?.targets ?? [];
        if (found?.targets.length !== 1 || target?.kind !== "symbol") continue;
        const symbol = this.tables.symbol(target.id);
        const its = symbol && this.tables.module(symbol.moduleId);
        if (!its) continue;
        owner = its;
        child = `/f${target.id}`;
        // Llamarse a sí mismo no dice de dónde viene.
        if (target.id !== written.from) this.called.add(target.id);
        // Solo por el nombre del método no se sabe que sea ese.
        isSure &&=
          found.confidence === "exact" ||
          this.scoped.isExtensionCall(table, written.child.reference, target.id);
      }
      if (child === null) continue;
      const place = this.scoped.placeOf(table, written.from);
      const prefix = written.template
        ? this.resolve(place, written.template)
        : { text: "", isExact: true };
      this.routes.attach(
        this.routes.local(owner, child),
        written.router === null ? null : this.routes.local(table, written.router),
        pathOf(prefix.text),
        prefix.isExact && isSure,
      );
    }
  }

  /**
   * El enrutador que devuelve una llamada: el que recibió, con los prefijos que le haya puesto. Si no
   * se sabe qué método es o qué devuelve, cuelga del mismo sin darlo por seguro.
   */
  private mountResult(table: ModuleTable, written: ScopedMount, reference: RawReference): void {
    if (written.child.kind !== "router") return;
    const found = this.scoped.call(table, reference);
    const [target] = found?.targets ?? [];
    let path = "";
    let isSure = false;
    if (found?.targets.length === 1 && target?.kind === "symbol" && this.returns.has(target.id)) {
      const composed = this.composedOf(target.id);
      path = composed.path;
      // Solo por el nombre del método no se sabe que sea ese.
      isSure =
        composed.isSure &&
        (found.confidence === "exact" || this.scoped.isExtensionCall(table, reference, target.id));
    }
    this.routes.attach(
      this.routes.local(table, written.child.name),
      written.router === null ? null : this.routes.local(table, written.router),
      pathOf(path),
      isSure,
    );
  }

  /**
   * El prefijo que pone un método que devuelve un sitio de rutas, con los de aquellos por los que
   * pasa. Los que se llaman en círculo no dicen cuál es: se quedan sin prefijo y sin darse por
   * seguros, se empiece por el que se empiece. Con más de `MAX_DEPTH` llamadas unas dentro de otras
   * tampoco es seguro. Sin recursión y cada método una vez.
   */
  private composedOf(start: SymbolId): Composed {
    const visits = new Map<SymbolId, Visit>();
    /** Los que aún no se sabe en qué círculo están, y los que se están recorriendo. */
    const unsettled: Visit[] = [];
    const stack: Visit[] = [];
    const enter = (id: SymbolId) => {
      const order = visits.size;
      const steps = this.stepsOf(id);
      const visit = { id, steps, at: 0, order, low: order, callsItself: false };
      visits.set(id, visit);
      unsettled.push(visit);
      stack.push(visit);
    };
    if (!this.composed.has(start)) enter(start);
    for (let visit = stack.at(-1); visit; visit = stack.at(-1)) {
      const step = visit.steps[visit.at];
      visit.at += 1;
      if (step) {
        if (!("id" in step) || this.composed.has(step.id)) continue;
        const other = visits.get(step.id);
        if (!other) enter(step.id);
        else visit.low = Math.min(visit.low, other.order);
        visit.callsItself ||= other === visit;
        continue;
      }
      stack.pop();
      const caller = stack.at(-1);
      if (caller) caller.low = Math.min(caller.low, visit.low);
      if (visit.low !== visit.order) continue;
      // Desde él hasta el final están los que forman círculo con él.
      const members = unsettled.splice(unsettled.lastIndexOf(visit));
      if (members.length === 1 && !visit.callsItself) {
        this.composed.set(visit.id, this.compose(visit.id, visit.steps));
      } else {
        for (const { id } of members) this.composed.set(id, { path: "", isSure: false, depth: 0 });
      }
    }
    return this.composed.get(start) as Composed;
  }

  /** Los de un método, con sus nombres leídos desde él. */
  private stepsOf(id: SymbolId): Step[] {
    const symbol = this.tables.symbol(id);
    const table = symbol && this.tables.module(symbol.moduleId);
    if (!table) return [{ path: "", isSure: false }];
    const place = this.scoped.placeOf(table, id);
    return (this.returns.get(id)?.steps ?? []).map((step): Step => {
      if (!this.steps.spend()) return { path: "", isSure: false };
      if ("template" in step) {
        const { text, isExact } = this.resolve(place, step.template);
        return { path: text, isSure: isExact };
      }
      const found = this.scoped.call(table, step.call);
      const [target] = found?.targets ?? [];
      if (
        found?.targets.length !== 1 ||
        target?.kind !== "symbol" ||
        !this.returns.has(target.id)
      ) {
        return { path: "", isSure: false };
      }
      const isSure =
        found.confidence === "exact" || this.scoped.isExtensionCall(table, step.call, target.id);
      return { id: target.id, isSure };
    });
  }

  private compose(id: SymbolId, steps: readonly Step[]): Composed {
    let path = "";
    let isSure = this.returns.get(id)?.isDoubtful === false;
    let depth = 0;
    for (const step of steps) {
      const its = "id" in step ? (this.composed.get(step.id) as Composed) : { ...step, depth: -1 };
      isSure &&= step.isSure && its.isSure;
      path = `${path}/${its.path}`.slice(0, MAX_PATH);
      depth = Math.max(depth, its.depth + 1);
    }
    return { path: pathOf(path), isSure: isSure && depth <= MAX_DEPTH, depth };
  }

  private constant(place: Place, ref: string, depth: number): Resolved | null {
    const dot = ref.lastIndexOf(".");
    const name = ref.slice(dot + 1);
    let holder: Group | null = null;
    let doubtful = false;
    if (dot >= 0) {
      const owner = this.scoped.holderOf(place, ref.slice(0, dot).split(".", MAX_LEVELS));
      const [type] = owner?.groups ?? [];
      if (owner?.groups.length === 1 && type) {
        const [found] = this.names.classMember(type, name, "all", false).found;
        holder = found?.kind === "group" ? found.group : null;
        doubtful = owner.doubtful;
      }
    } else {
      for (let group = place.group; group && !holder; group = group.parent) {
        const [found] = this.names.classMember(group, name, "all", false).found;
        holder = found?.kind === "group" ? found.group : null;
        // De una base de fuera puede venir otra con ese nombre.
        if (!holder) doubtful ||= this.scoped.hasUnknownBase(group);
      }
    }
    /** Lo que vale la constante encontrada, sin dar por seguro que sea esa. */
    const seen = (value: Resolved | null) =>
      value && doubtful ? { ...value, isExact: false } : value;
    const symbol = holder?.symbols.find(({ id }) => this.constants.has(id));
    if (!symbol) return null;
    let value = this.values.get(symbol.id);
    if (value !== undefined) return seen(value);
    if (depth >= MAX_DEPTH) return null;
    // Mientras se resuelve, no se sabe: así una que se nombra a sí misma termina.
    this.values.set(symbol.id, null);
    const pieces = this.constants.get(symbol.id) as PathPiece[];
    const at = this.scoped.placeAt(symbol);
    value = at && this.join(at, pieces, depth + 1);
    this.values.set(symbol.id, value);
    return seen(value);
  }

  private join(place: Place, pieces: readonly PathPiece[], depth: number): Resolved {
    let text = "";
    let isExact = true;
    for (const piece of pieces) {
      if (!this.steps.spend()) return { text, isExact: false };
      let add: string;
      if ("text" in piece) add = piece.text;
      else {
        const found = piece.ref === "" ? null : this.constant(place, piece.ref, depth);
        add = found ? found.text : `{${piece.code}}`;
        isExact &&= found?.isExact ?? false;
      }
      if (text.length + add.length > MAX_PATH) return { text, isExact: false };
      text += add;
    }
    return { text, isExact };
  }

  private resolve(place: Place, { pieces }: RouteTemplate): Resolved {
    return this.join(place, pieces, 0);
  }

  private template(place: Place, written: RouteTemplate): Template {
    return { ...this.resolve(place, written), raw: written.raw };
  }

  /** Una ruta leída desde el método donde se escribió, que puede no ser el que la atiende. */
  private templateAt(from: SymbolId, written: RouteTemplate): Template | null {
    const symbol = this.tables.symbol(from);
    const table = symbol && this.tables.module(symbol.moduleId);
    return table ? this.template(this.scoped.placeOf(table, from), written) : null;
  }

  /** La clase y las que tiene encima, de abajo arriba. */
  private levels(group: Group): Group[] {
    const levels = [group];
    const seen = new Set(levels);
    for (let at: Group | undefined = group; at && levels.length < MAX_LEVELS; ) {
      at = undefined;
      for (const base of levels.at(-1)?.bases ?? []) {
        if (!this.steps.spend()) break;
        if (seen.has(base) || base.symbols[0]?.kind === "interface") continue;
        at = base;
        break;
      }
      if (at) {
        seen.add(at);
        levels.push(at);
      }
    }
    return levels;
  }

  /**
   * Las acciones de una clase y sus bases. La que sustituye a otra se queda con sus atributos; si no
   * se puede asegurar cuál sustituye, ninguna de ellas sale segura.
   */
  private actionsOf(levels: readonly Group[]): Action[] {
    const targets = new Map<string, Target[]>();
    for (const [depth, level] of levels.entries()) {
      for (const action of this.actions.get(level) ?? []) {
        if (!this.steps.spend()) return [];
        if (!action.symbol.modifiers.some((word) => OVERRIDABLE.has(word))) continue;
        const key = overloadOf(action);
        const same = targets.get(key);
        if (!same) targets.set(key, [{ depth, action }]);
        else if (same.length < MAX_OVERLOADS * levels.length) same.push({ depth, action });
      }
    }
    const claimed = new Set<Action>();
    const doubtful = new Set<Action>();
    const signatures = new Set<string>();
    const found: Action[] = [];
    for (const [depth, level] of levels.entries()) {
      for (const action of this.actions.get(level) ?? []) {
        if (!this.steps.spend()) return found;
        if (claimed.has(action)) continue;
        // La de la base con la misma firma queda tapada.
        const signature = `${action.symbol.name}(${typesOf(action)})`.slice(0, MAX_PATH);
        if (signatures.has(signature)) continue;
        signatures.add(signature);
        const own = doubtful.has(action) ? { ...action, isDoubtful: true } : action;
        found.push(this.overridden(own, depth, targets, claimed, doubtful));
      }
    }
    return found;
  }

  /** El único sitio donde se decide a qué método sustituye otro. */
  private overridden(
    action: Action,
    depth: number,
    targets: ReadonlyMap<string, readonly Target[]>,
    claimed: Set<Action>,
    doubtful: Set<Action>,
  ): Action {
    let merged = action;
    let current = action;
    let at = depth;
    while (current.symbol.modifiers.includes("override")) {
      let best = 0;
      let picks: Target[] = [];
      for (const target of targets.get(overloadOf(current)) ?? []) {
        if (!this.steps.spend()) return merged;
        if (target.depth <= at || claimed.has(target.action)) continue;
        const score = likeness(current, target.action);
        if (score > best) {
          best = score;
          picks = [target];
        } else if (score === best && target.depth === picks[0]?.depth) picks.push(target);
      }
      const [pick] = picks;
      if (!pick) break;
      if (picks.length > 1) {
        for (const other of picks) doubtful.add(other.action);
        return { ...merged, isDoubtful: true };
      }
      claimed.add(pick.action);
      merged = {
        ...merged,
        verbs: this.capped([...merged.verbs, ...pick.action.verbs], verbKey),
        routes: this.capped([...merged.routes, ...pick.action.routes], routeKey),
        name: merged.isRenamed || !pick.action.isRenamed ? merged.name : pick.action.name,
        isNameDoubtful:
          merged.isRenamed || !pick.action.isRenamed
            ? merged.isNameDoubtful
            : pick.action.isNameDoubtful,
        isRenamed: merged.isRenamed || pick.action.isRenamed,
        isExcluded: merged.isExcluded || pick.action.isExcluded,
        isDoubtful: merged.isDoubtful || best === 1,
      };
      current = pick.action;
      at = pick.depth;
    }
    return merged;
  }

  /** Sin repetir y con el mismo tope que las de una clase. */
  private capped<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
    const found = new Map(items.map((item) => [keyOf(item), item]));
    this.missing ||= found.size > MAX_CLASS_ROUTES;
    return [...found.values()].slice(0, MAX_CLASS_ROUTES);
  }

  /**
   * Las rutas de una clase sin repetir y con tope: se cruzan con cada acción, y miles de partes de
   * un `partial` pueden traer miles.
   */
  private distinct(routes: readonly Template[]): Template[] {
    const found = new Map<string, Template>();
    for (const route of routes) {
      if (!this.steps.spend()) break;
      const key = `${route.isExact} ${route.text}`;
      if (found.has(key)) continue;
      if (found.size >= MAX_CLASS_ROUTES) {
        this.missing = true;
        break;
      }
      found.set(key, route);
    }
    return [...found.values()];
  }

  /** Las de los controladores declarados en un módulo, también las heredadas. */
  controllersOf(table: ModuleTable, add: (endpoint: Endpoint) => boolean): void {
    for (const written of table.extraction.scoped?.routes.controllers ?? []) {
      const group = this.tables.groupOf(written.symbol);
      const symbol = this.tables.symbol(written.symbol);
      // Un `partial` sale una vez, donde está su primera parte.
      if (!group || !symbol || this.seen.has(`${group.symbols[0]?.id}`)) continue;
      this.seen.add(`${group.symbols[0]?.id}`);
      const isPublic = group.symbols.some((it) => it.visibility === "public");
      const isAbstract = group.symbols.some((it) => it.modifiers.includes("abstract"));
      if (!isPublic || isAbstract || symbol.typeParameters.length > 0) continue;
      // El marco no descubre las anidadas en otra clase.
      const parent = symbol.parentId && this.tables.symbol(symbol.parentId);
      if (parent && parent.kind !== "namespace") continue;
      const levels = this.levels(group);
      const infos = levels.flatMap((level) => this.infos.get(level) ?? []);
      if (!infos.some(({ isMarked, hasBase }) => isMarked || hasBase)) continue;
      if (infos.some(({ isExcluded }) => isExcluded)) continue;
      const routes = this.distinct(infos.find((info) => info.routes.length > 0)?.routes ?? []);
      const area = infos.find((info) => info.area !== null)?.area ?? null;
      const name = this.infos.get(group)?.name ?? symbol.name;
      for (const action of this.actionsOf(levels)) {
        if (!this.steps.spend()) return;
        if (action.isExcluded) continue;
        if (!this.emit(action, { name, area, routes }, add)) return;
      }
    }
  }

  private emit(
    { written, symbol, verbs, routes, name, isNameDoubtful, isDoubtful }: Action,
    controller: { name: string; area: string | null; routes: readonly Template[] },
    add: (endpoint: Endpoint) => boolean,
  ): boolean {
    type Entry = Action["verbs"][number];
    const plain = verbs.filter(({ template }) => template === null);
    const entries: Entry[] = verbs.filter(({ template }) => template !== null);
    for (const template of routes) {
      const { from } = template;
      if (plain.length === 0) entries.push({ method: "ANY", template, isUnknown: false, from });
      else for (const verb of plain) entries.push({ ...verb, template, from });
    }
    if (routes.length === 0) entries.push(...plain);
    // Sin nada escrito, solo se llega a él si la ruta de la clase lleva su nombre.
    if (verbs.length === 0 && routes.length === 0) {
      // Sin `[Route]` en ningún sitio, se llega por una ruta convencional, que no se adivina.
      this.unread ||= controller.routes.length === 0;
      if (!controller.routes.some(({ raw }) => /\[action\]/i.test(raw))) return true;
      entries.push({ method: "ANY", template: null, isUnknown: false, from: symbol.id });
    }
    const table = this.tables.module(symbol.moduleId);
    const framework = table?.extraction.scoped?.routes.framework;
    if (!table || !framework) return true;
    const { slots } = framework;
    // Un atributo repetido no da otra ruta, y cruzarlo con las de la clase multiplica el trabajo.
    const unique = new Map<string, Omit<Entry, "template"> & { own: Template | null }>();
    for (const { template, ...entry } of entries) {
      if (!this.steps.spend()) return false;
      const own = template && this.templateAt(entry.from, template);
      unique.set(`${entry.method} ${entry.isUnknown} ${own?.raw} ${own?.text}`, { ...entry, own });
    }
    for (const { method, own, isUnknown } of unique.values()) {
      const isAbsolute = !!own && own.text.startsWith("/");
      let bases: readonly (Template | null)[] = isAbsolute ? [null] : controller.routes;
      if (bases.length === 0) {
        // Rutas convencionales: no se adivinan.
        if (!own) {
          this.unread = true;
          continue;
        }
        bases = [null];
      }
      for (const base of bases) {
        if (!this.steps.spend()) return false;
        let isExact =
          !isDoubtful && !isUnknown && (base?.isExact ?? true) && (own?.isExact ?? true);
        const fill = (text: string) =>
          text.replace(/\[[^[\]]{1,40}\]/g, (token) => {
            const key = token.toLowerCase();
            if (key === slots.controller) return controller.name;
            if (key === slots.action) {
              if (isNameDoubtful) isExact = false;
              return name;
            }
            if (key !== slots.area) return token;
            if (controller.area === null) isExact = false;
            return controller.area ?? token;
          });
        const tail = own?.text ?? "";
        const path = pathOf(fill(`${base?.text ?? ""}/${tail}`));
        const raw = [base?.raw, own?.raw].filter((part) => part !== undefined).join("/");
        const confidence = isExact ? "exact" : "inferred";
        const at = { path: table.path, span: written.span };
        const endpoint = { method, path, rawPath: raw.slice(0, MAX_PATH), at };
        if (!add({ ...endpoint, framework: framework.name, handlerId: symbol.id, confidence })) {
          return false;
        }
      }
    }
    return true;
  }

  /** La ruta declarada con una llamada, sin su prefijo, y quién la atiende. */
  route(table: ModuleTable, written: ScopedRoute) {
    const place = this.scoped.placeOf(table, written.from);
    if (written.guards.some((name) => this.scoped.typeOf(place, name, 0) !== null)) return null;
    const { text, isExact } = this.resolve(place, written.template);
    let handlerId: SymbolId | null = null;
    if (written.handler) {
      const found = this.scoped.call(table, written.handler);
      const [target] = found?.targets ?? [];
      if (found?.confidence === "exact" && target?.kind === "symbol") {
        handlerId = this.tables.symbol(target.id)?.callable ? target.id : null;
      }
    }
    return {
      method: written.method,
      path: pathOf(text),
      rawPath: written.template.raw,
      framework: table.extraction.scoped?.routes.framework.name ?? "",
      handlerId,
      isExact: isExact && written.isExact,
      at: { path: table.path, span: written.span },
    };
  }
}

const typesOf = ({ symbol }: Action): string =>
  (symbol.callable?.parameters ?? []).map(({ type }) => type?.text).join(",");

/** Por nombre y número de parámetros: solo entre estos puede uno sustituir a otro. */
const overloadOf = ({ symbol, written }: Action): string =>
  `${symbol.name}/${written.signature?.length ?? 0}`;

/**
 * Cuánto se parecen las firmas: 4, escritas igual; 3, iguales sin contar la nulabilidad; 2, la de la
 * base admite un parámetro de tipo; 1, no se sabe (un alias, un nombre calificado).
 */
function likeness(derived: Action, base: Action): number {
  if (typesOf(derived) === typesOf(base)) return 4;
  const own = derived.written.signature ?? [];
  const other = base.written.signature ?? [];
  if (own.every((type, at) => type !== null && type === other[at])) return 3;
  return own.every((type, at) => other[at] === null || type === other[at]) ? 2 : 1;
}

const routeKey = ({ raw, from }: Written<RouteTemplate>): string => `${from} ${raw}`;

const verbKey = ({ method, isUnknown, template, from }: Action["verbs"][number]): string =>
  template ? `${method} ${isUnknown} ${from} ${template.raw}` : `${method} ${isUnknown}`;

/** Empieza por `/`, sin barras repetidas ni final. Una pasada. */
function pathOf(text: string): string {
  const path = `/${text.split("/").filter(Boolean).join("/")}`;
  return path.slice(0, MAX_PATH);
}
