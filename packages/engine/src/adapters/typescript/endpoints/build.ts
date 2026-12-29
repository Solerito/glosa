// De lo apuntado a los enrutadores, endpoints y montajes del archivo (R1 a R13 de la 1.5).
import type { FilePath, Span } from "../../../model/project";
import { MAX_SYMBOLS } from "../../shared/names";
import type {
  ExtractedEndpoint,
  HintedMount,
  RawAlias,
  RawConstant,
  RawForward,
  RawMade,
  RawMount,
  RawPlugin,
  RawRouter,
  RawSole,
} from "../../types";
import type { Context, Draft } from "../context";
import type { Resolved } from "../exports";
import { exportedName, MAX_NAME, Names, type Target } from "./bindings";
import {
  type ChildSource,
  type Collector,
  type Decorated,
  type Decorator,
  type HandlerSource,
  MAX_SPECIFIER,
  type PathArg,
  type Ref,
  type RouteCall,
  VERBS,
} from "./collect";
import { nextEndpoints } from "./next";
import { type Chunk, type PathValue, pathOf, Texts } from "./paths";

/** Por archivo, de cada cosa (R25). */
export const MAX_ROUTES = 1_000;
/** Combinaciones que se prueban: listas repetidas dan millones de veces las mismas. */
const MAX_TRIES = 50_000;

export interface Routes {
  routers: RawRouter[];
  /** `draft`: quien lo atiende, si es un símbolo del archivo. */
  endpoints: { endpoint: ExtractedEndpoint; draft: Draft | null }[];
  mounts: RawMount[];
  constants: RawConstant[];
  aliases: RawAlias[];
  made: RawMade[];
  returned: string[];
  unsure: string[];
  sole: RawSole[];
  forwards: RawForward[];
  plugins: RawPlugin[];
  /** Las clases con rutas de NestJS o que pueden heredarlas. */
  classes: RoutedClass[];
  complete: boolean;
}

/** Una clase con sus rutas sin prefijo, y los prefijos si es un controlador. */
export interface RoutedClass {
  draft: Draft;
  /** El de sus rutas, si es un controlador. */
  router: string | null;
  bases: { path: string; isExact: boolean }[];
  routes: {
    draft: Draft;
    method: ExtractedEndpoint["method"];
    path: string;
    rawPath: string;
    isExact: boolean;
    span: Span;
  }[];
}

/** Un nombre con el que una constante de fuera se entiende que es una ruta y no un middleware. */
const PATH_NAME = /(?:path|prefix|url|base|root|route|endpoint|mount)$/i;
const CONSTANT_NAME = /^[A-Z][A-Z0-9_]*$/;

/** `a.b.c`; si no cabe, solo lo bastante para saberlo sin copiarlo entero. */
function dottedName({ root, rest }: Ref): string {
  let name = root.slice(0, MAX_NAME + 1);
  for (const part of rest) {
    if (name.length > MAX_NAME) return name;
    name += `.${part.slice(0, MAX_NAME + 1)}`;
  }
  return name;
}

type Method = ExtractedEndpoint["method"];
const KNOWN_METHODS: ReadonlySet<string> = new Set(VERBS.values());
/** `null`: la lista está llena y no hace falta seguir. */
type Add = (endpoint: ExtractedEndpoint, draft?: Draft | null) => boolean;

class Builder {
  private readonly context: Context;
  readonly names: Names;
  private readonly texts: Texts;
  private readonly collector: Collector;
  private readonly path: FilePath;
  readonly routes: Routes = {
    routers: [],
    endpoints: [],
    mounts: [],
    constants: [],
    aliases: [],
    made: [],
    returned: [],
    unsure: [],
    sole: [],
    forwards: [],
    plugins: [],
    classes: [],
    complete: true,
  };
  /** Los hijos que son lo que da una llamada: `app.use("/x", crear())`. */
  private readonly results = new Set<RawMount["child"]>();
  private readonly seen = new Set<string>();
  private tries = 0;

  constructor(context: Context, collector: Collector, path: FilePath) {
    this.context = context;
    this.path = path;
    this.collector = collector;
    this.names = new Names(collector);
    this.texts = new Texts((name, key) => {
      const binding = this.names.lookup({ key, root: name, rest: [] });
      return binding?.kind === "value" ? binding.text : null;
    });
  }

