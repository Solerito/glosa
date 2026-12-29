// Con el recorrido hecho: qué es cada nombre apuntado y cuáles son enrutadores (R1 y R12 de la 1.5).
import { MAX_ALIASES, type RawForward, type RawMade, type RawSole } from "../../types";
import type { Binding, Call, Collector, Receiver, Ref, Source, Wrapped } from "./collect";

export type Framework = "express" | "fastify";

/** `nest`: una aplicación de NestJS, que no declara rutas pero sí su prefijo. */
export type Kind = { framework: Framework; isRoot: boolean } | "nest" | null;

/** En qué se declaran rutas. `framework: null`: lo sabe quien lo declara, en otro archivo. */
export type Target =
  { framework: string | null; router: string | null; isRoot: boolean } | "nest" | null;

/** Un nombre más largo se repetiría en cada ruta y en cada montaje. */
export const MAX_NAME = 500;
/** Funciones distintas cuyo resultado puede devolver otra. */
const MAX_FORWARDS = 4;
type Value = Extract<Binding, { kind: "value" }>;

/** ¿Está escrito como otro nombre de algo? */
const writtenAsAlias = (binding: Binding): binding is Value & { alias: Ref } =>
  binding.kind === "value" && binding.alias !== undefined && !binding.call && !binding.type;

const NEST_APPS = new Set(["INestApplication", "NestExpressApplication", "NestFastifyApplication"]);

/** Lo que recibe una función y puede ser un enrutador, se sepa o no lo que es. */
const isReceived = (binding: Binding) => binding.kind === "param" && !binding.isPrimitive;

/** El nombre con el que algo sale de su paquete: `Router` en `express.Router`. */
export function exportedName(imported: string, rest: readonly string[]): string | null {
  if (rest.length === 0) return imported;
  const whole = imported === "default" || imported === "*";
  return whole && rest.length === 1 ? (rest[0] as string) : null;
}

function created(specifier: string, name: string): Kind {
  const whole = name === "default" || name === "*";
  if (specifier === "express") {
    if (whole) return { framework: "express", isRoot: true };
    return name === "Router" ? { framework: "express", isRoot: false } : null;
  }
  const isFastify = specifier === "fastify" && (whole || name === "fastify" || name === "Fastify");
  return isFastify ? { framework: "fastify", isRoot: true } : null;
}

function typed(specifier: string, name: string): Kind {
  if (specifier === "express") {
    if (name === "Express" || name === "Application") {
      return { framework: "express", isRoot: true };
    }
    if (name === "Router" || name === "IRouter") return { framework: "express", isRoot: false };
  }
  // Un plugin y la aplicación son del mismo tipo: sin montaje no se sabe cuál es.
  if (specifier === "fastify" && name === "FastifyInstance") {
    return { framework: "fastify", isRoot: false };
  }
  return specifier.startsWith("@nestjs/") && NEST_APPS.has(name) ? "nest" : null;
}

export class Names {
  private readonly collector: Collector;
  private readonly kinds = new Map<Binding, Kind>();
  /** Los enrutadores, o lo recibido, que cada función devuelve. */
  private readonly returned = new Set<Binding>();
  /** Las que devuelven uno de esos, con los suyos; `null`: es de fuera de ella. */
  private readonly gives = new Map<string, Set<Binding> | null>();
  /** Las que además devuelven otra cosa, o algo con dos valores: lo que den no es seguro. */
  private readonly doubtful = new Set<string>();
  /** A los que se les da más de un valor. */
  private readonly several = new Set<Binding>();
  /** A quién llama cada función para lo que devuelve. */
  private readonly forwards = new Map<string, Set<string>>();
  /** Las que devuelven también algo que no es lo que da una llamada. */
  private readonly mixed = new Set<string>();
  /** Cuántos enrutadores hay en cada función. */
  private readonly count = new Map<string, number>();
  /** Las que reciben algo: un enrutador suyo que no devuelven no puede llamarse como ellas. */
  private readonly receivers = new Set<string>();
  /** A qué lleva cada alias, mirado una sola vez. */
  private readonly followed = new Map<Binding, Binding | null>();
  /** A los que luego se les da otra cosa. */
  private readonly reassigned = new Set<Binding>();
  /** Los `.then(f)` de una aplicación de NestJS cuya `f` no se puede mirar. */
  readonly lost: { start: number; end: number }[] = [];

