// Minimal APIs (R16): qué expresiones son algo donde se declaran rutas y qué se declara en ellas.
import type { Endpoint, ModuleId, SymbolId } from "../../model/project";
import type { SyntaxNode } from "../shared/source";
import type { RawReference, RouteTemplate, ScopedMount, ScopedRoute } from "../types";
import { verbOf } from "./attributes";
import { findLocal, type Scope } from "./locals";
import { argumentsOf, childrenOf, textOf, unwrap, valueNodeOf } from "./nodes";
import { templateOf } from "./strings";

/** Rutas y montajes de un archivo. */
export const MAX_ROUTES = 10_000;
/** Verbos de un `MapMethods`. */
const MAX_VERBS = 16;

const VERBS: ReadonlyMap<string, Endpoint["method"]> = new Map([
  ["MapGet", "GET"],
  ["MapPost", "POST"],
  ["MapPut", "PUT"],
  ["MapDelete", "DELETE"],
  ["MapPatch", "PATCH"],
]);

/** Devuelven el mismo sitio donde se declaran rutas. */
const FLUENT: ReadonlySet<string> = new Set(
  (
    "WithTags RequireAuthorization AllowAnonymous WithOpenApi WithName WithGroupName WithMetadata " +
    "AddEndpointFilter RequireCors RequireRateLimiting CacheOutput DisableAntiforgery " +
    "WithDescription WithSummary WithApiVersionSet HasApiVersion MapToApiVersion RequireHost"
  ).split(" "),
);

export const BUILDER_TYPES: ReadonlySet<string> = new Set([
  "WebApplication",
  "IEndpointRouteBuilder",
  "RouteGroupBuilder",
]);

const HOSTS: ReadonlySet<string> = new Set([
  "CreateBuilder",
  "CreateSlimBuilder",
  "CreateEmptyBuilder",
]);

/** `undefined`: no es un sitio donde declarar rutas. */
export type Router = string | null | undefined;

interface Call {
  node: SyntaxNode;
  name: string;
  target: SyntaxNode;
}

export class Minimal {
  readonly routes: ScopedRoute[] = [];
  readonly mounts: ScopedMount[] = [];
  complete = true;
  /** El símbolo que se está leyendo. */
  from: ModuleId | SymbolId = "m:";
  private readonly known = new Map<number, Router>();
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
    if (!target || !name || name.endIndex - name.startIndex > 80) return null;
    return { node, name: textOf(this.source, name), target };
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

  /** Dónde se declara lo que se le pide a esta expresión. Sin recursión: la cadena puede ser larga. */
  routerOf(expression: SyntaxNode | null, scope: Scope): Router {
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
      if (call.name !== "MapGroup" && !FLUENT.has(call.name)) break;
      chain.push(call);
      node = unwrap(call.target);
    }
    for (let call = chain.pop(); call; call = chain.pop()) {
      if (found !== undefined && call.name === "MapGroup") {
        const [first] = argumentNodes(call.node);
        const name = `/g${call.node.startIndex}:${call.node.endIndex}`;
        this.add(this.mounts, {
          router: found,
          child: { kind: "router", name },
          template: first ? this.templateIn(first, scope) : { pieces: [], raw: "" },
          from: this.from,
        });
        found = name;
      }
      this.known.set(call.node.id, found);
    }
    return found;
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
    const name = `/a${at.startIndex}`;
    this.add(this.mounts, {
      router,
      child: { kind: "router", name },
      template: null,
      from: this.from,
      isDoubtful: true,
    });
    return name;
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