  private addEndpoint: Add = (endpoint, draft = null) => {
    // `["/a", "/a/"]` es una sola (R13).
    this.tries += 1;
    if (this.tries > MAX_TRIES) {
      this.routes.complete = false;
      return false;
    }
    const { at, method, path, router } = endpoint;
    const key = JSON.stringify([at.span.startOffset, method, path, router]);
    if (this.seen.has(key)) return true;
    if (this.routes.endpoints.length >= MAX_ROUTES) {
      this.routes.complete = false;
      return false;
    }
    this.seen.add(key);
    this.routes.endpoints.push({ endpoint, draft });
    return true;
  };

  private addMount(mount: RawMount): boolean {
    if (this.routes.mounts.length >= MAX_ROUTES) {
      this.routes.complete = false;
      return false;
    }
    this.routes.mounts.push(mount);
    return true;
  }

  addRouter(router: RawRouter, seen: Map<string, RawRouter>): void {
    const known = seen.get(router.name);
    if (known) known.isRoot ||= router.isRoot;
    else if (seen.size >= MAX_ROUTES) this.routes.complete = false;
    else {
      seen.set(router.name, router);
      this.routes.routers.push(router);
    }
  }

  private chunks(written: PathArg): Chunk[] {
    if (written.kind === "regex") return [{ text: written.text, fixed: false }];
    return this.texts.resolve(written.parts);
  }

  /** Una expresión regular sale tal cual (R7). */
  private value(written: PathArg): PathValue {
    if (written.kind !== "regex") return pathOf(this.chunks(written));
    return { path: written.text, rawPath: written.text, isExact: false };
  }

  /** ¿Puede ser la ruta de algo que no se sabe si es un enrutador? `map.get(key, f)` no lo es. */
  private looksLikeRoute(written: PathArg): boolean {
    if (written.kind === "regex") return true;
    const [first, ...rest] = this.chunks(written);
    if (!first) return false;
    if (first.fixed) return first.text.startsWith("/") || first.text.startsWith("*");
    return rest.some(({ text, fixed }) => fixed && text.includes("/"));
  }

  private handler(source: HandlerSource | null): ExtractedEndpoint["handler"] {
    // Un nombre local no se busca fuera (R12).
    if (!source || (source.root !== null && this.names.isLocal(source.root))) return null;
    const { name, receiver } = source;
    const owner = receiver.kind === "name" ? receiver.name.length : 0;
    // Se repetiría en cada ruta.
    if (name.length > MAX_NAME || owner > MAX_NAME) return null;
    return { name, receiver };
  }

  private span({ start, end }: { start: number; end: number }): Span {
    return this.context.spanBetween({ start, end });
  }

  /** Los escritos, los que dicen las constantes y si alguno puede ser cualquiera. */
  private methodsOf({ methods, named, isOpen }: Extract<RouteCall, { kind: "verb" }>) {
    const found = new Set(methods);
    let unknown = isOpen === true;
    for (const parts of named ?? []) {
      const chunks = this.texts.resolve(parts);
      if (!chunks.every(({ fixed }) => fixed)) unknown = true;
      else {
        const written = chunks.map(({ text }) => text).join("");
        const method = written.toUpperCase();
        if (KNOWN_METHODS.has(method)) found.add(method);
      }
    }
    // Sin saber uno, puede ser cualquier verbo: un solo `ANY`, como probable (R3).
    return { methods: unknown ? ["ANY"] : [...found], isOpen: unknown };
  }

  private verb(call: Extract<RouteCall, { kind: "verb" }>, target: Exclude<Target, "nest" | null>) {
    const { framework, router, isRoot } = target;
    const { methods, isOpen } = this.methodsOf(call);
    const handler = this.handler(call.handler);
    const at = { path: this.path, span: this.span(call) };
    for (const written of call.paths) {
      if (framework === null && !this.looksLikeRoute(written)) continue;
      const { path, rawPath, isExact } = this.value(written);
      // Sin nombre, solo se sabe que está entero si es la aplicación.
      const confidence = isExact && !isOpen && (router !== null || isRoot) ? "exact" : "inferred";
      for (const method of methods as Method[]) {
        const endpoint: ExtractedEndpoint = {
          method,
          path,
          rawPath,
          framework,
          handlerId: null,
          confidence,
          at,
          router,
          handler,
        };
        if (!this.addEndpoint(endpoint)) return;
      }
    }
  }