  constructor(collector: Collector) {
    this.collector = collector;
    for (const { key } of collector.reassigned) {
      const binding = this.asked(key);
      if (binding) this.reassigned.add(binding);
    }
    this.assign();
    this.countValues();
    this.deliver();
    this.readReturns();
    for (const binding of this.all()) {
      if (binding.fn === "") continue;
      if (binding.kind === "param" && binding.first) this.receivers.add(binding.fn);
      if (!isRouter(this.kindOf(binding))) continue;
      this.count.set(binding.fn, (this.count.get(binding.fn) ?? 0) + 1);
    }
  }

  private asked(key: number): Binding | undefined {
    const { scope, asked } = this.collector.questions[key] ?? {};
    return scope && asked ? this.collector.bindings.get(scope)?.get(asked) : undefined;
  }

  /** Quién recibe más de un valor. Vaciarlo antes de dárselo, como `let a = null`, no cuenta. */
  private countValues(): void {
    const found = new Map<Binding, { values: number; first: number; emptied: number }>();
    for (const { key, values, first, emptied } of this.collector.reassigned) {
      const binding = this.asked(key);
      if (!binding) continue;
      const known = found.get(binding);
      if (!known) found.set(binding, { values, first, emptied });
      else {
        known.values += values;
        known.first = Math.min(known.first, first);
        known.emptied = Math.max(known.emptied, emptied);
      }
    }
    for (const [binding, { values, first, emptied }] of found) {
      const declared = binding.kind === "value" && binding.noValue ? 0 : 1;
      const isEmptied = emptied >= 0 && (declared > 0 || emptied > first);
      if (declared + values + Number(isEmptied) > 1) this.several.add(binding);
    }
  }

  private isSeveral(binding: Binding): boolean {
    if (this.collector.overflow || this.several.has(binding)) return true;
    return binding.kind === "value" && binding.several === true;
  }

  /** Qué enrutador da cada función, y si es seguro que da ese. */
  private readReturns(): void {
    for (const { fn, ref, call, isBare } of this.collector.returns) {
      const binding = ref && this.lookup(ref);
      const given = call ?? (binding?.kind === "value" ? binding.call : null);
      // En un archivo que no nombra ningún marco, `return slugify(x)` no es crear un enrutador.
      const isPlain = !this.collector.mayRoute && !(isBare && given && this.isReachable(given));
      this.forward(fn, isPlain && call ? null : given, binding);
      if (!binding || !(isRouter(this.kindOf(binding)) || isReceived(binding))) {
        this.doubtful.add(fn);
        continue;
      }
      if (binding.fn !== fn) {
        this.doubtful.add(fn);
        if (!this.gives.has(fn)) this.gives.set(fn, null);
        continue;
      }
      let own = this.gives.get(fn);
      if (!own) {
        own = new Set();
        this.gives.set(fn, own);
      }
      own.add(binding);
      this.returned.add(binding);
      if (this.isSeveral(binding)) this.doubtful.add(fn);
    }
  }

  /** Una función del archivo, o algo traído: `prices.clear` no lo es. */
  private isReachable(call: Call): boolean {
    if (call.kind !== "ref" || call.ref.rest.length === 0) return true;
    return this.lookup({ ...call.ref, rest: [] })?.kind === "import";
  }

  /** `return crear()`, o `const r = crear(); return r`: se apunta a quién se llama. */
  private forward(fn: string, call: Call | null, binding: Binding | null): void {
    const maker = call && this.makerName(call);
    if (!maker || (binding && this.isSeveral(binding))) {
      this.mixed.add(fn);
      return;
    }
    let found = this.forwards.get(fn);
    if (!found) {
      found = new Set();
      this.forwards.set(fn, found);
    }
    if (found.size < MAX_FORWARDS) found.add(maker);
  }

