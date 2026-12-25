// Las rutas de los lenguajes que ven los tipos por su espacio de nombres (R13 a R18 de la 3.4): las
// de las clases controlador, que se heredan entre archivos, y las declaradas con llamadas, cuyos
// enrutadores se entregan de un método a otro. Las constantes se buscan como cualquier nombre.

import type {
  ExtractedSymbol,
  PathPiece,
  RouteTemplate,
  ScopedAction,
  ScopedRoute,
} from "../adapters/types";
import type { Endpoint, SymbolId } from "../model/project";
import type { Names } from "./names";
import type { Routes } from "./routes";
import type { Place, Scoped } from "./scoped";
import type { Steps } from "./steps";
import type { Group, ModuleTable, Tables } from "./tables";

const MAX_PATH = 1_000;
/** Constantes unas dentro de otras, y clases unas encima de otras. */
const MAX_DEPTH = 8;
const MAX_LEVELS = 64;
const ANY_ARITY = -1;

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

interface Action {
  written: ScopedAction;
  symbol: ExtractedSymbol;
  /** Sus atributos, si son del marco. */
  verbs: ScopedAction["verbs"];
  routes: RouteTemplate[];
}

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
  private readonly seen = new Set<string>();
  /** Los que heredan de una clase de atributo. */
  private readonly attributes = new Set<SymbolId>();
  /** Falta alguna ruta: rutas convencionales o un tope. */
  missing = false;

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
      const action: Action = {
        written,
        symbol,
        verbs: isFramework ? written.verbs : [],
        routes: isFramework ? written.routes : [],
      };
      const same = this.actions.get(group);
      if (same) same.push(action);
      else this.actions.set(group, [action]);
    }
  }

  /** Los enrutadores declarados con llamadas y a quién se entregan. */
  private mount(table: ModuleTable): void {
    for (const written of table.extraction.scoped?.routes.mounts ?? []) {
      if (!this.steps.spend()) return;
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

  private constant(place: Place, ref: string, depth: number): Resolved | null {
    const dot = ref.lastIndexOf(".");
    const name = ref.slice(dot + 1);
    let holder: Group | null = null;
    if (dot >= 0) {
      const owner = this.scoped.typeOf(place, ref.slice(0, dot), ANY_ARITY);
      const [type] = owner?.groups ?? [];
      if (owner?.groups.length === 1 && type) {
        const [found] = this.names.classMember(type, name, "all", false).found;
        holder = found?.kind === "group" ? found.group : null;
      }
    } else {
      for (let group = place.group; group && !holder; group = group.parent) {
        const [found] = this.names.classMember(group, name, "all", false).found;
        holder = found?.kind === "group" ? found.group : null;
      }
    }
    const symbol = holder?.symbols.find(({ id }) => this.constants.has(id));
    if (!symbol) return null;
    let value = this.values.get(symbol.id);
    if (value !== undefined) return value;
    if (depth >= MAX_DEPTH) return null;
    // Mientras se resuelve, no se sabe: así una que se nombra a sí misma termina.
    this.values.set(symbol.id, null);
    const pieces = this.constants.get(symbol.id) as PathPiece[];
    const at = this.scoped.placeAt(symbol);
    value = at && this.join(at, pieces, depth + 1);
    this.values.set(symbol.id, value);
    return value;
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

  /** Las acciones propias y heredadas. Una que sustituye a otra se queda con sus atributos. */
  private actionsOf(levels: readonly Group[]): Action[] {
    const found = new Map<string, Action>();
    /** Las que sustituyen a una de la base: heredan sus atributos. */
    const overriding = new Set<string>();
    for (const level of levels) {
      for (const action of this.actions.get(level) ?? []) {
        if (!this.steps.spend()) return [...found.values()];
        const types = action.symbol.callable?.parameters.map(({ type }) => type?.text) ?? [];
        const key = `${action.symbol.name}(${types.join(",")})`.slice(0, MAX_PATH);
        const derived = found.get(key);
        if (derived && overriding.has(key)) {
          const verbs = [...derived.verbs, ...action.verbs].slice(0, MAX_LEVELS);
          const routes = [...derived.routes, ...action.routes].slice(0, MAX_LEVELS);
          const isExcluded = derived.written.isExcluded || action.written.isExcluded;
          const written = { ...derived.written, isExcluded };
          found.set(key, { ...derived, written, verbs, routes });
          if (!action.symbol.modifiers.includes("override")) overriding.delete(key);
        } else if (!derived) {
          found.set(key, action);
          if (action.symbol.modifiers.includes("override")) overriding.add(key);
        }
      }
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
      // ASP.NET no descubre las anidadas en otra clase.
      const parent = symbol.parentId && this.tables.symbol(symbol.parentId);
      if (parent && parent.kind !== "namespace") continue;
      const levels = this.levels(group);
      const infos = levels.flatMap((level) => this.infos.get(level) ?? []);
      if (!infos.some(({ isMarked, hasBase }) => isMarked || hasBase)) continue;
      if (infos.some(({ isExcluded }) => isExcluded)) continue;
      const routes = infos.find((info) => info.routes.length > 0)?.routes ?? [];
      const area = infos.find((info) => info.area !== null)?.area ?? null;
      const name = this.infos.get(group)?.name ?? symbol.name;
      for (const action of this.actionsOf(levels)) {
        if (!this.steps.spend()) return;
        if (action.written.isExcluded) continue;
        if (!this.emit(action, { name, area, routes }, add)) return;
      }
    }
  }

  private emit(
    { written, symbol, verbs, routes }: Action,
    controller: { name: string; area: string | null; routes: readonly Template[] },
    add: (endpoint: Endpoint) => boolean,
  ): boolean {
    type Entry = ScopedAction["verbs"][number];
    const plain = verbs.filter(({ template }) => template === null);
    const entries: Entry[] = verbs.filter(({ template }) => template !== null);
    for (const template of routes) {
      if (plain.length === 0) entries.push({ method: "ANY", template, isUnknown: false });
      else for (const verb of plain) entries.push({ ...verb, template });
    }
    if (routes.length === 0) entries.push(...plain);
    // Sin nada escrito, solo se llega a él si la ruta de la clase lleva su nombre.
    if (verbs.length === 0 && routes.length === 0) {
      // Sin `[Route]` en ningún sitio, se llega por una ruta convencional, que no se adivina.
      this.missing ||= controller.routes.length === 0;
      if (!controller.routes.some(({ raw }) => /\[action\]/i.test(raw))) return true;
      entries.push({ method: "ANY", template: null, isUnknown: false });
    }
    const table = this.tables.module(symbol.moduleId);
    const place = table && this.scoped.placeOf(table, symbol.id);
    const framework = table?.extraction.scoped?.routes.framework;
    if (!table || !place || !framework) return true;
    const { slots } = framework;
    for (const { method, template, isUnknown } of entries) {
      const own = template && this.template(place, template);
      const isAbsolute = !!own && own.text.startsWith("/");
      let bases: readonly (Template | null)[] = isAbsolute ? [null] : controller.routes;
      if (bases.length === 0) {
        // Rutas convencionales: no se adivinan.
        if (!own) {
          this.missing = true;
          continue;
        }
        bases = [null];
      }
      for (const base of bases) {
        if (!this.steps.spend()) return false;
        let isExact = !isUnknown && (base?.isExact ?? true) && (own?.isExact ?? true);
        const fill = (text: string) =>
          text.replace(/\[[^[\]]{1,40}\]/g, (token) => {
            const key = token.toLowerCase();
            if (key === slots.controller) return controller.name;
            if (key === slots.action) return written.name;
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

/** Empieza por `/`, sin barras repetidas ni final. Una pasada. */
function pathOf(text: string): string {
  const path = `/${text.split("/").filter(Boolean).join("/")}`;
  return path.slice(0, MAX_PATH);
}
