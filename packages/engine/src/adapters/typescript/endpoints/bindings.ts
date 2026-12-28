// Con el recorrido hecho: qué es cada nombre apuntado y cuáles son enrutadores (R1 y R12 de la 1.5).
import { MAX_ALIASES, type RawMade, type RawSole } from "../../types";
import type { Binding, Call, Collector, Receiver, Ref, Source } from "./collect";

export type Framework = "express" | "fastify";

/** `nest`: una aplicación de NestJS, que no declara rutas pero sí su prefijo. */
export type Kind = { framework: Framework; isRoot: boolean } | "nest" | null;

/** En qué se declaran rutas. `framework: null`: lo sabe quien lo declara, en otro archivo. */
export type Target =
  { framework: string | null; router: string | null; isRoot: boolean } | "nest" | null;

/** Un nombre más largo se repetiría en cada ruta y en cada montaje. */
export const MAX_NAME = 500;
type Value = Extract<Binding, { kind: "value" }>;

/** ¿Está escrito como otro nombre de algo? */
const writtenAsAlias = (binding: Binding): binding is Value & { alias: Ref } =>
  binding.kind === "value" && binding.alias !== undefined && !binding.call && !binding.type;

const NEST_APPS = new Set(["INestApplication", "NestExpressApplication", "NestFastifyApplication"]);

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
  /** Los que se devuelven desde su función. */
  private readonly returned = new Set<Binding>();
  /** Cuántos enrutadores hay en cada función. */
  private readonly count = new Map<string, number>();
  /** Las que devuelven un enrutador: su primer parámetro no es él. */
  private readonly creators = new Set<string>();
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
    for (const key of collector.reassigned) {
      const { scope, asked } = collector.questions[key] ?? {};
      const binding = scope && asked ? collector.bindings.get(scope)?.get(asked) : undefined;
      if (binding) this.reassigned.add(binding);
    }
    this.assign();
    this.deliver();
    for (const { fn, ref } of collector.returns) {
      const binding = this.lookup(ref);
      if (binding && binding.fn === fn) this.returned.add(binding);
    }
    for (const binding of this.all()) {
      if (binding.fn === "") continue;
      if (binding.kind === "param" && binding.first) this.receivers.add(binding.fn);
      if (!isRouter(this.kindOf(binding))) continue;
      this.count.set(binding.fn, (this.count.get(binding.fn) ?? 0) + 1);
      if (this.returned.has(binding)) this.creators.add(binding.fn);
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
      const declared = known ?? { name, fn: module ? "" : fn, offset, module, field: false };
      names.set(name, { ...declared, kind: "value", call, type: known?.type ?? null, text: null });
    }
    this.followed.clear();
  }

  /** ¿Es solo otro nombre de algo, y lo sigue siendo? */
  private isAlias(binding: Binding): binding is Value & { alias: Ref } {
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
      yield { name, maker };
    }
    for (const { name, call } of this.collector.exported) {
      const maker = this.makerName(call);
      if (maker !== null) yield { name, maker, isExport: true };
    }
  }

  /** Los enrutadores que su función devuelve a la vista, o que pueden serlo: los que recibe. */
  *returnedRouters(): Iterable<string> {
    for (const binding of this.returned) {
      const received =
        binding.kind === "param" && !binding.type && !binding.written && !binding.isPrimitive;
      if (received || isRouter(this.kindOf(binding))) yield this.routerName(binding);
    }
  }

  /** El de cada función que solo tiene uno y no le da su nombre porque recibe algo. */
  *soleRouters(): Iterable<RawSole> {
    for (const binding of this.all()) {
      const { fn } = binding;
      if (this.count.get(fn) !== 1 || !this.receivers.has(fn) || this.creators.has(fn)) continue;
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
    if (binding.kind === "param" && binding.first) return fn;
    if (this.returned.has(binding)) return fn;
    if (this.count.get(fn) === 1 && !this.receivers.has(fn)) return fn;
    return `${fn}/${name}@${offset}`;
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
    } else if (binding.kind === "param" && binding.first && binding.fn !== "") {
      router = this.creators.has(binding.fn) ? null : binding.fn;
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