  /** Las funciones que no tienen enrutador propio y devuelven lo que da otra. */
  *forwarded(): Iterable<RawForward> {
    for (const [name, makers] of this.forwards) {
      // Las de dentro de otra no se buscan por su nombre, salvo en este archivo.
      if (name === "" || name.length > MAX_NAME || this.gives.has(name)) continue;
      const isUnsure = makers.size > 1 || this.mixed.has(name) || this.collector.overflow;
      for (const maker of makers) {
        if (maker.length <= MAX_NAME) yield { name, maker, ...(isUnsure && { isUnsure }) };
      }
    }
  }

  /** Si la llamada es la de `fastify-plugin`, lo que envuelve. */
  wrapperOf(call: Call): Wrapped | null {
    if (!call.wrapped) return null;
    if (call.kind === "required") {
      return call.specifier === "fastify-plugin" ? call.wrapped : null;
    }
    const found = this.imported(call.ref);
    if (found?.specifier !== "fastify-plugin") return null;
    const named = found.name === "default" || found.name === "*" || found.name === "fastifyPlugin";
    return named ? call.wrapped : null;
  }

  /** `const a = fp(x)` y `export default fp(x)`: con qué nombre se monta lo envuelto. */
  *wrapped(): Iterable<{ name: string; wrapped: Wrapped }> {
    for (const binding of this.all()) {
      if (binding.kind !== "value" || !binding.call) continue;
      const wrapped = this.wrapperOf(binding.call);
      if (wrapped) yield { name: this.madeName(binding), wrapped };
    }
    for (const [name, { call }] of this.collector.exported) {
      const wrapped = call && this.wrapperOf(call);
      if (wrapped) yield { name, wrapped };
    }
  }

  /** `let a;` y luego `a = express()`: es como haberlo declarado así (R1). */
  private assign(): void {
    for (const { name, key, call, fn, offset } of this.collector.assigned) {
      const scope = this.collector.questions[key]?.scope;
      // Solo lo que crea un enrutador: `x = crear()` se deja como está.
      if (!scope || !this.kindOfCall(call)) continue;
      let names = this.collector.bindings.get(scope);
      if (!names) {
        names = new Map();
        this.collector.bindings.set(scope, names);
      }
      const known = names.get(name);
      if (known && known.kind !== "value") continue;
      if (known?.call && this.kindOfCall(known.call)) continue;
      const module = scope.container !== null;
      const noValue = true as const;
      const fresh = { name, fn: module ? "" : fn, offset, module, field: false, noValue };
      const declared = known ?? fresh;
      names.set(name, { ...declared, kind: "value", call, type: known?.type ?? null, text: null });
    }
    this.followed.clear();
  }

  /** ¿Es solo otro nombre de algo, y lo sigue siendo? */
  private isAlias(binding: Binding): binding is Value & { alias: Ref } {
    // Con la lista de reasignados llena, de ninguno se sabe si lo sigue siendo.
    if (this.collector.overflow) return false;
    return writtenAsAlias(binding) && !this.reassigned.has(binding);
  }

  private isNest(from: Source): boolean {
    if (from.kind !== "held") return this.kindOfCall(from) === "nest";
    const binding = from.ref.rest.length === 0 ? this.lookup(from.ref) : null;
    if (binding?.kind !== "value" || !binding.call) return false;
    return this.kindOfCall(binding.call) === "nest";
  }

  /** `p.then(setup)`: el primer parámetro de `setup` es la aplicación (R9). */
  private deliver(): void {
    const { deliveries } = this.collector;
    if (deliveries.length === 0) return;
    const firsts = new Map<string, Binding>();
    for (const binding of this.all()) {
      if (binding.kind === "param" && binding.first) firsts.set(binding.fn, binding);
    }
    for (const { from, handler, start, end } of deliveries) {
      if (!this.isNest(from)) continue;
      const found = handler && this.lookup(handler);
      const isOutside =
        !handler ||
        found?.kind === "import" ||
        found?.kind === "param" ||
        Boolean(found && handler.rest.length > 0);
      if (isOutside) this.lost.push({ start, end });
      else if (handler.rest.length === 0) {
        const first = firsts.get(handler.root);
        if (first?.kind === "param" && !first.type) this.kinds.set(first, "nest");
      }
    }
  }

