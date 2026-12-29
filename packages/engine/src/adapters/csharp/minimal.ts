// Minimal APIs (R16): qué expresiones son algo donde se declaran rutas y qué se declara en ellas.
import type { Endpoint, ModuleId, SymbolId } from "../../model/project";
import type { SyntaxNode } from "../shared/source";
import type { RawReference, RouteTemplate, ScopedMount, ScopedRoute, ScopedStep } from "../types";
import { verbOf } from "./attributes";
import { findLocal, type Scope } from "./locals";
import { argumentsOf, childrenOf, textOf, unwrap, valueNodeOf } from "./nodes";
import { templateOf } from "./strings";

/** Rutas y montajes de un archivo. */
export const MAX_ROUTES = 10_000;
/** Verbos de un `MapMethods`. */
const MAX_VERBS = 16;
/** Grupos unos dentro de otros en lo que devuelve un método. */
const MAX_CHAIN = 16;
/** Lo que envuelve a un valor sin cambiar cuál es, y en qué campo lo lleva. */
const INSIDE: ReadonlyMap<string, string> = new Map([
  ["cast_expression", "value"],
  ["as_expression", "left"],
  ["assignment_expression", "right"],
]);

const VERBS: ReadonlyMap<string, Endpoint["method"]> = new Map([
  ["MapGet", "GET"],
  ["MapPost", "POST"],
  ["MapPut", "PUT"],
  ["MapDelete", "DELETE"],
  ["MapPatch", "PATCH"],
]);

const words = (text: string): ReadonlySet<string> => new Set(text.split(" "));

/**
 * Los de ASP.NET que devuelven el mismo sitio donde se declaran rutas. Uno que no esté aquí ni en la
 * lista de abajo no se da por seguro: se mira qué devuelve.
 */
const FLUENT = words(
  "Accepts Add AddEndpointFilter AddEndpointFilterFactory AddOpenApiOperationTransformer " +
    "AllowAnonymous CacheOutput DisableAntiforgery DisableCors DisableHttpMetrics " +
    "DisableRateLimiting DisableRequestTimeout DisableValidation ExcludeFromDescription " +
    "ExcludeFromOpenApi Finally HasApiVersion HasDeprecatedApiVersion IsApiVersionNeutral " +
    "MapToApiVersion Produces ProducesProblem ProducesValidationProblem ReportApiVersions " +
    "RequireAuthorization RequireCors RequireHost RequireRateLimiting ShortCircuit " +
    "WithApiVersionSet WithDescription WithDisplayName WithFormOptions WithGroupName " +
    "WithHttpLogging WithMetadata WithName WithOpenApi WithOrder WithRequestTimeout WithSummary " +
    "WithTags " +
    // De `Asp.Versioning`: agrupa versiones y no pone nada en la ruta.
    "NewVersionedApi",
);

/**
 * Lo que de ASP.NET o de `object` no devuelve un sitio de rutas. `Map` sí lo devuelve, y no se
 * entiende.
 */
const NOT_ROUTERS = words(
  "Map MapWhen New CreateApplicationBuilder CreateScope CreateAsyncScope Run " +
    "RunAsync Start StartAsync StopAsync Equals GetHashCode GetType ToString " +
    "MapGet MapPost MapPut MapDelete MapPatch MapMethods MapFallback MapFallbackToAreaController " +
    "MapFallbackToAreaPage MapFallbackToController MapFallbackToFile MapFallbackToPage " +
    "MapControllers MapControllerRoute MapDefaultControllerRoute MapAreaControllerRoute " +
    "MapDynamicControllerRoute MapDynamicPageRoute MapRazorPages MapRazorComponents MapHub " +
    "MapBlazorHub MapConnectionHandler MapConnections MapGrpcService MapHealthChecks " +
    "MapHealthChecksUI MapIdentityApi MapOpenApi MapSwagger MapStaticAssets MapReverseProxy " +
    "MapPrometheusScrapingEndpoint",
);

