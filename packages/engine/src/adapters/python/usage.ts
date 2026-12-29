// La segunda pasada por el árbol (3.2): imports, ámbitos, llamadas, bases y lo que puede declarar
// rutas. Con una pila, sin recursión. No decide nada: el ámbito de un nombre no se sabe hasta el
// final, y para entonces están `references.ts` y `endpoints.ts`.
import type { CancelSignal } from "../../parsing/code-parser";
import { CHECK_EVERY } from "../shared/names";
import { firstChildOf, namedChildren, type SyntaxNode } from "../shared/source";
import {
  chainOf,
  literalType,
  type TypeName,
  typeOfAnnotation,
  typeOfCall,
  typeOfValue,
} from "./annotations";
import type { Context, Draft } from "./context";
import {
  assign,
  type Bound,
  boundIn,
  type ClassInfo,
  createScope,
  find,
  type LocalClass,
  MAX_NAME,
  MAX_SCOPES,
  moduleOf,
  type Scope,
  type Source,
  targetOf,
  targetsIn,
} from "./scopes";

/** Nombres que traen los imports de un archivo, entre todos (R28 de la 1.4). */
const MAX_IMPORTED = 10_000;
/** Usos que se apuntan antes de quitar los repetidos. */
const MAX_USES = 100_000;
/** Otros nombres de algo que se apuntan: puede haber una asignación por línea. */
const MAX_ALIASED = 20_000;
/** Cada cuántos nodos se mira si se ha cancelado. */

/** Los que declaran una ruta cuando se les da la función: `app.get("/x")(f)`. */
const ROUTE_DECORATORS: ReadonlySet<string> = new Set(
  "get post put patch delete head options route api_route websocket".split(" "),
);

/** Llamadas con un nombre como primer argumento que se guardan de un archivo. */
const MAX_HANDED = 20_000;

/** Los que meten rutas en `urlpatterns`, y en qué argumento van. */
const LIST_METHODS: ReadonlyMap<string, number> = new Map([
  ["append", 0],
  ["extend", 0],
  ["insert", 1],
]);

/** Los métodos que declaran o montan rutas. */
const ROUTE_CALLS: ReadonlySet<string> = new Set([
  "add_url_rule",
  "add_api_route",
  "add_api_websocket_route",
  "include_router",
  "register_blueprint",
  "mount",
]);

export interface FoundImport {
  specifier: string;
  typeOnly: boolean;
  names: Source[];
  node: SyntaxNode;
}

/** Lo que va delante de lo que se llama. */
export type Base =
  | { kind: "none" | "super" | "other" }
  /** `a`, o `a.b.c`. */
  | { kind: "chain"; parts: string[] }
  /** `Repo().f()`. */
  | { kind: "built"; type: string };

export interface Use {
  kind: "calls" | "extends";
  base: Base;
  name: string;
  scope: Scope;
  owner: Draft | null;
  start: number;
  end: number;
}

/** Lo que decora algo. */
export interface Decorates {
  draft: Draft | null;
  name: string;
}

export interface CallSite {
  node: SyntaxNode;
  scope: Scope;
  decorates: Decorates | null;
  /** La función que se le da sin decorador, en `app.get("/x")(f)`. */
  applied?: SyntaxNode;
}

/** Un decorador sin paréntesis de algo que es un símbolo. */
export interface Decorator {
  draft: Draft;
  scope: Scope;
  chain: string[];
}

/** `x = algo(…)`. */
export interface Made {
  name: string;
  scope: Scope;
  call: SyntaxNode;
  /** Dónde se asigna. */
  at: number;
  /** Dentro de un `if`, un `try` o un bucle. */
  isConditional: boolean;
  /** Puede no correr: no cuenta un `with`, que sí corre lo de dentro. */
  isSkippable?: boolean;
}

/** `x = y`: quizá otro nombre del mismo enrutador. */
export interface Aliased {
  name: string;
  /** Donde acaba `name`. */
  scope: Scope;
  of: string;
  /** Desde donde se lee `of`. */
  from: Scope;
  at: number;
  /** Escrito dentro de una condición, un bucle o un `try`. */
  isConditional: boolean;
}