  /** `null` si no lo es, o si su nombre no cabe: entonces se avisa. */
  private child(source: ChildSource): RawMount["child"] | null {
    const found = this.childOf(source);
    if (!found) return null;
    let fits = true;
    if (found.kind === "name") fits = found.name.length <= MAX_NAME;
    else if (found.kind === "module") {
      const { specifier, member } = found;
      fits = specifier.length <= MAX_SPECIFIER && (member?.length ?? 0) <= MAX_NAME;
    }
    if (!fits) {
      this.routes.complete = false;
      return null;
    }
    const child: RawMount["child"] =
      found.kind === "module" && found.member === "default" ? { ...found, member: null } : found;
    if (source.kind === "call") this.results.add(child);
    return child;
  }

  private childOf(source: ChildSource): RawMount["child"] | null {
    const named = (name: string) => ({ kind: "name" as const, name });
    const inModule = (specifier: string, member: string | null) => ({
      kind: "module" as const,
      specifier,
      member,
    });
    if (source.kind === "module") return inModule(source.specifier, source.member);
    if (source.kind === "inline") return named(source.key);
    if (source.kind === "call") {
      const { call } = source;
      if (call.kind === "required") return inModule(call.specifier, call.member);
      const { rest } = call.ref;
      if (rest.length > 0) {
        // `r.crear()`, con `r` un módulo entero.
        const binding = this.names.lookup(call.ref);
        if (rest.length > 1) return null;
        const method = named(dottedName(call.ref));
        // `C.crear()`, con `C` una clase del archivo o una traída del proyecto por su nombre.
        if (!binding) return this.names.isModuleName(call.ref.key) ? method : null;
        if (binding.kind !== "import") return null;
        const whole = binding.imported === "*" || binding.imported === "default";
        if (whole) return inModule(binding.specifier, rest[0] as string);
        return binding.module && binding.specifier.startsWith(".") ? method : null;
      }
      const creator = this.names.creator(call);
      return creator === null ? null : named(creator);
    }
    const { ref } = source;
    const binding = this.names.lookup(ref);
    // Lo que no está apuntado y es del módulo: una función, una clase u otra constante.
    if (!binding) return this.names.isModuleName(ref.key) ? named(dottedName(ref)) : null;
    const kind = this.names.kindOf(binding);
    if (kind === "nest") return null;
    if (kind) return ref.rest.length > 0 ? null : named(this.names.routerName(binding));
    if (binding.kind === "function") return named(binding.key);
    if (binding.kind === "param") return null;
    if (binding.kind === "import") {
      // Por el nombre que declara el `import`, no por el del alias que se monta.
      if (binding.module && !binding.synthetic) {
        return named(dottedName({ ...ref, root: binding.name }));
      }
      // Un miembro de lo importado, o un `require` de dentro de una función: se sabe el archivo y
      // qué se coge de él.
      const { specifier, imported } = binding;
      return ref.rest.length > 0 ? null : inModule(specifier, imported === "*" ? null : imported);
    }
    const made = ref.rest.length === 0 ? this.names.madeRouter(binding) : null;
    if (made !== null) return named(made);
    return binding.module ? named(dottedName(ref)) : null;
  }

  private mount(
    router: string | null,
    child: RawMount["child"],
    prefix: PathValue,
    passes: boolean,
    span: Span,
    prefixFrom: string | null = null,
  ): boolean {
    const { path, isExact } = prefix;
    const mount: HintedMount = { router, child, prefix: path, prefixFrom, isExact, passes, span };
    if (this.results.has(child)) mount.isResult = true;
    return this.addMount(mount);
  }

  /** ¿El primer argumento de `use` es un prefijo, o un middleware? */
  private isPrefix(written: PathArg): boolean {
    if (written.kind === "regex" || written.literal) return true;
    if (this.chunks(written).every(({ fixed }) => fixed)) return true;
    const { ref } = written;
    if (!ref) return false;
    const name = ref.rest.at(-1) ?? ref.root;
    return PATH_NAME.test(name) || CONSTANT_NAME.test(name);
  }

  /** El nombre de una referencia a otro archivo, para que lo busque el enlazador. */
  private outside(written: PathArg): string | null {
    const ref = written.kind === "parts" ? written.ref : null;
    if (!ref || this.names.lookup(ref)?.kind !== "import") return null;
    const name = dottedName(ref);
    return name.length > MAX_NAME ? null : name;
  }

  /** ¿No se sabe si es un prefijo o un middleware? */
  private isDoubtful(written: PathArg): boolean {
    if (written.kind === "regex" || written.isCall || this.isPrefix(written)) return false;
    const { ref } = written;
    if (!ref) return true;
    const binding = this.names.lookup(ref);
    if (binding && this.names.kindOf(binding)) return false;
    if (ref.rest.length > 0) return true;
    if (binding) return binding.kind !== "function";
    return !this.collector.functions.has(ref.root);
  }