  private *all(): Iterable<Binding> {
    for (const names of this.collector.bindings.values()) yield* names.values();
    yield* this.collector.fields.values();
  }

  /** ¿Es de una función o de un bloque? */
  isLocal(key: number): boolean {
    const scope = this.collector.questions[key]?.scope;
    return scope ? scope.container === null : false;
  }

  /** ¿Lo declara el módulo, o un `namespace`? */
  isModuleName(key: number): boolean {
    return Boolean(this.collector.questions[key]?.scope?.container);
  }

  private declared({ key, root }: Ref): Binding | null {
    const scope = this.collector.questions[key]?.scope;
    return (scope && this.collector.bindings.get(scope)?.get(root)) || null;
  }

  /** Lo que es un nombre, siguiendo los que solo son otro nombre de algo. */
  lookup(ref: Ref): Binding | null {
    const binding = this.declared(ref);
    if (!binding || !this.isAlias(binding)) return binding;
    let found = this.followed.get(binding);
    if (found === undefined) {
      found = this.follow(binding);
      this.followed.set(binding, found);
    }
    return found;
  }

  private follow(alias: Value & { alias: Ref }): Binding | null {
    let ref = alias.alias;
    let rest = ref.rest;
    for (let step = 0; step < MAX_ALIASES && rest.length <= MAX_ALIASES; step += 1) {
      const next = this.declared(ref);
      if (!next) return null;
      if (this.isAlias(next)) {
        ref = next.alias;
        rest = [...ref.rest, ...rest];
        continue;
      }
      if (rest.length === 0) return next;
      // `express.Router` es lo mismo que importar `Router`. De un archivo del proyecto, solo con
      // `* as`: su `default` puede ser cualquier cosa.
      if (next.kind !== "import" || rest.length > 1) return null;
      const isDefault = next.imported === "default" && !next.specifier.startsWith(".");
      if (next.imported !== "*" && !isDefault) return null;
      const { name, fn, offset, module, field } = alias;
      const imported = rest[0] as string;
      const { specifier } = next;
      const taken = { specifier, imported, synthetic: true };
      return { kind: "import", ...taken, name, fn, offset, module, field };
    }
    return null;
  }

  private imported(ref: Ref): { specifier: string; name: string | null } | null {
    const binding = this.lookup(ref);
    if (binding?.kind !== "import") return null;
    return { specifier: binding.specifier, name: exportedName(binding.imported, ref.rest) };
  }

  kindOfCall(call: Call): Kind {
    if (call.kind === "required") return created(call.specifier, call.member ?? "default");
    const binding = this.lookup(call.ref);
    if (binding?.kind !== "import") return null;
    const { specifier, imported } = binding;
    const { rest } = call.ref;
    if (specifier === "@nestjs/core") {
      return imported === "NestFactory" && rest.join(".") === "create" ? "nest" : null;
    }
    const name = exportedName(imported, rest);
    return name === null ? null : created(specifier, name);
  }

  private kindOfType(ref: Ref): Kind {
    const found = this.imported(ref);
    return found?.name ? typed(found.specifier, found.name) : null;
  }

  kindOf(binding: Binding): Kind {
    let kind = this.kinds.get(binding);
    if (kind === undefined) {
      kind = null;
      if (binding.kind === "value") {
        if (binding.call) kind = this.kindOfCall(binding.call);
        if (!kind && binding.type) kind = this.kindOfType(binding.type);
      } else if (binding.kind === "param") kind = this.kindOfParameter(binding);
      this.kinds.set(binding, kind);
    }
    return kind;
  }