/** El `methods = …` del cuerpo de una clase, que en una vista de Flask dice sus verbos. */
export interface ViewMethods {
  draft: Draft;
  /** `null`: se le suma algo con `+=`. */
  value: SyntaxNode | null;
  /** Escrito dentro de una condición, o sumado: puede no ser ese. */
  isDoubtful: boolean;
}

/** `self.x = algo(…)`. */
export interface Saved extends Pick<Made, "name" | "call" | "at" | "scope"> {
  cls: ClassInfo;
}

export interface Usage {
  module: Scope;
  imports: FoundImport[];
  /** Los nombres que se importan dentro de una función o de una clase. */
  nested: Source[];
  uses: Use[];
  /** Los decoradores con paréntesis y las llamadas que pueden montar rutas. */
  calls: CallSite[];
  made: Made[];
  aliases: Aliased[];
  /** No han cabido todos. */
  aliasesCut?: true;
  viewMethods: ViewMethods[];
  saved: Saved[];
  decorators: Decorator[];
  /**
   * Cada `return` con valor que no es `None`. `name: null`: no es un nombre suelto; si es lo que da
   * una llamada, va en `call`.
   */
  returns: { scope: Scope; name: string | null; call?: SyntaxNode }[];
  /** `f(app)`: llamadas a las que se les da un nombre como primer argumento. */
  handed: { node: SyntaxNode; scope: Scope }[];
  /** Los parámetros de cada función, en orden. */
  params: Map<Scope, string[]>;
  /** Lo que se asigna o se suma a `urlpatterns` en el módulo. */
  urlpatterns: SyntaxNode[];
  /** Todos los ámbitos de función, para los parámetros que son una aplicación. */
  functions: Scope[];
  complete: boolean;
}

interface Frame {
  node: SyntaxNode;
  scope: Scope;
  owner: Draft | null;
  conditional: boolean;
  /** En un `except`, o en lo que solo corre si no se están comprobando los tipos. */
  fallback: boolean;
  typeOnly: boolean;
  decorates: Decorates | null;
  /** Condicional por algo más que un `with`. */
  skippable?: boolean;
}

/** Lo que un nodo hereda del de encima. */
type At = Omit<Frame, "node" | "decorates">;

const COMPREHENSIONS: ReadonlySet<string> = new Set([
  "list_comprehension",
  "set_comprehension",
  "dictionary_comprehension",
  "generator_expression",
]);
const CONDITIONAL: ReadonlySet<string> = new Set([
  "try_statement",
  "while_statement",
  "with_statement",
  "match_statement",
]);

class Walk {
  readonly usage: Usage;
  private readonly context: Context;
  private readonly stack: Frame[] = [];
  private readonly drafts: ReadonlyMap<number, Draft>;
  private imported = 0;

  constructor(context: Context) {
    this.context = context;
    this.drafts = new Map(context.drafts.map((draft) => [draft.nameSpan.startOffset, draft]));
    this.usage = {
      module: createScope("module", null),
      imports: [],
      nested: [],
      uses: [],
      calls: [],
      made: [],
      aliases: [],
      viewMethods: [],
      saved: [],
      decorators: [],
      returns: [],
      handed: [],
      params: new Map(),
      urlpatterns: [],
      functions: [],
      complete: true,
    };
  }

  run(root: SyntaxNode, signal: CancelSignal): Usage {
    const { module } = this.usage;
    this.push([root], {
      scope: module,
      owner: null,
      conditional: false,
      fallback: false,
      typeOnly: false,
    });
    let visited = 0;
    for (let frame = this.stack.pop(); frame; frame = this.stack.pop()) {
      visited += 1;
      if (visited % CHECK_EVERY === 0 && signal.aborted) break;
      this.visit(frame);
    }
    return this.usage;
  }

  /** En orden: el primero queda arriba. */
  private push(
    nodes: readonly (SyntaxNode | null | undefined)[],
    at: At,
    decorates: Decorates | null = null,
  ): void {
    const { scope, owner, conditional, fallback, typeOnly, skippable } = at;
    for (let at = nodes.length - 1; at >= 0; at -= 1) {
      const node = nodes[at];
      if (!node) continue;
      const frame = { node, scope, owner, conditional, fallback, typeOnly, decorates };
      this.stack.push(skippable ? { ...frame, skippable } : frame);
    }
  }