  private use(call: Extract<RouteCall, { kind: "use" }>, router: string | null): void {
    const span = this.span(call);
    const written = call.first?.every((item) => this.isPrefix(item)) ? call.first : null;
    const root = pathOf([]);
    // Una vez cada uno: con miles de prefijos, los que no son nada se mirarían millones de veces.
    const childrenOf = (sources: readonly ChildSource[]) =>
      sources.flatMap((source) => this.child(source) ?? []);
    const children = childrenOf(call.rest);
    if (written) {
      for (const item of written) {
        const value = this.value(item);
        const from = value.isExact ? null : this.outside(item);
        for (const child of children) {
          if (!this.mount(router, child, value, false, span, from)) return;
        }
      }
      return;
    }
    // Sin prefijo escrito, el primero también puede ser un enrutador.
    for (const child of childrenOf(call.firstChildren)) {
      if (!this.mount(router, child, root, false, span)) return;
    }
    const doubtful = call.first?.filter((item) => this.isDoubtful(item)) ?? [];
    const prefix = { ...root, isExact: doubtful.length === 0 };
    const [only, ...others] = doubtful;
    const from = only && others.length === 0 ? this.outside(only) : null;
    for (const child of children) {
      if (!this.mount(router, child, prefix, false, span, from)) return;
    }
  }

  /** La aplicación va a una función que no se ve: no se sabe si le pone un prefijo. */
  lost(): void {
    for (const span of this.names.lost) {
      const mount: HintedMount = {
        router: null,
        child: { kind: "framework", framework: "nestjs" },
        prefix: "/",
        prefixFrom: null,
        isExact: false,
        passes: false,
        span: this.span(span),
        isGuess: true,
      };
      if (!this.addMount(mount)) return;
    }
  }

  /**
   * Lo que el enlazador tiene que saber de lo que dan las llamadas. De dentro de una función solo
   * interesa lo que se usa como enrutador. Ningún tope es más estrecho que aquello de lo que salen,
   * que ya avisa.
   */
  hints(): void {
    const used = new Set<string | null>();
    for (const { endpoint } of this.routes.endpoints) used.add(endpoint.router);
    for (const { router, child } of this.routes.mounts) {
      used.add(router);
      if (child.kind === "name") used.add(child.name);
    }
    const found = new Map<string, RawMade>();
    // Primero los que salen sin ser un símbolo: no los cuenta el tope de símbolos.
    for (const list of [this.names.madeExports(), this.names.made()]) {
      for (const made of list) {
        if (found.size >= 2 * MAX_SYMBOLS) break;
        if (made.name.includes("/") && !used.has(made.name)) continue;
        if (made.name.length > MAX_NAME || made.maker.length > MAX_NAME) continue;
        const key = `${made.isExport === true} ${made.name}`;
        const known = found.get(key);
        if (!known) found.set(key, made);
        else if (known.maker !== made.maker) known.isUnsure = true;
      }
    }
    this.routes.made.push(...found.values());
    for (const { name } of this.routes.routers) used.add(name);
    const returned = new Set<string>();
    const unsure = new Set<string>();
    for (const { name, isUnsure } of this.names.returnedRouters()) {
      if (!used.has(name)) continue;
      returned.add(name);
      if (isUnsure) unsure.add(name);
    }
    this.routes.returned.push(...returned);
    this.routes.unsure.push(...unsure);
    for (const sole of this.names.soleRouters()) {
      if (used.has(sole.name)) this.routes.sole.push(sole);
    }
    for (const forward of this.names.forwarded()) {
      if (this.routes.forwards.length >= 2 * MAX_SYMBOLS) break;
      this.routes.forwards.push(forward);
    }
  }

  /** Las constantes del módulo que son una ruta. */
  constants(): void {
    for (const bindings of this.collector.bindings.values()) {
      for (const binding of bindings.values()) {
        if (binding.kind !== "value" || !binding.module || !binding.text) continue;
        if (binding.name.length > MAX_NAME) continue;
        if (this.routes.constants.length >= MAX_ROUTES) return;
        const chunks = this.texts.resolve(binding.text);
        if (!chunks[0]?.text.startsWith("/") || !chunks.every(({ fixed }) => fixed)) continue;
        this.routes.constants.push({ name: binding.name, value: pathOf(chunks).path });
      }
    }
  }

