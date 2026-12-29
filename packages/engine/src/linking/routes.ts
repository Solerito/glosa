// Pone a cada endpoint los prefijos de sus montajes, que suelen estar en otros archivos, y busca
// quien lo atiende (R8 a R13 y R25 de la 1.5). No conoce ningún marco: solo lo que dice cada
// adaptador de sus enrutadores y montajes. Nada es recursivo: los montajes pueden cerrarse en
// círculo.

import {
  type ExtractedEndpoint,
  type ExtractedSymbol,
  type FileExtraction,
  type HintedEndpoint,
  type HintedMount,
  type HintedVerbs,
  type LinkHints,
  MAX_ALIASES,
  type RawClass,
  type RawForward,
  type RawPlugin,
  type RawPrefix,
} from "../adapters/types";
import type { Endpoint, Span, SymbolId } from "../model/project";
import type { Names } from "./names";
import type { References } from "./references";
import type { Scoped } from "./scoped";
import { ScopedRoutes } from "./scoped-routes";
import { Steps } from "./steps";
import { type Group, isClass, type ModuleTable, type Tables } from "./tables";

/** En el proyecto, y de cada enrutador (R25). */
const MAX_ENDPOINTS = 20_000;
const MAX_PREFIXES = 100;
/** Lo que mide como mucho una ruta con sus prefijos. */
const MAX_PATH = 1_000;
/** Dónde está una función. */
interface Located {
  home: ModuleTable;
  key: string;
}

interface Prefix {
  path: string;
  /** Se conoce todo hasta la aplicación. */
  isComplete: boolean;
}

interface Edge {
  /** `null`: la aplicación misma. */
  parent: Router | null;
  path: string;
  isExact: boolean;
  /** Sustituye al prefijo propio del hijo en vez de sumarse delante. */
  replaces: boolean;
}

interface Router {
  framework: string | null;
  isRoot: boolean;
  /** Su propio prefijo, y en qué módulo está escrito. */
  own: { table: ModuleTable; prefix: RawPrefix } | null;
  /** Dónde se monta. */
  mounts: Edge[];
  /** A quién se entrega: registra en ellos lo que declaren. */
  passes: Router[];
  /** Es el que da llamar a la función de su nombre, y siempre ese. */
  isSure: boolean;
  /** El enrutador de la función cuyo resultado es este: lo que se le monta, se le monta también. */
  source: Router | null;
  /** No es seguro que sea lo que se le supone: ninguna de sus rutas lo es. */
  isGuessed: boolean;
  /** Es una función envuelta: montarlo es montar aquella, y en qué módulo se busca. */
  plugin: (RawPlugin & { table: ModuleTable }) | null;
  /** Se le entrega un enrutador en una llamada: lo suyo puede no ser lo que da llamarla. */
  isHandedTo: boolean;
  prefixes: Prefix[] | null;
  visiting: boolean;
  /** El siguiente montaje por mirar. */
  next: number;
}

const APP: readonly Prefix[] = [{ path: "/", isComplete: true }];

const hintsOf = (table: ModuleTable): FileExtraction & LinkHints => table.extraction;

/** En el orden en que se enseñan los verbos de una vista que hereda. */
const METHOD_ORDER: readonly Endpoint["method"][] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "ANY",
];

/** Lo que un nombre guarda de una llamada. */
interface Made {
  maker: string;
  isUnsure: boolean;
}

/** Lo que un módulo dice que es lo que da una llamada. */
interface Makes {
  /** Por el nombre del enrutador, a quién se llama; se quita al mirarlo. */
  pending: Map<string, Made>;
  /** Con qué nombre de enrutador se mira cada uno de los que salen sin ser un símbolo. */
  exported: Map<string, string>;
}

interface ViewVerbs {
  methods: Endpoint["method"][] | null;
  isOpen: boolean;
}