  private text(node: SyntaxNode): string {
    return this.context.text(node);
  }

  private use(use: Use): void {
    if (use.name.length > MAX_NAME) return;
    if (this.usage.uses.length < MAX_USES) this.usage.uses.push(use);
    else this.usage.complete = false;
  }

  private visit(frame: Frame): void {
    const { node, scope } = frame;
    const { type } = node;
    if (type === "comment") return;
    if (COMPREHENSIONS.has(type)) {
      const inner = this.enter("comprehension", scope);
      if (inner) this.push(node.namedChildren, { ...frame, scope: inner });
      return;
    }
    switch (type) {
      case "import_statement":
      case "import_from_statement":
      case "future_import_statement":
        this.importStatement(frame);
        return;
      case "function_definition":
        this.function(frame, node, []);
        return;
      case "class_definition":
        this.class(frame, node);
        return;
      case "decorated_definition":
        this.decorated(frame);
        return;
      case "lambda":
        this.lambda(frame);
        return;
      case "call":
        this.call(frame);
        return;
      case "assignment":
        this.assignment(frame);
        return;
      case "augmented_assignment":
        this.augmented(frame);
        return;
      case "if_statement":
        this.if(frame);
        return;
      case "global_statement":
      case "nonlocal_statement": {
        const names = type === "global_statement" ? scope.globals : scope.outer;
        for (const child of namedChildren(node)) names.add(this.text(child));
        return;
      }
      case "named_expression": {
        const name = node.childForFieldName("name");
        let target = scope;
        while (target.kind === "comprehension" && target.parent) target = target.parent;
        if (name) this.unknown(target, name, frame.fallback);
        break;
      }
      case "for_statement":
      case "for_in_clause": {
        const left = node.childForFieldName("left");
        if (left) this.unknown(scope, left, frame.fallback);
        if (type === "for_statement") {
          this.push(node.namedChildren, { ...frame, conditional: true, skippable: true });
          return;
        }
        break;
      }
      case "as_pattern": {
        const alias = node.childForFieldName("alias");
        if (alias) this.unknown(scope, alias, frame.fallback);
        break;
      }
      case "case_clause":
        this.pattern(node, scope, frame.fallback);
        break;
      case "except_clause":
      case "except_group_clause": {
        const inside = { ...frame, conditional: true, skippable: true, fallback: true };
        this.push(node.namedChildren, inside);
        return;
      }
      case "return_statement": {
        let value = firstChildOf(node);
        while (value?.type === "parenthesized_expression") value = firstChildOf(value);
        if (value && value.type !== "none" && scope.kind === "function") {
          const name = value.type === "identifier" ? this.text(value) : null;
          const call = value.type === "call" ? value : undefined;
          this.usage.returns.push({ scope, name, ...(call && { call }) });
        }
        break;
      }
    }
    const conditional = frame.conditional || CONDITIONAL.has(type);
    const skippable = frame.skippable || (CONDITIONAL.has(type) && type !== "with_statement");
    this.push(node.namedChildren, { ...frame, conditional, skippable });
  }

  /** `null`: hay demasiados ámbitos unos dentro de otros, y lo de dentro no se mira. */
  private enter(
    kind: Scope["kind"],
    parent: Scope,
    cls: ClassInfo | null = null,
    fn = parent.fn,
  ): Scope | null {
    if (parent.depth < MAX_SCOPES) return createScope(kind, parent, cls, fn);
    this.usage.complete = false;
    return null;
  }

  /** Apunta que desde `scope` se le da a ese nombre un valor. */
  private write(
    bound: Bound,
    scope: Scope,
    type: TypeName,
    at: number,
    isFallback: boolean,
    isOuter = false,
  ): void {
    assign(bound, { type, scope, at, isFallback, isOuter });
  }

  /** Todo lo que se asigne ahí deja de saberse de qué tipo es. */
  private unknown(scope: Scope, target: SyntaxNode, isFallback: boolean): void {
    const { names, attributes } = targetsIn(target);
    for (const node of names) {
      const name = this.text(node);
      const into = targetOf(scope, name);
      const bound = boundIn(into.names, name);
      this.write(bound, scope, null, node.startIndex, isFallback, into !== scope);
    }
    for (const node of attributes) {
      const found = this.attribute(scope, node);
      if (!found) continue;
      const bound = boundIn(found.cls.attributes, found.name);
      this.write(bound, scope, null, node.startIndex, isFallback);
    }
  }