  call(call: RouteCall): void {
    const target = this.names.target(call.receiver);
    if (target === null) return;
    if (call.kind === "global") {
      if (target !== "nest") return;
      const value = this.value(call.prefix);
      const isExact = call.isExact && value.isExact;
      this.addMount({
        router: null,
        child: { kind: "framework", framework: "nestjs" },
        // Sin saber entero el prefijo, no se pone ninguno (R9).
        prefix: isExact ? value.path : "/",
        prefixFrom: null,
        isExact,
        passes: false,
        span: this.span(call),
      });
      return;
    }
    // A una aplicación de NestJS se le montan enrutadores, pero `app.get()` pide un servicio.
    if (target === "nest") {
      if (call.kind === "use") this.use(call, null);
    } else if (call.kind === "verb") this.verb(call, target);
    else if (call.kind === "use") this.use(call, target.router);
    else {
      let prefix = call.prefix ? this.value(call.prefix) : pathOf([]);
      let isExact = prefix.isExact && call.isExact;
      let source = call.child;
      // `register(fp(x))`: se registra `x`, y sin encapsular su `prefix` no vale.
      const wrapped = source.kind === "call" ? this.names.wrapperOf(source.call) : null;
      if (wrapped) {
        source = wrapped.inner;
        if (wrapped.encapsulate !== "yes") {
          prefix = pathOf([]);
          isExact = wrapped.encapsulate === "no";
        }
      }
      const child = this.child(source);
      if (child) {
        this.mount(target.router, child, { ...prefix, isExact }, true, this.span(call));
      }
    }
  }

  /**
   * `setup(app)`: lo que `setup` declare en lo que recibe puede quedar en `app`. No se sabe qué hace
   * con ella, así que nunca es seguro, y al enlazar solo cuenta si no se sabe ya qué recibe.
   */
  handed(): void {
    const seen = new Set<string>();
    for (const { child: source, receiver, start, end } of this.collector.handed) {
      // Llenar la lista con estas no quita ninguna ruta: no se avisa.
      if (this.routes.mounts.length >= MAX_ROUTES) return;
      const target = this.names.target(receiver);
      if (target === null || target === "nest" || target.router === null) continue;
      // Lo de un paquete no declara rutas del proyecto.
      const found = this.childOf(source);
      if (!found || (found.kind === "module" && !found.specifier.startsWith("."))) continue;
      const child = this.child(source);
      if (!child) continue;
      const key = JSON.stringify([target.router, child]);
      if (seen.has(key)) continue;
      seen.add(key);
      const mount: HintedMount = {
        router: target.router,
        child,
        prefix: "/",
        prefixFrom: null,
        isExact: false,
        passes: true,
        span: this.span({ start, end }),
        isHanded: true,
      };
      this.routes.mounts.push(mount);
    }
  }

  /** Con qué nombre se monta lo que envuelve `fastify-plugin`. */
  plugins(): void {
    for (const { name, wrapped } of this.names.wrapped()) {
      if (this.routes.plugins.length >= MAX_ROUTES) return;
      const of = this.childOf(wrapped.inner);
      if (of?.kind !== "name" || name.length > MAX_NAME || of.name.length > MAX_NAME) continue;
      const { encapsulate } = wrapped;
      this.routes.plugins.push({
        name,
        of: of.name,
        ...(encapsulate === "yes" && { keepsPrefix: true }),
        ...(encapsulate === "unknown" && { isOpen: true }),
      });
    }
  }

  private fromNest(ref: Ref): string | null {
    const binding = this.names.lookup(ref);
    if (binding?.kind !== "import" || binding.specifier !== "@nestjs/common") return null;
    return exportedName(binding.imported, ref.rest);
  }

  /** `isOpen`: está declarada, pero no se sabe con qué método. */
  private nestMethod({ ref, method }: Decorator): { method: Method; isOpen: boolean } | null {
    const verb = this.fromNest(ref)?.toLowerCase();
    if (!verb) return null;
    if (verb !== "sse") {
      const found = VERBS.get(verb as "get");
      return found ? { method: found, isOpen: false } : null;
    }
    // `@Sse` es un `GET` que no se cierra, salvo que sus opciones digan otro.
    if (method === undefined) return { method: "GET", isOpen: false };
    const given = method === null ? undefined : VERBS.get(method.toLowerCase() as "get");
    return given ? { method: given, isOpen: false } : { method: "ANY", isOpen: true };
  }

