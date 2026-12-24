// Con el recorrido hecho: qué es cada nombre apuntado y cuáles son enrutadores (R1 y R12 de la 1.5).
import type { Binding, Call, Collector, Receiver, Ref } from "./collect";

export type Framework = "express" | "fastify";

/** `nest`: una aplicación de NestJS, que no declara rutas pero sí su prefijo. */
export type Kind = { framework: Framework; isRoot: boolean } | "nest" | null;

/** En qué se declaran rutas. `framework: null`: lo sabe quien lo declara, en otro archivo. */
export type Target =
  { framework: string | null; router: string | null; isRoot: boolean } | "nest" | null;

/** Un nombre más largo se repetiría en cada ruta y en cada montaje. */
export const MAX_NAME = 500;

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

  constructor(collector: Collector) {
    this.collector = collector;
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

  lookup({ key, root }: Ref): Binding | null {
    const scope = this.collector.questions[key]?.scope;
    return (scope && this.collector.bindings.get(scope)?.get(root)) || null;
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
      } else if (binding.kind === "param" && binding.type) kind = this.kindOfType(binding.type);
      this.kinds.set(binding, kind);
    }
    return kind;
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
    if (binding.kind === "value") {
      const creator = binding.call && this.creator(binding.call);
      router = creator !== null && creator.length <= MAX_NAME ? creator : null;
    } else if (binding.kind === "import") {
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