export const BUILDER_TYPES: ReadonlySet<string> = new Set([
  "WebApplication",
  "IEndpointRouteBuilder",
  "RouteGroupBuilder",
  "IVersionedEndpointRouteBuilder",
]);

/**
 * El tipo de quien monta la tubería. No es un sitio de rutas: solo su `UseEndpoints` da uno, y es la
 * aplicación nada más si se sabe que la tubería es la suya.
 */
export const APP_BUILDER = "IApplicationBuilder";

/** El último tramo de un tipo escrito, con su espacio de nombres o sin él. */
export const typeName = (written: string): string => written.slice(written.lastIndexOf(".") + 1);

const HOSTS: ReadonlySet<string> = new Set([
  "CreateBuilder",
  "CreateSlimBuilder",
  "CreateEmptyBuilder",
]);

/** `undefined`: no es un sitio donde declarar rutas. */
export type Router = string | null | undefined;

interface Call {
  node: SyntaxNode;
  /** Sin sus argumentos genéricos. */
  name: string;
  target: SyntaxNode;
}

/** De dónde sale un enrutador que no es un parámetro ni la aplicación. */
interface Origin {
  parent: string | null;
  /** El prefijo de un `MapGroup`; `null`: no añade ninguno que se sepa. */
  template: RouteTemplate | null;
  /** La llamada que lo devuelve: al enlazar se sabe qué pone. */
  call?: RawReference;
}

export class Minimal {
  readonly routes: ScopedRoute[] = [];
  readonly mounts: ScopedMount[] = [];
  complete = true;
  /** El símbolo que se está leyendo. */
  from: ModuleId | SymbolId = "m:";
  private readonly known = new Map<number, Router>();
  private readonly pipelines = new Map<number, SyntaxNode | null>();
  private readonly origins = new Map<string, Origin>();
  private readonly source: string;

  constructor(source: string) {
    this.source = source;
  }

  /** `a.B(…)`: el nombre y a quién se le llama. */
  callOf(node: SyntaxNode): Call | null {
    if (node.type !== "invocation_expression") return null;
    const called = node.childForFieldName("function");
    if (called?.type !== "member_access_expression") return null;
    const target = called.childForFieldName("expression");
    const name = called.childForFieldName("name");
    if (!target || !name) return null;
    const written =
      name.type === "generic_name"
        ? childrenOf(name).find((child) => child.type === "identifier")
        : name;
    if (!written || written.endIndex - written.startIndex > 80) return null;
    return { node, name: textOf(this.source, written), target };
  }

  private isNamed(node: SyntaxNode, name: string): boolean {
    return node.endIndex - node.startIndex === name.length && textOf(this.source, node) === name;
  }

  /** `WebApplication.CreateBuilder(…)`. */
  isHost(node: SyntaxNode | null): boolean {
    const call = node && this.callOf(node);
    return !!call && HOSTS.has(call.name) && this.isNamed(call.target, "WebApplication");
  }

  private add<T>(list: T[], item: T): void {
    if (list.length >= MAX_ROUTES) this.complete = false;
    else list.push(item);
  }

  /**
   * Dónde se declara lo que se le pide a esta expresión. Sin recursión: la cadena puede ser larga.
   * `refer` da la referencia a una llamada que no se conoce, para saber al enlazar qué devuelve.
   */
  routerOf(
    expression: SyntaxNode | null,
    scope: Scope,
    refer: (call: SyntaxNode) => RawReference | null,
  ): Router {
    const chain: Call[] = [];
    let found: Router;
    for (let node = unwrap(expression); node; ) {
      if (this.known.has(node.id)) {
        found = this.known.get(node.id);
        break;
      }
      if (node.type === "identifier") {
        found = findLocal(scope, textOf(this.source, node))?.router;
        break;
      }
      // `(T)x`, `x as T` y `a = x` valen lo que `x`.
      const inner = INSIDE.get(node.type);
      if (inner) {
        node = unwrap(node.childForFieldName(inner));
        continue;
      }
      const call = this.callOf(node);
      if (!call) break;
      if (call.name === "Create" && this.isNamed(call.target, "WebApplication")) {
        found = null;
        break;
      }
      if (call.name === "Build") {
        const target = unwrap(call.target);
        const isHost =
          target?.type === "identifier"
            ? findLocal(scope, textOf(this.source, target))?.isHostBuilder === true
            : this.isHost(target);
        found = isHost ? null : undefined;
        break;
      }
      if (NOT_ROUTERS.has(call.name)) break;
      chain.push(call);
      node = unwrap(call.target);
    }
    for (let call = chain.pop(); call; call = chain.pop()) {
      if (found !== undefined) found = this.step(call, found, scope, refer);
      this.known.set(call.node.id, found);
    }
    return found;
  }