  private kindOfParameter(binding: Extract<Binding, { kind: "param" }>): Kind {
    const { type, written, from } = binding;
    if (type) return this.kindOfType(type);
    if (written) return typed(written.specifier, written.name);
    // De un `.then()` solo interesa la aplicación de NestJS, que se crea así (R9).
    return from && this.isNest(from) ? "nest" : null;
  }

  /**
   * Los nombres del módulo que son otro enrutador: así los encuentra quien los importa. De lo
   * importado no se sabe si lo es (`isRouter: false`).
   */
  *aliases(): Iterable<{ name: string; of: string; isRouter: boolean }> {
    for (const names of this.collector.bindings.values()) {
      for (const binding of names.values()) {
        if (!binding.module || !this.isAlias(binding)) continue;
        const { alias, name } = binding;
        const target = this.follow(binding);
        if (!target) continue;
        if (isRouter(this.kindOf(target))) {
          yield { name, of: this.routerName(target), isRouter: true };
        } else if (target.kind === "value" && target.module && alias.rest.length === 0) {
          // `const api = made`, con `made` lo que da una llamada.
          if (target.call && this.makerName(target.call)) {
            yield { name, of: target.name, isRouter: false };
          }
        } else if (target.kind === "import" && alias.rest.length === 0) {
          // Lo que sale de Express o de Fastify no es un enrutador hasta que se llama.
          const fromFramework = ["express", "fastify"].includes(target.specifier);
          if (!fromFramework) yield { name, of: target.name, isRouter: false };
        }
      }
    }
  }

  /** El nombre del enrutador que es lo que da una llamada: cada constante, el suyo. */
  private madeName({ name, fn, offset, module }: Binding): string {
    const found = module && fn === "" ? name : `${fn}/${name}@${offset}`;
    return found.length > MAX_NAME ? `/@${offset}` : found;
  }

  /** `const a = crear()`, con `crear` algo que se puede buscar. */
  madeRouter(binding: Value): string | null {
    // Lo que envuelve `fastify-plugin` se monta por el nombre de quien lo guarda.
    if (binding.call && this.wrapperOf(binding.call)) return this.madeName(binding);
    const found = binding.call && this.creator(binding.call);
    return found !== null && found.length <= MAX_NAME ? this.madeName(binding) : null;
  }

  /** A quién se llama para crearlo, también `C.crear`, si no es algo de un marco. */
  private makerName(call: Call): string | null {
    if (call.kind !== "ref" || this.kindOfCall(call)) return null;
    const { ref } = call;
    if (ref.rest.length === 0) return this.creator(call);
    if (this.isLocal(ref.key)) return null;
    return [ref.root, ...ref.rest].join(".");
  }

  /** Los que son lo que da una llamada: el enlazador busca qué devuelve. */
  *made(): Iterable<RawMade> {
    for (const binding of this.all()) {
      if (binding.kind !== "value" || !binding.call) continue;
      const maker = this.makerName(binding.call);
      if (maker === null) continue;
      // Con su tipo escrito ya es un enrutador, y lleva el nombre de los demás.
      const isTyped = isRouter(this.kindOf(binding));
      const name = isTyped ? this.routerName(binding) : this.madeName(binding);
      yield { name, maker, ...(this.isSeveral(binding) && { isUnsure: true }) };
    }
  }

  /** Los que salen del módulo con lo que da una llamada, sin ser un símbolo. */
  *madeExports(): Iterable<RawMade> {
    for (const [name, { call, values }] of this.collector.exported) {
      const maker = call && this.makerName(call);
      if (maker === null) continue;
      const isUnsure = values > 1 || this.collector.overflow;
      yield { name, maker, isExport: true, ...(isUnsure && { isUnsure }) };
    }
  }

  /** Lo que da llamar a cada función, por su nombre; `isUnsure`: puede dar otra cosa. */
  *returnedRouters(): Iterable<{ name: string; isUnsure: boolean }> {
    const claimed = new Set<string>();
    for (const binding of this.returned) {
      const name = this.routerName(binding);
      // Dos con el nombre de la función: según lo que corra es uno u otro.
      yield { name, isUnsure: claimed.has(name) || this.doubtful.has(binding.fn) };
      claimed.add(name);
    }
  }