function join(prefix: string, path: string): { path: string; isWhole: boolean } {
  let full = prefix + path;
  if (prefix === "/" || prefix === "") full = path;
  else if (path === "/") full = prefix;
  if (full.length <= MAX_PATH) return { path: full, isWhole: true };
  const last = full.charCodeAt(MAX_PATH - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? MAX_PATH - 1 : MAX_PATH;
  return { path: full.slice(0, end), isWhole: false };
}

export class Routes {
  /** Se ha dejado algo fuera por un tope. */
  truncated = false;
  /** Hay rutas que no se pueden leer, sean cuantas sean. */
  unread = false;
  private readonly tables: Tables;
  private readonly names: Names;
  private readonly references: References;
  private readonly scoped: Scoped | null;
  private readonly steps: Steps;
  /** Los prefijos llevan su propia cuenta: se miden por lo que ocupan. */
  private readonly work = new Steps();
  private readonly routers = new Map<ModuleTable, Map<string, Router>>();
  /** Las constantes de ruta de cada módulo, por nombre. */
  private readonly constants = new Map<ModuleTable, Map<string, string>>();
  /** Los verbos de cada vista, por módulo. */
  private readonly verbs = new Map<ModuleTable, Map<SymbolId, HintedVerbs[]>>();
  /** Lo de cada vista en cada marco, preguntado una sola vez: la pueden usar miles de rutas. */
  private readonly views = new Map<string, ViewVerbs>();
  /** Los otros nombres de enrutadores de cada módulo. */
  private readonly aliases = new Map<ModuleTable, Map<string, string>>();
  private readonly made = new Map<ModuleTable, Makes>();
  /** Las funciones de cada módulo de las que se ve qué devuelven. */
  private readonly returned = new Map<ModuleTable, Set<string>>();
  /** Los nombres de cada módulo cuyo valor no es seguro. */
  private readonly unsure = new Map<ModuleTable, Set<string>>();
  /** A quién llama cada función de cada módulo para lo que devuelve. */
  private readonly forwards = new Map<ModuleTable, Map<string, RawForward[]>>();
  /** El único de cada función que no le da su nombre. */
  private readonly sole = new Map<ModuleTable, Map<string, string>>();
  /** Lo que guarda una función sin serlo. */
  private readonly callables = new Map<ModuleTable, Set<SymbolId>>();
  /** Los de todo un marco, sin repetidos. */
  private readonly globals = new Map<string, Map<string, Prefix>>();
  /** Lo que solo cuenta si nada dice el prefijo de un marco. */
  private readonly guesses = new Map<string, Map<string, Prefix>>();

  constructor(
    tables: Tables,
    names: Names,
    references: References,
    steps: Steps,
    scoped: Scoped | null = null,
  ) {
    this.tables = tables;
    this.names = names;
    this.references = references;
    this.scoped = scoped;
    this.steps = steps;
  }

  link(): Endpoint[] {
    this.addRouters();
    /** Lo envuelto se monta al final: antes hay que saber qué está montado en otro sitio. */
    const wrapped: [ModuleTable, HintedMount][] = [];
    for (const table of this.tables.modules) {
      // Si a un archivo se le quedaron rutas fuera, a esta lista también le faltan.
      this.truncated ||= table.extraction.diagnostics.some(
        ({ code, params }) => code === "limit-reached" && params.limit === "endpoints",
      );
      for (const mount of table.extraction.mounts as HintedMount[]) {
        if (mount.isWrapped) wrapped.push([table, mount]);
        else this.mount(table, mount);
      }
    }
    if (wrapped.length > 0) {
      const mounted = new Set<Router>();
      for (const names of this.routers.values()) {
        for (const router of names.values()) if (router.mounts.length > 0) mounted.add(router);
      }
      for (const [table, mount] of wrapped) this.mount(table, mount, mounted);
    }
    this.adopt();
    return this.endpoints();
  }

  private own(table: ModuleTable, name: string): Router {
    let names = this.routers.get(table);
    if (!names) {
      names = new Map();
      this.routers.set(table, names);
    }
    let found = names.get(name);
    if (!found) {
      found = {
        framework: null,
        isRoot: false,
        own: null,
        mounts: [],
        passes: [],
        isSure: this.returnedBy(table).has(name) && !this.unsureIn(table).has(name),
        source: null,
        isGuessed: false,
        plugin: null,
        isHandedTo: false,
        prefixes: null,
        visiting: false,
        next: 0,
      };
      names.set(name, found);
    }
    return found;
  }

  private returnedBy(table: ModuleTable): Set<string> {
    let found = this.returned.get(table);
    if (!found) {
      found = new Set(hintsOf(table).returned);
      this.returned.set(table, found);
    }
    return found;
  }

  private unsureIn(table: ModuleTable): Set<string> {
    let found = this.unsure.get(table);
    if (!found) {
      found = new Set(hintsOf(table).unsure);
      this.unsure.set(table, found);
    }
    return found;
  }

  private madeIn(table: ModuleTable): Makes {
    let found = this.made.get(table);
    if (found) return found;
    found = { pending: new Map(), exported: new Map() };
    const made = hintsOf(table).made ?? [];
    // Los nombres que ya son de una constante: el export que se llame igual es otra cosa.
    const taken = new Set(this.routers.get(table)?.keys());
    for (const { name, isExport } of made) if (!isExport) taken.add(name);
    for (const { name, maker, isExport, isUnsure = false } of made) {
      const key = isExport && taken.has(name) ? `:${name}` : name;
      if (isExport) found.exported.set(name, key);
      const known = found.pending.get(key);
      // Con dos funciones distintas, manda la última y no es seguro.
      const differs = known !== undefined && (known.isUnsure || known.maker !== maker);
      found.pending.set(key, { maker, isUnsure: isUnsure || differs });
    }
    this.made.set(table, found);
    return found;
  }

  /** El de ese nombre; si es lo que da una llamada, sabiendo ya de quién viene. */
  private known(table: ModuleTable, name: string): Router | undefined {
    const { pending } = this.madeIn(table);
    const made = pending.get(name);
    if (made !== undefined) {
      pending.delete(name);
      this.inherit(table, name, made);
    }
    return this.routers.get(table)?.get(name);
  }

  /** `libros = crear()`: `libros` es el enrutador que haya en `crear`, en el archivo que sea (R8). */
  private inherit(table: ModuleTable, name: string, { maker, isUnsure }: Made): void {
    const found = this.maker(table, maker);
    if (!found) return;
    const { router: source } = found;
    const router = this.own(table, name);
    if (router === source) return;
    router.source = source;
    router.own ??= source.own;
    router.isGuessed ||= isUnsure || found.isUnsure;
    // Con su tipo escrito ya se sabe que es un enrutador.
    if (router.framework) return;
    router.framework = source.framework;
    router.isRoot ||= source.isRoot;
    router.isGuessed ||= !source.isSure;
  }

  /** Dónde está una función y cómo se llama en su módulo. */
  private locate(table: ModuleTable, name: string): Located | null {
    // Con una `/` es de dentro de una función: está en este archivo.
    if (name.includes("/")) return { home: table, key: name };
    const symbol = this.symbol(table, name);
    const home = symbol && this.tables.module(symbol.moduleId);
    return home ? { home, key: symbol.qualifiedName } : null;
  }

  private forwardsIn(table: ModuleTable): Map<string, RawForward[]> {
    let found = this.forwards.get(table);
    if (!found) {
      found = new Map();
      for (const forward of hintsOf(table).forwards ?? []) {
        const same = found.get(forward.name);
        if (same) same.push(forward);
        else found.set(forward.name, [forward]);
      }
      this.forwards.set(table, found);
    }
    return found;
  }

  /** El enrutador de la función que se llama, o de aquella cuyo resultado devuelve. */
  private maker(table: ModuleTable, name: string): { router: Router; isUnsure: boolean } | null {
    const first = this.locate(table, name);
    if (!first) return null;
    let place: Located = first;
    let isUnsure = false;
    /** En círculo no llevan a nada. */
    const seen = new Set<string>();
    for (let step = 0; step < MAX_ALIASES; step += 1) {
      const mark = `${place.home.id} ${place.key}`;
      if (seen.has(mark)) return null;
      seen.add(mark);
      const forwards = this.forwardsIn(place.home).get(place.key);
      if (!forwards) break;
      let next: Located | null = null;
      for (const forward of forwards) {
        next = this.locate(place.home, forward.maker);
        if (!next) continue;
        isUnsure ||= forward.isUnsure === true;
        break;
      }
      if (!next) break;
      place = next;
    }
    const { home, key } = place;
    const names = this.routers.get(home);
    const isReturned = this.returnedBy(home).has(key);
    let found = names?.get(key);
    // Sin ver qué devuelve, el único enrutador que crea: el último recurso.
    const sole = this.soleIn(home).get(key);
    if (!isReturned && (!found?.framework || (found.isHandedTo && sole !== undefined))) {
      found = names?.get(sole ?? key);
    }
    if (found?.framework) return { router: found, isUnsure };
    // Devuelve el que recibe, sin saber aún qué es: lo que le monte dentro es de ahí.
    return isReturned ? { router: this.own(home, key), isUnsure } : null;
  }

  private soleIn(table: ModuleTable): Map<string, string> {
    let found = this.sole.get(table);
    if (!found) {
      found = new Map(hintsOf(table).sole?.map(({ maker, name }) => [maker, name]));
      this.sole.set(table, found);
    }
    return found;
  }

  /** `exports.libros = crear()` no declara ningún símbolo: se llega por el nombre con que sale. */
  private exported(table: ModuleTable, name: string): Router | undefined {
    const key = this.madeIn(table).exported.get(name);
    const found = key === undefined ? undefined : this.known(table, key);
    if (found) return found;
    const plugin = this.routers.get(table)?.get(name);
    return plugin?.plugin ? plugin : undefined;
  }

  /** Uno de esos, importado: `{ libros }` o `l.libros`. */
  private imported(table: ModuleTable, name: string): Router | undefined {
    const [root = "", member, ...others] = name.split(".");
    const [binding, ...more] = table.imports.get(root) ?? [];
    if (!binding || more.length > 0 || others.length > 0) return undefined;
    const { specifier, imported } = binding;
    const isWhole = imported === "*" || imported === "default";
    if (member !== undefined && !isWhole) return undefined;
    const [target] = this.tables.analyzed(this.tables.resolve(table, specifier));
    return target && this.exported(target, member ?? imported);
  }

  private addRouters(): void {
    for (const table of this.tables.modules) {
      for (const { name, framework, isRoot, own } of table.extraction.routers) {
        const router = this.own(table, name);
        router.framework ??= framework;
        router.isRoot ||= isRoot;
        if (own) router.own ??= { table, prefix: own };
      }
      for (const plugin of hintsOf(table).plugins ?? []) {
        this.own(table, plugin.name).plugin = { ...plugin, table };
      }
    }
  }

  /** A qué apunta un nombre del módulo, `a` o `a.b`, si es seguro. */
  private symbol(table: ModuleTable, name: string): ExtractedSymbol | null {
    const dot = name.lastIndexOf(".");
    const receiver =
      dot < 0 ? ({ kind: "none" } as const) : ({ kind: "name", name: name.slice(0, dot) } as const);
    const last = name.slice(dot + 1);
    const reference = { kind: "calls", from: table.id, name: last, receiver } as const;
    const found = this.references.call(table, { ...reference, builtinName: true });
    const target = found?.confidence === "exact" ? found.targets[0] : undefined;
    return target?.kind === "symbol" ? this.tables.symbol(target.id) : null;
  }

  private isFromPackage(table: ModuleTable, name: string): boolean {
    const [root = ""] = name.split(".", 1);
    const entities = this.names.lookup(table, table.id, root, () => true);
    return entities?.some(({ kind }) => kind === "external") ?? false;
  }

  /** A qué enrutador lleva un nombre del módulo. `null`: es de un paquete. */
  private router(table: ModuleTable, name: string): Router | null {
    const known = this.known(table, name);
    const [root = ""] = name.split(".", 1);
    // Una `/` es de dentro de una función: no se busca en otro sitio.
    if (name.includes("/")) return known ?? this.own(table, name);
    const isImported = table.imports.has(root);
    if (!isImported && known) return known;
    // Sin import puede ser de otro archivo: lo sabe quien resuelve las llamadas.
    const symbol = this.symbol(table, name);
    if (symbol && symbol.moduleId !== table.id) return this.declared(symbol.id) ?? known ?? null;
    if (!isImported) return this.own(table, name);
    if (symbol) return this.declared(symbol.id) ?? known ?? null;
    const exported = this.imported(table, name);
    if (exported) return exported;
    if (this.isFromPackage(table, name)) return null;
    return known ?? this.own(table, name);
  }

  private constant(symbol: ExtractedSymbol): string | null {
    const table = this.tables.module(symbol.moduleId);
    if (!table) return null;
    let found = this.constants.get(table);
    if (!found) {
      found = new Map(table.extraction.constants.map(({ name, value }) => [name, value]));
      this.constants.set(table, found);
    }
    return found.get(symbol.name) ?? null;
  }

  /** El prefijo de un montaje, sabiendo ya qué es el nombre que se lo daba. */
  private prefixOf(table: ModuleTable, { prefix, prefixFrom, isExact }: RawPrefix) {
    const written = { path: prefix, isExact };
    if (prefixFrom === null) return written;
    const symbol = this.symbol(table, prefixFrom);
    const value = symbol && this.constant(symbol);
    if (value !== null) return { path: value, isExact: true };
    // Un middleware o un enrutador: no era el prefijo.
    const owner = symbol && this.tables.module(symbol.moduleId);
    const isRouter = owner && symbol && this.routers.get(owner)?.get(symbol.name)?.framework;
    const isNot = symbol ? symbol.callable || isRouter : this.isFromPackage(table, prefixFrom);
    return prefix === "/" && isNot ? { path: prefix, isExact: true } : written;
  }

  /** Un enrutador de un módulo por su nombre. */
  local(table: ModuleTable, name: string): Router {
    return this.own(table, name);
  }

  attach(child: Router, parent: Router | null, path: string, isExact: boolean): void {
    child.mounts.push({ parent, path, isExact, replaces: false });
  }

  /** El enrutador de un símbolo: el suyo, el que nombra o el que da la función a la que llama. */
  private declared(id: SymbolId): Router | null {
    let symbol = this.tables.symbol(id);
    /** El primer nombre del camino con dos valores. */
    let doubt: { table: ModuleTable; name: string } | null = null;
    const reached = (router: Router) => (doubt ? this.doubted(doubt, router) : router);
    for (let step = 0; symbol && step < MAX_ALIASES; step += 1) {
      const table = this.tables.module(symbol.moduleId);
      if (!table) return null;
      const known = this.known(table, symbol.name);
      if (known?.framework) return reached(known);
      const of = this.aliasOf(table, symbol.name);
      if (of === undefined) return reached(this.own(table, symbol.name));
      if (this.unsureIn(table).has(symbol.name)) doubt ??= { table, name: symbol.name };
      const [root = ""] = of.split(".", 1);
      const local = table.imports.has(root) ? undefined : this.routers.get(table)?.get(of);
      if (local) return reached(local);
      const next = this.symbol(table, of);
      if (!next) {
        return this.isFromPackage(table, of) ? null : reached(this.own(table, symbol.name));
      }
      symbol = next;
    }
    return null;
  }

  /** Lo que se monte en un nombre así va también a ese enrutador, sin darlo por seguro. */
  private doubted({ table, name }: { table: ModuleTable; name: string }, source: Router): Router {
    const router = this.own(table, name);
    if (router === source) return router;
    router.source = source;
    router.framework ??= source.framework;
    router.own ??= source.own;
    router.isGuessed = true;
    return router;
  }

  private aliasOf(table: ModuleTable, name: string): string | undefined {
    let found = this.aliases.get(table);
    if (!found) {
      found = new Map(hintsOf(table).aliases?.map(({ name, of }) => [name, of]));
      this.aliases.set(table, found);
    }
    return found.get(name);
  }

  /** El enrutador, plugin o función que hay detrás de `require("./x")`. */
  private moduleRouter(table: ModuleTable, specifier: string, member: string | null) {
    const [target] = this.tables.analyzed(this.tables.resolve(table, specifier));
    if (!target) return null;
    const found = this.names.symbols(this.names.exportsOf(target, member ?? "default"), "call");
    const [symbol] = found;
    if (found.length === 1 && symbol) return this.declared(symbol.id);
    const exported = this.exported(target, member ?? "default");
    if (exported) return exported;
    return member === null ? this.own(target, "default") : null;
  }

  /** `mounted`: solo al montar lo envuelto, los que ya están montados en otro sitio. */
  private mount(table: ModuleTable, mount: HintedMount, mounted?: ReadonlySet<Router>): void {
    if (!this.steps.spend()) return;
    const { child, prefix, isExact, isGuess, isResult, isHanded } = mount;
    if (child.kind === "framework") {
      const into = isGuess ? this.guesses : this.globals;
      let prefixes = into.get(child.framework);
      if (!prefixes) {
        prefixes = new Map();
        into.set(child.framework, prefixes);
      }
      prefixes.set(`${isExact} ${prefix}`, { path: prefix, isComplete: isExact });
      return;
    }
    /** Lo que da una función es su enrutador, o el de aquella cuyo resultado devuelve. */
    const made = isResult && child.kind === "name" ? this.maker(table, child.name) : null;
    let target =
      made?.router ??
      (child.kind === "name"
        ? this.router(table, child.name)
        : this.moduleRouter(table, child.specifier, child.member));
    if (!target) return;
    /** Una función envuelta sin encapsular: el prefijo de quien la registra no le vale. */
    let isDropped = false;
    let isOpen = false;
    const passed = new Set<Router>();
    while (target.plugin && !passed.has(target) && passed.size < MAX_ALIASES) {
      passed.add(target);
      const {
        table: home,
        of,
        keepsPrefix,
        isOpen: unknown,
      }: NonNullable<Router["plugin"]> = target.plugin;
      if (mount.passes && !keepsPrefix) {
        isDropped = true;
        isOpen ||= unknown === true;
      }
      const next: Router | null = this.router(home, of);
      if (!next) return;
      target = next;
    }
    if (mounted?.has(target)) return;
    if (isHanded) {
      // Si la función ya dice qué recibe, ya se sabe dónde quedan sus rutas.
      if (target.framework !== null) return;
      target.isHandedTo = true;
    }
    let parent: Router | null = null;
    if (mount.router !== null) {
      parent = this.router(table, mount.router);
      if (!parent) return;
      if (mount.passes) parent.passes.push(target);
    }
    const replaces = mount.replaces === true;
    const written = isDropped ? { path: "/", isExact: !isOpen } : this.prefixOf(table, mount);
    const edge = { parent, replaces, ...written };
    // Montado al llamar a la función: sin ver que devuelva siempre su enrutador, no es seguro.
    if (isResult && (!target.isSure || made?.isUnsure)) edge.isExact = false;
    target.mounts.push(edge);
    // Montar lo que da una función es montar también su enrutador, por todos los niveles.
    let link = target;
    let isStill = edge.isExact;
    const seen = new Set([link]);
    while (link.source && !seen.has(link.source) && seen.size <= MAX_ALIASES) {
      isStill &&= link.source.isSure && !link.isGuessed;
      link = link.source;
      seen.add(link);
      link.mounts.push({ ...edge, isExact: isStill });
    }
  }

  /** Lo que se registra en algo de un marco es de ese marco. */
  private adopt(): void {
    const pending = [...this.routers.values()].flatMap((names) =>
      [...names.values()].filter(({ framework }) => framework !== null),
    );
    for (let router = pending.pop(); router; router = pending.pop()) {
      for (const child of router.passes) {
        if (child.framework !== null) continue;
        child.framework = router.framework;
        pending.push(child);
      }
    }
  }

  /**
   * Las rutas que un controlador hereda de sus clases base, con su prefijo. Las de un método que se
   * vuelve a declarar más cerca no cuentan: valen las de este.
   */
  private inherited(): Map<ModuleTable, ExtractedEndpoint[]> {
    const found = new Map<ModuleTable, ExtractedEndpoint[]>();
    const classes = new Map<SymbolId, { table: ModuleTable; written: RawClass }>();
    for (const table of this.tables.modules) {
      for (const written of hintsOf(table).classes ?? []) {
        classes.set(written.symbol, { table, written });
      }
    }
    let count = 0;
    for (const { table, written: child } of classes.values()) {
      const { router, bases } = child;
      const own = router === null ? null : this.tables.groupOf(child.symbol);
      if (router === null || !own) continue;
      if (!this.steps.spend(own.members.size)) return found;
      // Uno solo `static` no redefine el que atiende la ruta, que es de instancia.
      const instanceNames = ({ members }: Group) =>
        [...members].filter(([, member]) => member.hasInstance).map(([name]) => name);
      const taken = new Set(instanceNames(own));
      const seen = new Set<Group>([own]);
      let level: Group[] = [own];
      for (let depth = 0; level.length > 0 && depth < MAX_ALIASES; depth += 1) {
        const next: Group[] = [];
        for (const group of level) {
          for (const base of group.bases) {
            if (seen.has(base)) continue;
            seen.add(base);
            next.push(base);
          }
        }
        for (const group of next) {
          for (const symbol of group.symbols) {
            const base = classes.get(symbol.id);
            if (!base) continue;
            // También las que se saltan por estar redefinidas cuestan.
            if (!this.steps.spend(1 + base.written.routes.length)) {
              this.truncated = true;
              return found;
            }
            for (const route of base.written.routes) {
              const member = this.tables.symbol(route.member);
              if (!member || taken.has(member.name)) continue;
              for (const prefix of bases) {
                if (!this.steps.spend() || count >= MAX_ENDPOINTS) {
                  this.truncated = true;
                  return found;
                }
                count += 1;
                const { path, isWhole } = join(prefix.path, route.path);
                const isExact = prefix.isExact && route.isExact && isWhole;
                let list = found.get(table);
                if (!list) {
                  list = [];
                  found.set(table, list);
                }
                list.push({
                  method: route.method,
                  path,
                  rawPath: route.rawPath,
                  // El del controlador, que es el de la clase que hereda.
                  framework: null,
                  handlerId: route.member,
                  confidence: isExact ? "exact" : "inferred",
                  at: { path: base.table.path, span: route.span },
                  router,
                  handler: null,
                });
              }
            }
          }
        }
        for (const group of next) {
          if (!this.steps.spend(group.members.size)) return found;
          for (const name of instanceNames(group)) taken.add(name);
        }
        level = next;
      }
    }
    return found;
  }

  /** Los de un enrutador. Antes, los de aquellos donde se monta, con una pila. */
  private prefixes(router: Router): readonly Prefix[] {
    const stack = [router];
    for (let current = stack.at(-1); current; current = stack.at(-1)) {
      if (current.prefixes) {
        stack.pop();
        continue;
      }
      current.visiting = true;
      let waiting: Router | null = null;
      while (current.next < current.mounts.length && !waiting) {
        const { parent } = current.mounts[current.next] as Edge;
        current.next += 1;
        // Uno que se está mirando cierra un círculo: no aporta nada.
        if (parent && !parent.prefixes && !parent.visiting) waiting = parent;
      }
      if (waiting) stack.push(waiting);
      else {
        current.prefixes = this.combine(current);
        stack.pop();
      }
    }
    return router.prefixes ?? [];
  }

  private combine({ mounts, isRoot, own, isGuessed }: Router): Prefix[] {
    const found = new Map<string, boolean>();
    const mine = own ? this.prefixOf(own.table, own.prefix) : { path: "/", isExact: true };
    for (const { parent, path, isExact, replaces } of mounts) {
      const mounted = replaces ? { path, isWhole: true } : join(path, mine.path);
      const isKnown = !isGuessed && isExact && mounted.isWhole && (replaces || mine.isExact);
      for (const before of parent ? (parent.prefixes ?? []) : APP) {
        if (!this.work.spend(1 + before.path.length + mounted.path.length)) {
          this.truncated = true;
          // Sin ninguno, sus rutas se perderían: salen sin prefijo y como dudosas.
          if (found.size === 0) return [{ path: "/", isComplete: false }];
          return [...found].map(([path, isComplete]) => ({ path, isComplete }));
        }
        const full = join(before.path, mounted.path);
        const isComplete = before.isComplete && isKnown && full.isWhole;
        const known = found.get(full.path);
        if (known === undefined && found.size >= MAX_PREFIXES) this.truncated = true;
        else found.set(full.path, isComplete || known === true);
      }
    }
    // Sin montar, o solo montado en sí mismo.
    if (found.size === 0) {
      const isComplete = !isGuessed && mounts.length === 0 && isRoot && mine.isExact;
      return [{ path: mine.path, isComplete }];
    }
    return [...found].map(([path, isComplete]) => ({ path, isComplete }));
  }

  /** El prefijo de todo un marco. Con varios distintos no se sabe cuál es de cada uno (R9). */
  private global(framework: string): Prefix | null {
    const found = this.globals.get(framework) ?? this.guesses.get(framework);
    if (!found) return null;
    const [first] = found.values();
    return found.size === 1 && first ? first : { path: "/", isComplete: false };
  }

  /** Las de un módulo que ve los tipos por su espacio de nombres. */
  private scopedEndpoints(
    table: ModuleTable,
    scoped: ScopedRoutes,
    add: (endpoint: Endpoint) => boolean,
  ): void {
    scoped.controllersOf(table, add);
    for (const written of table.extraction.scoped?.routes.routes ?? []) {
      const found = scoped.route(table, written);
      if (!found) continue;
      const { isExact, path, ...endpoint } = found;
      const name = written.router;
      for (const prefix of name === null ? APP : this.prefixes(this.own(table, name))) {
        const full = join(prefix.path, path);
        const isComplete = prefix.isComplete && full.isWhole;
        const confidence = isComplete && isExact ? "exact" : "inferred";
        if (!add({ ...endpoint, path: full.path, confidence })) return;
      }
    }
  }

  private endpoints(): Endpoint[] {
    const endpoints: Endpoint[] = [];
    const isScoped = this.tables.modules.some(({ extraction }) => extraction.scoped);
    const scoped =
      isScoped && this.scoped
        ? new ScopedRoutes(this.tables, this.names, this.scoped, this, this.steps)
        : null;
    const seen = new Set<string>();
    const add = (endpoint: Endpoint): boolean => {
      const { method, path, handlerId, at } = endpoint;
      const key = JSON.stringify([method, path, handlerId, at.path, at.span.startOffset]);
      if (seen.has(key)) return true;
      if (endpoints.length >= MAX_ENDPOINTS) {
        this.truncated = true;
        return false;
      }
      seen.add(key);
      endpoints.push(endpoint);
      return true;
    };
    const inherited = this.inherited();
    /** Los lenguajes en los que hay alguna aplicación o enrutador de un marco. */
    const served = new Set<string>();
    for (const [{ extraction }, names] of this.routers) {
      if ([...names.values()].some(({ framework }) => framework !== null)) {
        served.add(extraction.module.language);
      }
    }
    for (const table of this.tables.modules) {
      if (scoped && table.extraction.scoped) {
        this.scopedEndpoints(table, scoped, add);
        this.truncated ||= scoped.missing;
        this.unread ||= scoped.unread || hintsOf(table).unread === true;
        continue;
      }
      const written = [...table.extraction.endpoints].sort(
        (a, b) => a.at.span.startOffset - b.at.span.startOffset,
      );
      for (const extracted of written.concat(inherited.get(table) ?? [])) {
        const { router: name, method, rawPath, at } = extracted;
        const router = name === null ? null : this.router(table, name);
        if (name !== null && !router) continue;
        const framework = extracted.framework ?? router?.framework ?? null;
        const { requiredFramework = framework } = extracted;
        // Nada dice qué recibe la función: la ruta no sale, y se avisa.
        const { isReceived, isBare }: HintedEndpoint = extracted;
        const isHeard = !isBare || served.has(table.extraction.module.language);
        this.unread ||= framework === null && isReceived === true && isHeard;
        if (framework === null || framework !== requiredFramework) continue;
        const global = this.global(framework);
        let handlerId: SymbolId | null | undefined;
        let methods: readonly Endpoint["method"][] = [method];
        let isOpen = false;
        for (const prefix of router ? this.prefixes(router) : APP) {
          let full = join(prefix.path, extracted.path);
          let isComplete = prefix.isComplete && full.isWhole;
          if (global) {
            full = join(global.path, full.path);
            isComplete &&= global.isComplete && full.isWhole;
          }
          if (handlerId === undefined) {
            handlerId = this.handler(table, extracted);
            if (extracted.methodsFromHandler) {
              const view = this.viewVerbs(handlerId, framework);
              methods = view.methods ?? methods;
              isOpen = view.isOpen;
            }
          }
          // Sin saber quién atiende, tampoco qué verbos.
          const isBlind = extracted.methodsFromHandler === true && (handlerId === null || isOpen);
          const confidence = isComplete && !isBlind ? extracted.confidence : "inferred";
          const path = full.path;
          for (const method of methods) {
            if (endpoints.length >= MAX_ENDPOINTS) {
              this.truncated = true;
              return endpoints;
            }
            endpoints.push({ method, path, rawPath, framework, handlerId, confidence, at });
          }
        }
      }
    }
    return endpoints;
  }

  private writtenVerbs(symbol: ExtractedSymbol): HintedVerbs[] {
    const table = this.tables.module(symbol.moduleId);
    if (!table) return [];
    let found = this.verbs.get(table);
    if (!found) {
      found = new Map();
      for (const verbs of table.extraction.verbs ?? []) {
        const same = found.get(verbs.symbol);
        if (same) same.push(verbs);
        else found.set(verbs.symbol, [verbs]);
      }
      this.verbs.set(table, found);
    }
    return found.get(symbol.id) ?? [];
  }

  /** Los verbos que define o hereda una vista en ese marco; `isOpen`: puede haber otros. */
  private viewVerbs(id: SymbolId | null, framework: string): ViewVerbs {
    const symbol = this.tables.symbol(id);
    if (!symbol) return { methods: null, isOpen: false };
    const key = `${framework} ${symbol.id}`;
    const known = this.views.get(key);
    if (known) return known;

    const methods = new Set<Endpoint["method"]>();
    let isOpen = false;
    let isUnreadable = false;
    let contributors = 0;
    /** `true`: escribe su lista para este marco, que tapa todo lo de sus bases. */
    const add = (of: ExtractedSymbol) => {
      const all = this.writtenVerbs(of);
      const listed = all.filter(({ onlyFor }) => onlyFor === framework);
      const written = listed.length > 0 ? listed : all.filter(({ onlyFor }) => !onlyFor);
      if (written.length > 0) contributors += 1;
      for (const verbs of written) {
        isUnreadable ||= verbs.isUnknown === true;
        for (const method of verbs.methods) methods.add(method);
      }
      return listed.length > 0;
    };
    const group = isClass(symbol) ? this.tables.groupOf(symbol.id) : null;
    if (!group) add(symbol);
    const seen = new Set<Group>();
    const pending = group ? [group] : [];
    for (let next = pending.pop(); next; next = pending.pop()) {
      if (seen.has(next)) continue;
      seen.add(next);
      if (!this.steps.spend(1 + next.bases.size + next.symbols.length)) {
        isOpen = true;
        break;
      }
      isOpen ||= next.mayBringVerbs;
      let isListed = false;
      for (const own of next.symbols) isListed = add(own) || isListed;
      if (isListed) continue;
      for (const base of next.bases) pending.push(base);
    }
    const found = [...methods];
    // De varias clases, en un orden que no depende del recorrido.
    if (contributors > 1) found.sort((a, b) => METHOD_ORDER.indexOf(a) - METHOD_ORDER.indexOf(b));
    const view: ViewVerbs = isUnreadable
      ? { methods: ["ANY"], isOpen: true }
      : { methods: found.length > 0 ? found : null, isOpen };
    this.views.set(key, view);
    return view;
  }

  /** Quien lo atiende, solo si es seguro y se puede llamar (R11). */
  private handler(table: ModuleTable, endpoint: ExtractedEndpoint): SymbolId | null {
    const { handler, handlerId, at } = endpoint;
    if (handlerId !== null || !handler) return handlerId;
    const { name, receiver } = handler;
    if (receiver.kind === "export") {
      const found = this.names.symbols(this.names.exportsOf(table, name), "call");
      const [symbol] = found;
      return found.length === 1 && symbol && !this.steps.exhausted ? symbol.id : null;
    }
    const from = this.innermost(table, at.span) ?? table.id;
    // Un nombre que se parece no basta: como si fuera el de un tipo integrado.
    const reference = { kind: "calls", from, name, receiver, builtinName: true } as const;
    const found = this.references.call(table, reference);
    const target = found?.targets[0];
    if (found?.confidence !== "exact" || target?.kind !== "symbol") return null;
    const symbol = this.tables.symbol(target.id);
    const answers =
      symbol &&
      (symbol.callable !== null || (handler.isClass && isClass(symbol)) || this.isHeld(symbol));
    return this.steps.exhausted || !answers ? null : target.id;
  }

  /** ¿Guarda una función, como un campo con una flecha? */
  private isHeld({ id, moduleId }: ExtractedSymbol): boolean {
    const table = this.tables.module(moduleId);
    const callables = table && hintsOf(table).callables;
    if (!callables) return false;
    let found = this.callables.get(table);
    if (!found) {
      found = new Set(callables);
      this.callables.set(table, found);
    }
    return found.has(id);
  }

  /** El símbolo más interno que contiene la posición: los padres van antes que sus hijos. */
  private innermost(table: ModuleTable, { startOffset }: Span): SymbolId | null {
    const { symbols } = table.extraction;
    if (!this.steps.spend(symbols.length)) return null;
    let found: SymbolId | null = null;
    for (const { id, span } of symbols) {
      if (span.startOffset <= startOffset && startOffset < span.endOffset) found = id;
    }
    return found;
  }
}