  /** Lo que devuelve una llamada hecha sobre un sitio de rutas. */
  private step(
    { node, name }: Call,
    router: string | null,
    scope: Scope,
    refer: (call: SyntaxNode) => RawReference | null,
  ): string | null {
    const at = `${node.startIndex}:${node.endIndex}`;
    if (name === "MapGroup") {
      const [first] = argumentNodes(node);
      const template = first ? this.templateIn(first, scope) : { pieces: [], raw: "" };
      return this.child(`/g${at}`, { parent: router, template });
    }
    if (FLUENT.has(name)) return router;
    const result = refer(node);
    const extra = result ? { result } : { isDoubtful: true };
    const origin = { parent: router, template: null, ...(result && { call: result }) };
    return this.child(`/r${at}`, origin, extra);
  }

  /**
   * Sin los `UseX` de delante, que devuelven la misma tubería, ni lo que envuelve a un valor. Solo
   * para una tubería: delante de un verbo no pueden ser los de ASP.NET, y se mira qué devuelven.
   * Cada nodo se recorre una vez: en una cadena de miles, hacerlo en cada eslabón es cuadrático.
   */
  pipelineOf(expression: SyntaxNode): SyntaxNode | null {
    const passed: number[] = [];
    let node = unwrap(expression);
    while (node) {
      const known = this.pipelines.get(node.id);
      if (known !== undefined) {
        node = known;
        break;
      }
      const inner = INSIDE.get(node.type);
      const call = inner ? null : this.callOf(node);
      if (!inner && (!call || !/^Use\p{Lu}/u.test(call.name))) break;
      passed.push(node.id);
      node = unwrap(call ? call.target : node.childForFieldName(inner as string));
    }
    for (const id of passed) this.pipelines.set(id, node);
    return node;
  }

  private child(name: string, origin: Origin, extra: Partial<ScopedMount> = {}): string {
    this.origins.set(name, origin);
    this.add(this.mounts, {
      router: origin.parent,
      child: { kind: "router", name },
      template: origin.template,
      from: this.from,
      ...extra,
    });
    return name;
  }

  /**
   * Los pasos que lleva un enrutador desde el que recibió el método; `null` si no sale de él.
   * `isDoubtful`: por el camino hay algo que no se sabe qué devuelve.
   */
  returned(router: string | null, received: string | null) {
    const steps: ScopedStep[] = [];
    let isDoubtful = false;
    let at = router;
    for (let depth = 0; at !== received; depth += 1) {
      const origin = at === null || depth >= MAX_CHAIN ? undefined : this.origins.get(at);
      if (!origin) return null;
      if (origin.template) steps.push({ template: origin.template });
      else if (origin.call) steps.push({ call: origin.call });
      else isDoubtful = true;
      at = origin.parent;
    }
    return { steps: steps.reverse(), isDoubtful };
  }

  private templateIn(node: SyntaxNode, scope: Scope): RouteTemplate {
    return templateOf(this.source, node, (name) => findLocal(scope, name) !== null);
  }