  /** El de cada función que solo tiene uno y no le da su nombre porque recibe algo. */
  *soleRouters(): Iterable<RawSole> {
    for (const binding of this.all()) {
      const { fn } = binding;
      // Solo es el último recurso: si se ve lo que devuelve, es eso.
      if (this.count.get(fn) !== 1 || !this.receivers.has(fn) || this.gives.has(fn)) continue;
      if (isRouter(this.kindOf(binding))) yield { maker: fn, name: this.routerName(binding) };
    }
  }

  /** Su nombre en el módulo, o el de la función que lo crea o lo recibe. */
  routerName(binding: Binding): string {
    const found = this.fullName(binding);
    return found.length > MAX_NAME ? `/@${binding.offset}` : found;
  }

  private fullName(binding: Binding): string {
    const { name, fn, offset } = binding;
    if (binding.field) return name;
    if (fn === "") return binding.module ? name : `/${name}@${offset}`;
    if (this.returned.has(binding)) return fn;
    const own = `${fn}/${name}@${offset}`;
    // El nombre de la función es de lo que devuelve, y es otro.
    if (this.gives.has(fn)) return own;
    if (binding.kind === "param" && binding.first) return fn;
    return this.count.get(fn) === 1 && !this.receivers.has(fn) ? fn : own;
  }

  /** Todos los enrutadores del archivo, con su marco. */
  *routers(): Iterable<{ name: string; framework: Framework; isRoot: boolean }> {
    for (const binding of this.all()) {
      const kind = this.kindOf(binding);
      if (!isRouter(kind)) continue;
      yield { name: this.routerName(binding), ...kind };
    }
  }

  /** El nombre de quien crea algo, si se puede buscar: `const a = crear()` es como `crear`. */
  creator(call: Call): string | null {
    if (call.kind !== "ref" || call.ref.rest.length > 0) return null;
    const binding = this.lookup(call.ref);
    if (binding?.kind === "function") return binding.key;
    return this.isLocal(call.ref.key) ? null : call.ref.root;
  }

  private targetOfBinding(binding: Binding): Target {
    const kind = this.kindOf(binding);
    if (kind === "nest") return "nest";
    if (kind) {
      const { framework, isRoot } = kind;
      return { framework, router: this.routerName(binding), isRoot };
    }
    let router: string | null = null;
    if (binding.kind === "value") router = this.madeRouter(binding);
    else if (binding.kind === "import") {
      const fromFramework = ["express", "fastify"].includes(binding.specifier);
      const isShort = binding.name.length <= MAX_NAME;
      router = binding.module && !fromFramework && isShort ? binding.name : null;
    } else if (binding.kind === "param" && binding.fn !== "") {
      // Lo que se devuelve es de la función; el primero, solo si ella no da otra cosa.
      const isFirst = binding.first && !this.gives.has(binding.fn);
      if (this.returned.has(binding) || isFirst) router = binding.fn;
    }
    return router === null ? null : { framework: null, router, isRoot: false };
  }

  target(receiver: Receiver): Target {
    if (receiver.kind === "call") {
      const kind = this.kindOfCall(receiver.call);
      if (kind === "nest" || !kind) return kind;
      return { framework: kind.framework, router: null, isRoot: kind.isRoot };
    }
    if (receiver.kind === "field") {
      const binding = this.collector.fields.get(receiver.key);
      return binding ? this.targetOfBinding(binding) : null;
    }
    // Un campo de algo, `server.app.get()`, no se sabe qué es.
    if (receiver.ref.rest.length > 0) return null;
    const binding = this.lookup(receiver.ref);
    return binding ? this.targetOfBinding(binding) : null;
  }
}

export const isRouter = (kind: Kind): kind is Exclude<Kind, "nest" | null> =>
  kind !== null && kind !== "nest";