  /** Lo que una clase aporta a quien la herede, o hereda de otra. */
  private routed(
    { draft, methods }: Decorated,
    router: string | null,
    bases: readonly Chunk[][],
  ): void {
    if (!draft || this.routes.classes.length >= MAX_ROUTES) return;
    const found: RoutedClass = {
      draft,
      router,
      bases: bases.map((chunks) => {
        const { path, isExact } = pathOf(chunks);
        return { path, isExact };
      }),
      routes: [],
    };
    for (const method of methods) {
      for (const decorator of method.decorators) {
        const verb = this.nestMethod(decorator);
        if (!verb || !method.draft) continue;
        const span = this.span(decorator);
        for (const written of decorator.paths) {
          if (found.routes.length >= MAX_ROUTES) break;
          const { path, rawPath, isExact } = this.value(written);
          const isSure = isExact && !verb.isOpen;
          const route = { method: verb.method, path, rawPath, isExact: isSure, span };
          found.routes.push({ draft: method.draft, ...route });
        }
      }
    }
    if (router !== null || found.routes.length > 0) this.routes.classes.push(found);
  }

  nest(collector: Collector, seen: Map<string, RawRouter>): void {
    for (const found of collector.classes) {
      const { name, decorators, methods, isDerived } = found;
      const controller = decorators.find(({ ref }) => this.fromNest(ref) === "Controller");
      if (!controller) {
        this.routed(found, null, []);
        continue;
      }
      this.addRouter({ name, framework: "nestjs", isRoot: true }, seen);
      const bases = controller.paths.map((written) => this.chunks(written));
      this.routed(found, isDerived ? name : null, isDerived ? bases : []);
      for (const { draft, decorators } of methods) {
        for (const decorator of decorators) {
          const verb = this.nestMethod(decorator);
          if (!verb) continue;
          const { method, isOpen } = verb;
          const at = { path: this.path, span: this.span(decorator) };
          for (const base of bases) {
            for (const written of decorator.paths) {
              const own = this.value(written);
              const full = pathOf([...base, { text: "/", fixed: true }, ...this.chunks(written)]);
              const endpoint: ExtractedEndpoint = {
                method,
                path: full.path,
                rawPath: own.rawPath,
                framework: "nestjs",
                handlerId: null,
                confidence: full.isExact && !isOpen ? "exact" : "inferred",
                at,
                router: name,
                handler: null,
              };
              if (!this.addEndpoint(endpoint, draft)) return;
            }
          }
        }
      }
    }
  }

  next(exported: readonly Resolved[]): void {
    for (const { endpoint, draft } of nextEndpoints(this.path, exported)) {
      if (!this.addEndpoint(endpoint, draft)) return;
    }
  }
}

export function readRoutes(
  context: Context,
  collector: Collector,
  scopes: { resolve(): void },
  exported: readonly Resolved[],
  path: FilePath,
): Routes {
  if (collector.questions.length > 0) scopes.resolve();
  const builder = new Builder(context, collector, path);
  const seen = new Map<string, RawRouter>();
  for (const router of builder.names.routers()) builder.addRouter(router, seen);
  const calls = [...collector.calls].sort((a, b) => a.start - b.start);
  for (const call of calls) builder.call(call);
  builder.lost();
  builder.nest(collector, seen);
  builder.next(exported);
  builder.constants();
  builder.plugins();
  builder.handed();
  builder.hints();
  const { routes } = builder;
  // El tope no es más estrecho que el de símbolos, que ya avisa. Se avisa además si no caben los de
  // un enrutador; de lo importado no se sabe si lo es: esos se cortan sin avisar.
  const room = { true: MAX_SYMBOLS, false: MAX_SYMBOLS };
  for (const { name, of, isRouter } of builder.names.aliases()) {
    if (name.length > MAX_NAME || of.length > MAX_NAME) continue;
    if (room[`${isRouter}`] > 0) {
      room[`${isRouter}`] -= 1;
      routes.aliases.push({ name, of });
    } else if (isRouter) routes.complete = false;
  }
  routes.endpoints.sort((a, b) => a.endpoint.at.span.startOffset - b.endpoint.at.span.startOffset);
  routes.complete &&= !collector.cut;
  const hasRoutes = routes.endpoints.length + routes.mounts.length + routes.routers.length > 0;
  if (collector.overflow && hasRoutes) routes.complete = false;
  return routes;
}