  /** `new[] { "GET" }`, `["PUT"]`: los verbos escritos; `null` si no se lee la lista. */
  private verbsOf(node: SyntaxNode): (Endpoint["method"] | null)[] | null {
    let list: SyntaxNode | undefined;
    if (node.type === "collection_expression") list = node;
    else if (node.type.endsWith("array_creation_expression")) {
      list = childrenOf(node).find((child) => child.type === "initializer_expression");
    } else if (node.type === "object_creation_expression") {
      list = node.childForFieldName("initializer") ?? undefined;
    }
    if (!list) return null;
    const items = childrenOf(list);
    if (items.length === 0 || items.length > MAX_VERBS) return null;
    return items.map((item) => {
      let value: SyntaxNode | undefined = item;
      while (value?.type === "collection_element" || value?.type === "expression_element") {
        value = childrenOf(value)[0];
      }
      return value ? verbOf(this.source, value) : null;
    });
  }

  /**
   * `app.MapGet("/x", Handler)`. `handlerOf` dice a qué se refiere un nombre que se pasa; `true` si
   * la llamada era de rutas, se haya podido leer o no.
   */
  route(
    call: Call,
    router: string | null,
    scope: Scope,
    handlerOf: (node: SyntaxNode) => RawReference | null,
    span: ScopedRoute["span"],
  ): boolean {
    const isList = call.name === "MapMethods";
    const verb = VERBS.get(call.name);
    if (!verb && !isList) return false;
    const written = argumentsOf(call.node.childForFieldName("arguments"));
    const values = argumentNodes(call.node);
    const named = (name: string) => {
      const found = written.find((argument) => {
        const label = argument.childForFieldName("name");
        return label !== null && textOf(this.source, label) === name;
      });
      return found ? valueNodeOf(found) : null;
    };
    const pattern = named("pattern") ?? values[0];
    const handler = named("handler") ?? (values.length > 1 ? values.at(-1) : undefined);
    if (!pattern || !handler) return true;
    const template: RouteTemplate = this.templateIn(pattern, scope);
    let verbs: (Endpoint["method"] | null)[] = verb ? [verb] : [];
    if (isList) verbs = (values[1] && this.verbsOf(values[1])) || [null];
    const reference = handlerOf(handler);
    for (const method of verbs) {
      this.add(this.routes, {
        router,
        method: method ?? "ANY",
        template,
        handler: reference,
        isExact: method !== null,
        guards: [...BUILDER_TYPES],
        span,
        from: this.from,
      });
    }
    return true;
  }

  /** El sitio al que se le ha asignado otro: cuelga del nuevo, sin darlo por seguro. */
  doubt(router: string | null, at: SyntaxNode): string {
    return this.child(
      `/a${at.startIndex}`,
      { parent: router, template: null },
      { isDoubtful: true },
    );
  }

  /** La tubería de un `Configure`: el enlazador dirá si es la de la aplicación. */
  host(name: string, symbol: SymbolId): void {
    const child = { kind: "router", name } as const;
    this.add(this.mounts, { router: null, child, template: null, from: symbol, host: symbol });
  }

  /** Un método que se pasa a una rama que no se entiende, o que se llama desde ella. */
  branch(reference: RawReference): void {
    const child = { kind: "call", reference } as const;
    this.add(this.mounts, {
      router: null,
      child,
      template: null,
      from: this.from,
      isBranch: true,
    });
  }

  /** A qué se entrega un sitio de rutas: el método de otro que lo recibe. */
  mount(router: string | null, reference: RawReference): void {
    this.add(this.mounts, {
      router,
      child: { kind: "call", reference },
      template: null,
      from: this.from,
    });
  }

  /** ¿Es de los de ASP.NET, que no entregan nada a nadie? */
  static isOwn(name: string): boolean {
    return VERBS.has(name) || FLUENT.has(name) || name === "MapGroup" || name === "MapMethods";
  }
}

export const argumentNodes = (node: SyntaxNode): SyntaxNode[] =>
  argumentsOf(node.childForFieldName("arguments")).flatMap(
    (argument) => valueNodeOf(argument) ?? [],
  );