  /** `self.x`, dentro de un método. */
  private attribute(scope: Scope, node: SyntaxNode) {
    const object = node.childForFieldName("object");
    const name = node.childForFieldName("attribute");
    if (object?.type !== "identifier" || !name) return null;
    const self = this.text(object);
    const owner = find(scope, self);
    if (owner?.local?.self === self) owner.local.cls.assigned.add(this.text(name));
    if (owner?.self !== self || !owner.cls) return null;
    return { cls: owner.cls, name: this.text(name) };
  }

  /** Los nombres que captura un `case`. */
  private pattern(clause: SyntaxNode, scope: Scope, isFallback: boolean): void {
    const pending = clause.namedChildren.filter((child) => child.type === "case_pattern");
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (node.type === "dotted_name") {
        const [only, other] = node.namedChildren;
        if (only && !other) this.unknown(scope, only, isFallback);
        continue;
      }
      if (node.type === "splat_pattern" || node.type === "as_pattern") {
        for (const child of node.namedChildren) {
          if (child.type === "identifier") this.unknown(scope, child, isFallback);
          else pending.push(child);
        }
        continue;
      }
      const children = node.namedChildren;
      // En `Foo(a=q)`, `Foo` y `a` no capturan nada.
      const skips = node.type === "class_pattern" || node.type === "keyword_pattern" ? 1 : 0;
      for (const child of children.slice(skips)) pending.push(child);
    }
  }

  private dotted(node: SyntaxNode): string {
    return namedChildren(node)
      .map((part) => this.text(part))
      .join(".");
  }

  private importStatement(frame: Frame): void {
    const { node, scope, typeOnly } = frame;
    if (node.hasError) return;
    const start = node.startIndex;
    const source = (specifier: string, imported: string, local: string): Source => ({
      specifier,
      imported,
      local,
      isHidden: false,
      start,
    });
    const add = (specifier: string, names: Source[]) => {
      this.imported += names.length;
      if (this.imported > MAX_IMPORTED) {
        this.usage.complete = false;
        return;
      }
      for (const name of names) {
        if (name.local === "*") continue;
        const target = targetOf(scope, name.local);
        boundIn(target.names, name.local).imports.push(name);
        if (target !== this.usage.module) this.usage.nested.push(name);
      }
      this.usage.imports.push({ specifier, typeOnly, names, node });
    };
    const written = node.childrenForFieldName("name").map((child) => {
      const alias = child.childForFieldName("alias");
      const named = child.childForFieldName("name") ?? child;
      const name = this.dotted(named);
      return { name, alias: alias ? this.text(alias) : null };
    });

    if (node.type === "import_statement") {
      for (const { name, alias } of written) add(name, [source(name, "*", alias ?? name)]);
      return;
    }
    const module = node.childForFieldName("module_name");
    let specifier = "__future__";
    if (module?.type === "relative_import") {
      const [prefix, rest] = module.namedChildren;
      const dots = prefix ? this.text(prefix).replace(/[^.]/g, "") : ".";
      specifier = dots + (rest ? this.dotted(rest) : "");
    } else if (module) specifier = this.dotted(module);
    const names = written.map(({ name, alias }) => {
      const found = source(specifier, name, alias ?? name);
      if (specifier.length + name.length <= MAX_NAME) {
        found.submodule = specifier.endsWith(".") ? specifier + name : `${specifier}.${name}`;
      }
      return found;
    });
    if (node.namedChildren.some((child) => child.type === "wildcard_import")) {
      names.push(source(specifier, "*", "*"));
    }
    add(specifier, names);
  }

  private draftOf(scope: Scope, name: SyntaxNode): Draft | null {
    const found = this.drafts.get(name.startIndex);
    if (found) return found;
    // El `setter` de una propiedad es del mismo símbolo.
    const owner = scope.kind === "class" ? scope.cls?.draft : undefined;
    return (owner && this.context.member(owner, this.text(name))) ?? null;
  }

  private markDefined(frame: Frame, name: string, outer: SyntaxNode): void {
    const bound = boundIn(frame.scope.names, name);
    bound.isDefinition = true;
    // Una definición según una condición no quita lo que había: puede que no corra.
    if (!frame.conditional) bound.changedAt = Math.max(bound.changedAt, outer.startIndex);
  }

  private function(frame: Frame, node: SyntaxNode, decorators: readonly string[]): void {
    const { scope } = frame;
    const nameNode = node.childForFieldName("name");
    if (!nameNode) return;
    const name = this.text(nameNode);
    const draft = this.draftOf(scope, nameNode);
    this.markDefined(frame, name, node);
    const owner = draft ?? frame.owner;
    const cls = scope.kind === "class" ? scope.cls : null;
    // A un método de una clase del módulo se le llama por `C.crear`.
    const isOwn = scope.parent?.kind === "module" && cls !== null;
    const fn = scope.kind === "module" ? name : isOwn ? `${cls.draft.name}.${name}` : scope.fn;
    const inner = this.enter("function", scope, cls, fn);
    if (!inner) return;
    this.usage.functions.push(inner);

    const parameters = node.childForFieldName("parameters");
    const outside: (SyntaxNode | null)[] = [];
    const list = parameters ? namedChildren(parameters) : [];
    for (const [at, parameter] of list.entries()) {
      let pattern: SyntaxNode | null = parameter;
      const annotation = parameter.childForFieldName("type");
      if (parameter.type === "typed_parameter") pattern = firstChildOf(parameter);
      else if (parameter.type.endsWith("default_parameter")) {
        pattern = parameter.childForFieldName("name");
      }
      const splat =
        pattern?.type === "list_splat_pattern"
          ? "tuple"
          : pattern?.type === "dictionary_splat_pattern"
            ? "dict"
            : null;
      if (splat && pattern) pattern = firstChildOf(pattern);
      outside.push(annotation, parameter.childForFieldName("value"));
      if (pattern?.type !== "identifier") continue;
      const own = this.text(pattern);
      if (own.length <= MAX_NAME && !splat) {
        const known = this.usage.params.get(inner);
        if (known) known.push(own);
        else this.usage.params.set(inner, [own]);
      }
      const bound = boundIn(inner.names, own);
      bound.isAssigned = true;
      // La anotación de un método se lee también en el cuerpo de su clase.
      bound.annotatedIn = scope.kind === "class" ? [inner, scope] : [inner];
      if (splat) bound.annotation = splat;
      else if (annotation) {
        bound.annotation = typeOfAnnotation(this.context.source, annotation);
      } else bound.unknown = true;
      if (at === 0 && !splat && !decorators.includes("staticmethod")) {
        if (cls) inner.self = own;
        else if (scope.kind === "class" && scope.local) inner.local = { ...scope.local, self: own };
      }
    }
    outside.push(node.childForFieldName("return_type"));
    this.push(outside, { ...frame, owner });
    this.push([node.childForFieldName("body")], {
      ...frame,
      scope: inner,
      owner,
      conditional: false,
      skippable: false,
    });
  }

  private class(frame: Frame, node: SyntaxNode): void {
    const { scope } = frame;
    const nameNode = node.childForFieldName("name");
    if (!nameNode) return;
    const draft = this.draftOf(scope, nameNode);
    this.markDefined(frame, this.text(nameNode), node);
    const owner = draft ?? frame.owner;
    const cls: ClassInfo | null = draft
      ? { draft, body: null, attributes: new Map(), types: new Map() }
      : null;
    const inner = this.enter("class", scope, cls);
    if (!inner) return;
    if (cls) cls.body = inner;

    const bases = node.childForFieldName("superclasses");
    const written = bases ? namedChildren(bases) : [];
    if (!cls) {
      const local = this.localClass(this.text(nameNode), written, scope, inner);
      inner.local = { cls: local, self: null };
    }
    for (const base of written) {
      if (!draft || base.type === "keyword_argument" || base.type === "comment") continue;
      const named = base.type === "subscript" ? base.childForFieldName("value") : base;
      const chain = named && chainOf(this.context.source, named);
      // `make_base()` o `*BASES`: hay una base, y no se sabe cuál es.
      const name = chain?.pop() ?? "?";
      this.use({
        kind: "extends",
        base: !chain
          ? { kind: "other" }
          : chain.length > 0
            ? { kind: "chain", parts: chain }
            : { kind: "none" },
        name,
        scope,
        owner: draft,
        start: base.startIndex,
        end: base.endIndex,
      });
    }
    this.push(written, { ...frame, owner });
    this.push([node.childForFieldName("body")], {
      ...frame,
      scope: inner,
      owner,
      conditional: false,
      skippable: false,
    });
  }

  private localClass(
    name: string,
    bases: readonly SyntaxNode[],
    outer: Scope,
    body: Scope,
  ): LocalClass {
    const first = bases.find((base) => base.type !== "keyword_argument" && base.type !== "comment");
    const named = first?.type === "subscript" ? first.childForFieldName("value") : first;
    const chain = named ? chainOf(this.context.source, named) : null;
    const base = chain?.join(".") === "object" ? null : chain;
    return { name, base, outer, body, assigned: new Set() };
  }

  private decorated(frame: Frame): void {
    const { node, scope } = frame;
    const definition = node.childForFieldName("definition");
    const nameNode = definition?.childForFieldName("name");
    if (!definition || !nameNode) {
      this.push(node.namedChildren, frame);
      return;
    }
    const draft = this.draftOf(scope, nameNode);
    const owner = draft ?? frame.owner;
    const decorates = { draft, name: this.text(nameNode) };
    const names: string[] = [];
    const calls: SyntaxNode[] = [];
    const others: SyntaxNode[] = [];
    for (const decorator of node.namedChildren) {
      if (decorator.type !== "decorator") continue;
      const expression = firstChildOf(decorator);
      if (!expression) continue;
      const chain = chainOf(this.context.source, expression);
      if (expression.type === "call") calls.push(expression);
      else if (chain) {
        if (draft) this.usage.decorators.push({ draft, scope, chain: [...chain] });
        const name = chain.pop() as string;
        names.push(name);
        this.use({
          kind: "calls",
          base: chain.length > 0 ? { kind: "chain", parts: chain } : { kind: "none" },
          name,
          scope,
          owner,
          start: expression.startIndex,
          end: expression.endIndex,
        });
      } else others.push(expression);
    }
    this.push(others, { ...frame, owner });
    this.push(calls, { ...frame, owner }, decorates);
    // La definición va debajo de sus decoradores en la pila, y se mira ya: el orden de los usos lo
    // pone su posición.
    if (definition.type === "function_definition") this.function(frame, definition, names);
    else if (definition.type === "class_definition") this.class(frame, definition);
  }

  private lambda(frame: Frame): void {
    const { node, scope } = frame;
    const inner = this.enter("function", scope);
    if (!inner) return;
    const parameters = node.childForFieldName("parameters");
    const defaults: (SyntaxNode | null)[] = [];
    for (const parameter of parameters ? namedChildren(parameters) : []) {
      const value = parameter.childForFieldName("value");
      defaults.push(value);
      this.unknown(inner, parameter.childForFieldName("name") ?? parameter, false);
    }
    this.push(defaults, frame);
    this.push([node.childForFieldName("body")], { ...frame, scope: inner });
  }

  private call(frame: Frame): void {
    const { node, scope, owner, decorates } = frame;
    let callee = node.childForFieldName("function");
    while (callee?.type === "parenthesized_expression") callee = firstChildOf(callee);
    const args = node.childForFieldName("arguments");
    const at = { scope, owner, start: node.startIndex, end: node.endIndex };
    let routes = decorates !== null;
    if (callee?.type === "identifier") {
      const name = this.text(callee);
      if (name !== "super") this.use({ kind: "calls", base: { kind: "none" }, name, ...at });
    } else if (callee?.type === "attribute") {
      const object = callee.childForFieldName("object");
      const attribute = callee.childForFieldName("attribute");
      const base = object && this.baseOf(object, scope);
      if (base && attribute) {
        const name = this.text(attribute);
        this.use({ kind: "calls", base, name, ...at, start: callee.startIndex });
        routes ||= ROUTE_CALLS.has(name);
        if (scope.kind === "module") this.listed(object, name, args);
      }
    } else if (callee?.type === "call") this.applied(callee, args, scope);
    routes ||= this.mayDispatch(callee, args);
    if (routes) this.usage.calls.push({ node, scope, decorates });
    if (args?.type === "argument_list" && this.usage.handed.length < MAX_HANDED) {
      const type = args.namedChild(0)?.type;
      if (type === "identifier") this.usage.handed.push({ node, scope });
    }
    this.push([callee, args], frame);
  }

  /** `f(app, {"/x": otra})`, como el `DispatcherMiddleware` de Werkzeug. */
  private mayDispatch(callee: SyntaxNode | null, args: SyntaxNode | null): boolean {
    if (args?.type !== "argument_list") return false;
    const second = args.namedChild(1);
    if (second?.type === "dictionary") return true;
    // Con el diccionario guardado antes, solo por el nombre.
    if (second?.type === "identifier" && callee && this.text(callee).includes("Dispatcher")) {
      return true;
    }
    const name = second?.type === "keyword_argument" ? second.childForFieldName("name") : null;
    return name ? this.text(name) === "mounts" : false;
  }

  /** `urlpatterns.append(…)`. */
  private listed(object: SyntaxNode | null, method: string, args: SyntaxNode | null): void {
    const at = LIST_METHODS.get(method);
    if (at === undefined || !object || this.text(object) !== "urlpatterns" || !args) return;
    const value = namedChildren(args)[at];
    if (value) this.usage.urlpatterns.push(value);
  }

  /** `app.get("/x")(f)`: la llamada de dentro es la ruta, y lo que se le da, quien la atiende. */
  private applied(inner: SyntaxNode, args: SyntaxNode | null, scope: Scope): void {
    const callee = inner.childForFieldName("function");
    if (callee?.type !== "attribute" || !args) return;
    const attribute = callee.childForFieldName("attribute");
    if (!attribute || !ROUTE_DECORATORS.has(this.text(attribute))) return;
    const [applied] = namedChildren(args);
    if (applied && applied.type !== "keyword_argument") {
      this.usage.calls.push({ node: inner, scope, decorates: null, applied });
    }
  }

  /** `super(B, self)` en `C` busca por encima de `B`: solo se entiende el de la propia clase. */
  private isOwnSuper(call: SyntaxNode, scope: Scope): boolean {
    const args = call.childForFieldName("arguments");
    const [first] = args ? namedChildren(args) : [];
    const name = scope.cls?.draft.name ?? scope.local?.cls.name;
    return !first || name === undefined || this.text(first) === name;
  }

  /** `null`: es de un literal, y nada del proyecto es suyo. */
  private baseOf(written: SyntaxNode, scope: Scope): Base | null {
    let object: SyntaxNode | null = written;
    while (object?.type === "parenthesized_expression") object = firstChildOf(object);
    if (!object) return { kind: "other" };
    const chain = chainOf(this.context.source, object);
    if (chain) return { kind: "chain", parts: chain };
    if (object.type === "call") {
      const callee = object.childForFieldName("function");
      if (callee?.type === "identifier" && this.text(callee) === "super") {
        return this.isOwnSuper(object, scope) ? { kind: "super" } : null;
      }
      const type = typeOfCall(this.context.source, object);
      return type === null ? { kind: "other" } : { kind: "built", type };
    }
    return literalType(object) === null ? { kind: "other" } : null;
  }

  private assignment(frame: Frame): void {
    const { node, scope, conditional } = frame;
    const targets: { left: SyntaxNode; type: SyntaxNode | null }[] = [];
    let value: SyntaxNode | null = node;
    // En bucle: `a=a=a=…` se anida sin fin.
    while (value?.type === "assignment") {
      const left: SyntaxNode | null = value.childForFieldName("left");
      if (left) targets.push({ left, type: value.childForFieldName("type") });
      value = value.childForFieldName("right");
    }
    const { source } = this.context;
    let owner: Draft | null = null;
    // `app = (Flask(__name__))`.
    let bare = value;
    while (bare?.type === "parenthesized_expression") bare = firstChildOf(bare);
    /** El primer nombre de `a = b = algo(…)`: los demás son otros suyos. */
    let madeAs = bare?.type === "identifier" ? this.text(bare) : null;
    for (const { left, type } of targets) {
      const annotation = type ? typeOfAnnotation(source, type) : undefined;
      const assigned = value ? typeOfValue(source, value) : null;
      if (left.type === "identifier") {
        const name = this.text(left);
        const target = targetOf(scope, name);
        const bound = boundIn(target.names, name);
        if (annotation !== undefined && bound.annotation === undefined) {
          bound.annotation = annotation;
          bound.annotatedIn = [scope];
        }
        if (value) {
          this.write(bound, scope, assigned, node.startIndex, frame.fallback, target !== scope);
        } else bound.isAssigned = true;
        if (target.kind === "module" && name === "urlpatterns" && value) {
          this.usage.urlpatterns.push(value);
        }
        if (scope.kind === "module" || scope.kind === "class") {
          owner ??= this.drafts.get(left.startIndex) ?? null;
        }
        const at = node.startIndex;
        if (madeAs !== null) {
          if (this.usage.aliases.length < MAX_ALIASED) {
            // En `a = b = Flask(…)` los dos son lo mismo, se ejecute o no.
            const isConditional = conditional && bare?.type !== "call";
            const alias = { name, scope: target, of: madeAs, from: scope, at, isConditional };
            this.usage.aliases.push(alias);
          } else this.usage.aliasesCut = true;
        } else if (bare?.type === "call") {
          madeAs = name;
          this.usage.made.push({
            name,
            scope: target,
            call: bare,
            at,
            isConditional: conditional,
            isSkippable: frame.skippable === true,
          });
        }
        if (name === "methods" && value && scope.kind === "class" && scope.cls) {
          const { draft } = scope.cls;
          this.usage.viewMethods.push({ draft, value: bare, isDoubtful: conditional });
        }
      } else if (left.type === "attribute") {
        const found = this.attribute(scope, left);
        if (!found) continue;
        const bound = boundIn(found.cls.attributes, found.name);
        if (annotation !== undefined && bound.annotation === undefined) {
          bound.annotation = annotation;
          bound.annotatedIn = [scope];
        }
        if (value?.type === "identifier") {
          bound.aliases.push({ name: this.text(value), scope });
          bound.writes += 1;
        } else if (value) {
          this.write(bound, scope, assigned, node.startIndex, frame.fallback);
        }
        if (bare?.type === "call" && targets.length === 1) {
          const at = node.startIndex;
          this.usage.saved.push({ cls: found.cls, name: found.name, scope, call: bare, at });
        }
      } else this.unknown(scope, left, frame.fallback);
    }
    const inner = { ...frame, owner: owner ?? frame.owner };
    this.push(
      targets.flatMap(({ left, type }) => (left.type === "identifier" ? [type] : [left, type])),
      inner,
    );
    this.push([value], inner);
  }

  private augmented(frame: Frame): void {
    const { node, scope } = frame;
    const left = node.childForFieldName("left");
    const right = node.childForFieldName("right");
    if (left?.type === "identifier") {
      const name = this.text(left);
      const target = targetOf(scope, name);
      const bound = boundIn(target.names, name);
      this.write(bound, scope, null, node.startIndex, frame.fallback, target !== scope);
      if (name === "urlpatterns" && target === moduleOf(scope) && right) {
        this.usage.urlpatterns.push(right);
      }
      if (name === "methods" && scope.kind === "class" && scope.cls) {
        this.usage.viewMethods.push({ draft: scope.cls.draft, value: null, isDoubtful: true });
      }
    } else if (left?.type === "attribute") this.unknown(scope, left, frame.fallback);
    this.push([left, right], frame);
  }

  private if(frame: Frame): void {
    const { node } = frame;
    let condition = node.childForFieldName("condition");
    while (condition?.type === "parenthesized_expression") condition = firstChildOf(condition);
    const chain = condition && chainOf(this.context.source, condition);
    const isTyping = chain?.at(-1) === "TYPE_CHECKING";
    const inside = { ...frame, conditional: true, skippable: true };
    this.push(
      [condition, node.childForFieldName("consequence")],
      isTyping ? { ...inside, typeOnly: true } : inside,
    );
    this.push(
      node.childrenForFieldName("alternative"),
      isTyping ? { ...inside, fallback: true } : inside,
    );
  }
}

export function readUsage(context: Context, root: SyntaxNode, signal: CancelSignal): Usage {
  return new Walk(context).run(root, signal);
}
