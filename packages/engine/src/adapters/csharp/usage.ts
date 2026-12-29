// La segunda pasada por el árbol (3.4): `using`, herencia, llamadas, tipos que se nombran y lo que
// declara rutas. Desde una pila y en orden, sin recursión: un nombre se declara antes de usarse.
import type { ModuleId, Span, SymbolId } from "../../model/project";
import type { CancelSignal } from "../../parsing/code-parser";
import { CHECK_EVERY } from "../shared/names";
import { type SyntaxNode, spanOf } from "../shared/source";
import type {
  RawImport,
  RawReference,
  ScopedAction,
  ScopedController,
  ScopedModule,
  ScopedOpen,
  ScopedReturn,
  ScopedRoutes,
  TypeRef,
  TypeUse,
} from "../types";
import { actionOf, attributesOf, controllerOf, FRAMEWORK, MVC } from "./attributes";
import { isBuiltinMethod } from "./builtins";
import { childOf } from "./callable";
import type { Context, Draft } from "./context";
import type { Namespaces } from "./declarations";
import {
  createLocal,
  createScope,
  declareLocal,
  findLocal,
  isTypeParameter,
  type Local,
  type Scope,
} from "./locals";
import {
  APP_BUILDER,
  argumentNodes,
  BUILDER_TYPES,
  Minimal,
  type Router,
  typeName,
} from "./minimal";
import {
  argumentsOf,
  childrenOf,
  MAX_PARTS,
  nameOf,
  simpleName,
  textOf,
  typeRefOf,
  unwrap,
} from "./nodes";
import { templateOf } from "./strings";

/** Imports y referencias de un archivo, entre todos, y tipos nombrados (R28 de la 1.4). */
export const MAX_REFERENCES = 10_000;
/** Lo que mide como mucho una lambda que se lee buscando rutas. */
const MAX_BRANCH = 20_000;

export interface Usage {
  imports: RawImport[];
  references: RawReference[];
  scoped: ScopedModule;
  complete: boolean;
  routesComplete: boolean;
  /** Hay rutas escritas que no se han podido colocar. */
  unread?: boolean;
}

interface Frame {
  node: SyntaxNode;
  scope: Scope;
  /** El símbolo más interno. */
  owner: Draft | null;
  /** El tipo en el que se está. */
  type: Draft | null;
  space: string;
  /** El tipo escrito delante, para un `new()`. */
  expected: TypeRef | null;
  /** Lo que va delante del `?.` en el que se está. */
  condition: SyntaxNode | null;
  /** En las sentencias de primer nivel, fuera de toda función. */
  isTop: boolean;
  /** En un método que recibe un sitio de rutas o una tubería: cuál, para saber qué devuelve. */
  returning?: { symbol: SymbolId; received: string | null; isPipeline: boolean } | undefined;
}

interface Receiver {
  receiver: RawReference["receiver"];
  through: string[];
  /** De una variable `var`: si se le asigna otra cosa, no es seguro. */
  local?: Local;
  receiverArity?: number;
}

interface Found {
  reference: RawReference;
  local: Local | undefined;
}

const TYPE_DECLARATIONS: ReadonlySet<string> = new Set([
  "class_declaration",
  "interface_declaration",
  "struct_declaration",
  "record_declaration",
  "enum_declaration",
  "delegate_declaration",
]);
const FUNCTIONS: ReadonlySet<string> = new Set([
  "method_declaration",
  "constructor_declaration",
  "operator_declaration",
  "conversion_operator_declaration",
  "destructor_declaration",
  "local_function_statement",
]);
const BLOCKS: ReadonlySet<string> = new Set([
  "block",
  "for_statement",
  "using_statement",
  "catch_clause",
  "switch_section",
  "switch_expression_arm",
]);

/** Lo que puede haber dentro de un hueco de una cadena y decir algo. */
const IN_STRINGS = [
  "invocation_expression",
  "object_creation_expression",
  "member_access_expression",
  "cast_expression",
  "typeof_expression",
];

/** Lo que dice algo: en un trozo roto enorme sin nada de esto, no se entra. */
const RELEVANT = [
  ...IN_STRINGS,
  "using_directive",
  "base_list",
  "variable_declaration",
  "parameter",
  "attribute",
  "class_declaration",
  "method_declaration",
];
/** Hojas en las que no hay nada que mirar: puede haber cientos de miles. */
/** Lo que envuelve a un tipo sin cambiar cuál es. */
const WRAPPERS: ReadonlySet<string> = new Set([
  "nullable_type",
  "ref_type",
  "array_type",
  "pointer_type",
]);
const INERT: ReadonlySet<string> = new Set([
  "identifier",
  "predefined_type",
  "interpolation_start",
  "interpolation_brace",
  "string_content",
]);

const NONE: Receiver["receiver"] = { kind: "none" };
/** `string`, `int[]`…: un tipo que no es del proyecto, y no uno que no se sabe cuál es. */
const OUTSIDE: TypeRef = { name: "?", arity: 0 };
const EXPRESSION: Receiver = { receiver: { kind: "expression" }, through: [] };

class Walk {
  private readonly source: string;
  private readonly moduleId: ModuleId;
  private readonly ids: ReadonlyMap<Draft, SymbolId>;
  private readonly namespaces: Namespaces;
  private readonly minimal: Minimal;
  private readonly stack: Frame[] = [];
  /** Las de `UseEndpoints`, con el enrutador de su tubería, que es lo que reciben. */
  private readonly endpointLambdas = new Map<number, string | null>();
  /** Las de `Configure`: lo que reciben monta la tubería de la aplicación. */
  private readonly configureLambdas = new Set<number>();
  /** Sin ninguna declarada, no hay que buscar la de cada llamada. */
  private hasPipelines = false;
  /** Las que van a `Map` y `MapWhen`: lo suyo cuelga de una rama que no se entiende. */
  private readonly branchLambdas = new Set<number>();
  /** Las que van a `UseWhen` sobre una tubería. */
  private readonly conditionalLambdas = new Set<number>();
  private readonly returns = new Map<SymbolId, ScopedReturn>();
  private readonly startups: NonNullable<ScopedRoutes["startups"]> = [];
  private readonly started: NonNullable<ScopedRoutes["started"]> = [];
  private readonly bySpan = new Map<string, Draft>();
  private readonly byName = new Map<number, Draft>();
  private readonly imports: RawImport[] = [];
  private readonly found: Found[] = [];
  private readonly seen = new Set<string>();
  private readonly types: TypeUse[] = [];
  private readonly seenTypes = new Set<string>();
  /** Los nodos de tipo ya mirados. */
  private readonly seenNodes = new Set<number>();
  private readonly spaces: ScopedModule["spaces"] = [];
  private readonly opens: ScopedOpen[] = [];
  private readonly members: ScopedModule["members"] = [];
  private readonly captured: ScopedModule["captured"] = [];
  private readonly extensions: SymbolId[] = [];
  private readonly constants: ScopedModule["routes"]["constants"] = [];
  private readonly controllers: ScopedController[] = [];
  private readonly actions: ScopedAction[] = [];
  /** Los tipos que pueden atender rutas, o heredar de uno que las atienda. */
  private readonly routable = new Set<Draft>();
  private complete = true;
  /** Hay rutas escritas que no se han podido colocar. */
  private unread = false;

  constructor(
    context: Context,
    moduleId: ModuleId,
    ids: ReadonlyMap<Draft, SymbolId>,
    namespaces: Namespaces,
  ) {
    this.source = context.source;
    this.moduleId = moduleId;
    this.ids = ids;
    this.namespaces = namespaces;
    this.minimal = new Minimal(context.source);
    for (const draft of context.drafts) {
      const key = `${draft.span.startOffset}:${draft.span.endOffset}`;
      if (!this.bySpan.has(key)) this.bySpan.set(key, draft);
      const name = draft.nameSpan.startOffset;
      if (!this.byName.has(name)) this.byName.set(name, draft);
    }
  }

  run(root: SyntaxNode, signal: CancelSignal): Usage {
    const module: Frame = {
      node: root,
      scope: createScope(null),
      owner: null,
      type: null,
      space: "",
      expected: null,
      condition: null,
      isTop: true,
    };
    this.stack.push(module);
    let visited = 0;
    for (let frame = this.stack.pop(); frame; frame = this.stack.pop()) {
      visited += 1;
      if (visited % CHECK_EVERY === 0 && signal.aborted) break;
      this.visit(frame);
    }
    const references = this.found.map(({ reference, local }) =>
      local?.isInferred && local.isReassigned ? { ...reference, isDoubtful: true } : reference,
    );
    return {
      imports: this.imports,
      references,
      scoped: {
        root: "global::",
        declared: [...new Set(this.namespaces.names.values())],
        spaces: this.spaces,
        opens: this.opens,
        types: this.types,
        members: this.members,
        captured: this.captured,
        extensions: this.extensions,
        routes: {
          framework: FRAMEWORK,
          constants: this.constants,
          controllers: this.controllers,
          actions: this.actions,
          routes: this.minimal.routes,
          mounts: this.minimal.mounts,
          returns: [...this.returns.values()],
          ...(this.startups.length > 0 && { startups: this.startups }),
          ...(this.started.length > 0 && { started: this.started }),
        },
      },
      complete: this.complete,
      routesComplete: this.minimal.complete,
      ...(this.unread && { unread: true }),
    };
  }

  private idOf(draft: Draft | null): ModuleId | SymbolId {
    return (draft && this.ids.get(draft)) ?? this.moduleId;
  }

  private draftAt(node: SyntaxNode): Draft | null {
    return this.bySpan.get(`${node.startIndex}:${node.endIndex}`) ?? null;
  }

  /** Los hijos, en orden: la pila los saca del primero al último. */
  private push(frame: Frame, nodes: readonly SyntaxNode[], with_: Partial<Frame> = {}): void {
    for (let at = nodes.length - 1; at >= 0; at -= 1) {
      const node = nodes[at] as SyntaxNode;
      if (INERT.has(node.type)) continue;
      this.stack.push({ ...frame, expected: null, ...with_, node });
    }
  }

  private visit(frame: Frame): void {
    const { node } = frame;
    const { type } = node;
    this.minimal.from = this.idOf(frame.owner);
    if (type === "using_directive") {
      this.using(frame);
      return;
    }
    if (TYPE_DECLARATIONS.has(type)) {
      this.typeDeclaration(frame);
      return;
    }
    if (FUNCTIONS.has(type)) {
      this.function(frame);
      return;
    }
    switch (type) {
      // Una cadena sin llamadas ni miembros en sus huecos no tiene nada que mirar.
      case "interpolated_string_expression":
        if (node.descendantsOfType(IN_STRINGS).length === 0) return;
        break;
      case "ERROR":
        if (node.namedChildCount > 1000 && node.descendantsOfType(RELEVANT).length === 0) return;
        break;
      case "compilation_unit":
      case "declaration_list":
        this.declarations(frame);
        return;
      case "namespace_declaration":
      case "file_scoped_namespace_declaration": {
        const space = this.namespaces.names.get(node.id) ?? frame.space;
        const name = node.childForFieldName("name");
        const rest = childrenOf(node).filter((child) => child.id !== name?.id);
        this.push(frame, rest, { space, isTop: false });
        return;
      }
      case "attribute": {
        const ref = typeRefOf(this.source, node.childForFieldName("name"));
        if (ref) this.addType(frame, ref, { isAttribute: true });
        break;
      }
      case "property_declaration":
      case "indexer_declaration":
      case "event_declaration":
        this.property(frame);
        return;
      case "field_declaration":
      case "event_field_declaration":
        this.field(frame);
        return;
      case "variable_declaration":
        this.variables(frame);
        return;
      case "lambda_expression":
      case "anonymous_method_expression":
        this.lambda(frame);
        return;
      case "foreach_statement": {
        const scope = createScope(frame.scope);
        const declared = node.childForFieldName("type");
        const left = node.childForFieldName("left");
        const ref = this.useType(frame, declared);
        if (left?.type === "identifier") {
          declareLocal(scope, nameOf(this.source, left), createLocal(ref));
        }
        this.push(
          frame,
          childrenOf(node).filter((child) => child.id !== declared?.id),
          { scope },
        );
        return;
      }
      case "declaration_pattern":
      case "declaration_expression":
      case "recursive_pattern":
      case "catch_declaration": {
        const ref = this.useType(frame, node.childForFieldName("type"));
        const name = node.childForFieldName("name");
        if (name) {
          const local = createLocal(ref, ref === null);
          declareLocal(frame.scope, nameOf(this.source, name), local);
        }
        break;
      }
      case "parenthesized_variable_designation":
      case "var_pattern":
      case "from_clause":
      case "let_clause":
      case "join_clause":
      case "query_continuation":
        for (const child of childrenOf(node)) {
          const named = node.childForFieldName("name");
          const isName = type.endsWith("_clause") || type === "query_continuation";
          if (child.type !== "identifier" || (isName && named && named.id !== child.id)) continue;
          declareLocal(frame.scope, nameOf(this.source, child), createLocal(null));
          if (isName) break;
        }
        break;
      case "assignment_expression":
        this.assignment(frame);
        break;
      case "invocation_expression":
        this.invocation(frame);
        break;
      case "object_creation_expression": {
        const ref = this.useType(frame, node.childForFieldName("type"));
        if (ref) this.creation(frame, ref);
        break;
      }
      case "implicit_object_creation_expression":
        if (frame.expected) this.creation(frame, frame.expected);
        break;
      case "conditional_access_expression": {
        const condition = node.childForFieldName("condition");
        const [first, ...rest] = childrenOf(node);
        if (first) this.push(frame, rest, { condition });
        if (first) this.push(frame, [first]);
        return;
      }
      case "member_access_expression": {
        const target = node.childForFieldName("expression");
        if (target?.type === "identifier" || target?.type === "generic_name") {
          const simple = simpleName(this.source, target);
          if (simple && !findLocal(frame.scope, simple.name)) {
            this.addType(frame, simple, { isChain: true });
          }
        }
        break;
      }
      case "cast_expression":
      case "typeof_expression":
      case "default_expression":
      case "array_type":
      case "stack_alloc_array_creation_expression":
        this.useType(frame, node.childForFieldName("type"));
        break;
      case "as_expression":
      case "is_expression":
        this.useType(frame, node.childForFieldName("right"));
        break;
      case "type_argument_list":
        for (const child of childrenOf(node)) this.useType(frame, child);
        break;
      case "explicit_interface_specifier":
        this.useType(frame, childrenOf(node)[0] ?? null);
        break;
      // `case Repo:`, `is Repo or string`: la gramática no sabe si es un tipo o una constante.
      case "constant_pattern":
        this.mayBeType(frame, childrenOf(node)[0]);
        break;
      case "type_parameter_constraint":
        this.useType(frame, node.childForFieldName("type"));
        break;
      case "return_statement": {
        const [value] = childrenOf(node);
        if (value) this.returned(frame, value);
        break;
      }
      case "global_statement":
        this.push(frame, childrenOf(node));
        return;
      default:
    }
    const scope = BLOCKS.has(type) ? createScope(frame.scope) : frame.scope;
    const children = childrenOf(node);
    // Una función local tapa lo de fuera en todo su bloque, también antes de declararse.
    if (type === "block") {
      for (const child of children) {
        if (child.type !== "local_function_statement") continue;
        const name = child.childForFieldName("name");
        if (name) declareLocal(scope, nameOf(this.source, name), createLocal(null));
      }
    }
    this.push(frame, children, { scope, expected: frame.expected });
  }

  /** Los de un espacio de nombres de archivo valen para lo que le sigue. */
  private declarations(frame: Frame): void {
    let { space } = frame;
    const children = childrenOf(frame.node).map((node) => {
      if (node.type === "file_scoped_namespace_declaration") {
        space = this.namespaces.names.get(node.id) ?? space;
      }
      return { node, space };
    });
    for (let at = children.length - 1; at >= 0; at -= 1) {
      const child = children[at] as (typeof children)[number];
      this.stack.push({ ...frame, ...child, expected: null });
    }
  }

  private using(frame: Frame): void {
    const { node } = frame;
    const words = new Set(node.children.map((child) => child.type));
    const parts = childrenOf(node);
    const written = parts.at(-1);
    const alias = words.has("=") && parts.length > 1 ? parts[0] : undefined;
    const ref = written ? typeRefOf(this.source, written) : null;
    if (!ref) {
      // `using Id = int;`: el alias tapa a lo que se llame igual, aunque no sea de nadie.
      const other = alias && nameOf(this.source, alias);
      if (other) {
        const flags = { isGlobal: words.has("global"), within: frame.space };
        this.opens.push({ name: "?", alias: other, isStatic: false, ...flags });
      }
      return;
    }
    const name = ref.name.replace(/^global::/, "");
    const isStatic = words.has("static");
    const aliasName = alias ? nameOf(this.source, alias) : null;
    const open = { name, alias: aliasName, isStatic };
    this.opens.push({ ...open, isGlobal: words.has("global"), within: frame.space });
    if (this.imports.length >= MAX_REFERENCES) {
      this.complete = false;
      return;
    }
    const span = spanOf(node);
    this.imports.push({ specifier: name, kind: "static", typeOnly: false, names: [], span });
    // `using static` y un alias nombran un tipo.
    if (isStatic || aliasName !== null) this.addType(frame, ref, {});
  }

  private addType(frame: Frame, ref: TypeRef, flags: Partial<TypeUse>): void {
    const root = ref.name.split(".", 1)[0] as string;
    if (isTypeParameter(frame.scope, root)) return;
    const owner = frame.type ?? frame.owner;
    const key = [
      frame.space,
      owner ? this.ids.get(owner) : "",
      ref.name,
      ref.arity,
      flags.isChain === true,
      flags.isAttribute === true,
    ].join(" ");
    if (this.seenTypes.has(key)) return;
    if (this.types.length >= MAX_REFERENCES) {
      this.complete = false;
      return;
    }
    this.seenTypes.add(key);
    const { name, arity } = ref;
    const span = spanOf(frame.node);
    this.types.push({ name, arity, from: this.idOf(frame.owner), span, ...flags });
  }

  /** Apunta los tipos que se nombran en lo escrito y devuelve el de fuera, si es uno. */
  private useType(frame: Frame, written: SyntaxNode | null): TypeRef | null {
    let node = written;
    while (node?.type === "nullable_type" || node?.type === "ref_type") {
      node = node.childForFieldName("type");
    }
    if (!node) return null;
    if (node.type === "array_type" || node.type === "pointer_type") {
      this.useType({ ...frame, node }, node.childForFieldName("type"));
      return OUTSIDE;
    }
    if (node.type === "predefined_type") {
      return textOf(this.source, node) === "object" ? null : OUTSIDE;
    }
    this.typesIn(frame, node);
    const ref = typeRefOf(this.source, node);
    if (!ref) return null;
    const root = ref.name.split(".", 1)[0] as string;
    return isTypeParameter(frame.scope, root) ? null : ref;
  }

  /**
   * Los tipos que hay en lo escrito, también por dentro de genéricos, tuplas y arrays. A un nodo se
   * llega desde arriba y otra vez con el recorrido: se mira una sola vez en todo el archivo, o el
   * coste se dobla con cada nivel de anidación.
   */
  private typesIn(frame: Frame, written: SyntaxNode): void {
    const pending = [written];
    for (let next = 0; next < pending.length; next += 1) {
      const node = pending[next] as SyntaxNode;
      if (this.seenNodes.has(node.id)) continue;
      this.seenNodes.add(node.id);
      if (node.type === "tuple_type" || node.type === "function_pointer_type") {
        for (const child of childrenOf(node)) {
          const type = child.childForFieldName("type");
          if (type) pending.push(type);
        }
      } else if (WRAPPERS.has(node.type)) {
        const type = node.childForFieldName("type");
        if (type) pending.push(type);
      } else {
        const ref = typeRefOf(this.source, node);
        if (!ref) continue;
        this.addType({ ...frame, node }, ref, {});
        // Los argumentos genéricos, que pueden ir en cualquier tramo del nombre.
        for (let at: SyntaxNode | null = node; at; ) {
          const isQualified: boolean = at.type === "qualified_name";
          const part: SyntaxNode | null = isQualified ? at.childForFieldName("name") : at;
          const list = part?.type === "generic_name" ? childOf(part, "type_argument_list") : null;
          for (const child of list ? childrenOf(list) : []) pending.push(child);
          at = isQualified ? at.childForFieldName("qualifier") : null;
        }
      }
    }
  }

  private add(
    frame: Frame,
    reference: Omit<RawReference, "from" | "span" | "builtinName">,
    span: Span,
    local?: Local,
  ): void {
    const from = this.idOf(frame.owner);
    const { kind, name, receiver, args, arity, through } = reference;
    const owned = receiver.kind === "name" || receiver.kind === "type" ? receiver.name : "";
    const path = through?.join(".") ?? "";
    const { receiverArity } = reference;
    const key = [from, kind, receiver.kind, owned, path, name, args, arity, receiverArity].join(
      " ",
    );
    if (this.seen.has(key)) return;
    if (this.found.length + this.imports.length >= MAX_REFERENCES) {
      this.complete = false;
      return;
    }
    this.seen.add(key);
    const builtinName = isBuiltinMethod(name);
    this.found.push({ reference: { ...reference, from, span, builtinName }, local });
  }

  private creation(frame: Frame, ref: TypeRef): void {
    const root = ref.name.split(".", 1)[0] as string;
    if (isTypeParameter(frame.scope, root)) return;
    const args = argumentsOf(frame.node.childForFieldName("arguments")).length;
    const reference = { kind: "instantiates", name: ref.name, receiver: NONE } as const;
    this.add(frame, { ...reference, arity: ref.arity, args }, spanOf(frame.node));
  }

  /** De dónde sale lo que va delante de un método. `null`: de fuera, o no se busca. */
  private receiverOf(frame: Frame, expression: SyntaxNode): Receiver | null {
    const through: string[] = [];
    let node: SyntaxNode | null = unwrap(expression);
    let condition = frame.condition;
    while (node) {
      if (through.length >= MAX_PARTS) return null;
      if (node.type === "member_access_expression") {
        const name = node.childForFieldName("name");
        const simple = name ? simpleName(this.source, name) : null;
        if (!simple) return EXPRESSION;
        through.push(simple.name);
        node = unwrap(node.childForFieldName("expression"));
      } else if (node.type === "member_binding_expression" && condition) {
        const name = node.childForFieldName("name");
        const simple = name ? simpleName(this.source, name) : null;
        if (!simple) return EXPRESSION;
        through.push(simple.name);
        node = unwrap(condition);
        condition = null;
      } else break;
    }
    if (!node) return EXPRESSION;
    through.reverse();
    const typed = (ref: TypeRef | null, local?: Local): Receiver => {
      if (!ref) return EXPRESSION;
      const receiver = { kind: "type", name: ref.name } as const;
      const receiverArity = through.length === 0 && ref.arity > 0 ? ref.arity : undefined;
      return {
        receiver,
        through,
        ...(local && { local }),
        ...(receiverArity && { receiverArity }),
      };
    };
    switch (node.type) {
      case "identifier":
      case "generic_name": {
        const simple = simpleName(this.source, node);
        if (!simple) return null;
        const { name } = simple;
        if (isTypeParameter(frame.scope, name)) return null;
        const local = findLocal(frame.scope, name);
        if (local) return typed(local.type, local);
        if (frame.scope.isBlind) return null;
        const full = [name, ...through].join(".");
        const receiver = { kind: "name", name: full } as const;
        const receiverArity = through.length === 0 ? simple.arity : 0;
        return { receiver, through: [], ...(receiverArity > 0 && { receiverArity }) };
      }
      case "alias_qualified_name": {
        const ref = typeRefOf(this.source, node);
        if (!ref) return null;
        const full = [ref.name, ...through].join(".");
        return { receiver: { kind: "name", name: full }, through: [] };
      }
      case "this":
        return { receiver: { kind: "self" }, through };
      case "base":
        return { receiver: { kind: "super" }, through };
      case "predefined_type":
        return null;
      case "object_creation_expression":
        return typed(typeRefOf(this.source, node.childForFieldName("type")));
      case "cast_expression":
        return typed(typeRefOf(this.source, node.childForFieldName("type")));
      case "as_expression":
        return typed(typeRefOf(this.source, node.childForFieldName("right")));
      default:
        return EXPRESSION;
    }
  }

  /** Lo que se llama: su nombre y de quién es. `null`: no se busca. */
  private callee(frame: Frame, called: SyntaxNode): (Receiver & TypeRef) | null {
    if (called.type === "identifier" || called.type === "generic_name") {
      const simple = simpleName(this.source, called);
      if (!simple || frame.scope.isBlind) return null;
      // Una variable, un parámetro o una función local: no es un método de nadie.
      if (findLocal(frame.scope, simple.name) || simple.name === "nameof") return null;
      return { ...simple, receiver: NONE, through: [] };
    }
    const isMember = called.type === "member_access_expression";
    if (!isMember && called.type !== "member_binding_expression") return null;
    const name = called.childForFieldName("name");
    const simple = name ? simpleName(this.source, name) : null;
    const target = isMember ? called.childForFieldName("expression") : frame.condition;
    if (!simple || !target) return null;
    const inner = isMember ? frame : { ...frame, condition: null };
    const receiver = this.receiverOf(inner, target);
    return receiver && { ...simple, ...receiver };
  }

  /** La referencia a un método que se nombra o se llama. */
  private referenceTo(frame: Frame, called: SyntaxNode, node: SyntaxNode): RawReference | null {
    const callee = this.callee(frame, called);
    if (!callee) return null;
    const { name, receiver, through, receiverArity } = callee;
    return {
      ...(receiverArity && { receiverArity }),
      kind: "calls",
      from: this.idOf(frame.owner),
      name,
      receiver,
      span: spanOf(node),
      builtinName: isBuiltinMethod(name),
      ...(through.length > 0 && { through }),
    };
  }

  /**
   * Un nombre que puede ser el de un tipo o el de otra cosa: solo une archivos si es un tipo y nada lo
   * tapa. Las variables se miran aquí; los miembros, al enlazar.
   */
  private mayBeType(frame: Frame, node: SyntaxNode | undefined): void {
    if (!node || node.endIndex - node.startIndex > 500) return;
    let ref: TypeRef | null = null;
    if (node.type === "identifier" || node.type === "generic_name") {
      ref = typeRefOf(this.source, node);
    } else if (node.type === "member_access_expression" || node.type === "qualified_name") {
      ref = { name: textOf(this.source, node).replace(/\s+/g, ""), arity: 0 };
    }
    if (!ref || findLocal(frame.scope, ref.name.split(".", 1)[0] as string)) return;
    this.addType({ ...frame, node }, ref, { isChain: true });
  }

  /** Dónde se declara lo que se le pide a una expresión, visto desde aquí. */
  private routerOf(frame: Frame, expression: SyntaxNode | null): Router {
    return this.minimal.routerOf(expression, frame.scope, (node) => {
      const called = node.childForFieldName("function");
      const found = called && this.referenceTo(frame, called, node);
      return found && { ...found, args: argumentNodes(node).length };
    });
  }

  /** Lo que se llama sobre lo que recibe una rama, o con ello, no lo llama la aplicación. */
  private calledInBranch(frame: Frame, called: SyntaxNode, target: SyntaxNode | undefined): void {
    if (this.branchLambdas.size === 0) return;
    const isGiven = [target, ...argumentNodes(frame.node).slice(0, 16)].some(
      (value) => value !== undefined && this.isBranch(frame, value),
    );
    const reference = isGiven ? this.referenceTo(frame, called, frame.node) : null;
    if (reference) this.minimal.branch(reference);
  }

  /** ¿Es lo que recibe una rama? */
  private isBranch(frame: Frame, value: SyntaxNode): boolean {
    if (this.branchLambdas.size === 0) return false;
    return this.localOf(frame, value)?.isBranch === true;
  }

  private localOf(frame: Frame, value: SyntaxNode): Local | null {
    const node = this.minimal.pipelineOf(value);
    if (node?.type !== "identifier") return null;
    return findLocal(frame.scope, textOf(this.source, node));
  }

  /** ¿Se sabe que es una tubería, o un sitio de rutas? */
  private isPipeline(frame: Frame, value: SyntaxNode, router: Router): boolean {
    return (
      router !== undefined ||
      this.pipelineRouter(frame, value) !== undefined ||
      this.isBranch(frame, value) ||
      this.localOf(frame, value)?.isConditional === true
    );
  }

  /**
   * `x.Map("/a", …)` y `x.MapWhen(…, …)` abren una rama aunque no se sepa qué es `x`: un campo, lo
   * que da `Use` o `New`. El `Map` de un conversor no lleva una ruta delante.
   */
  private isBranching(name: string, args: readonly SyntaxNode[]): boolean {
    const [first] = args;
    if (!first || args.length < 2) return false;
    if (name === "MapWhen") return true;
    return /^@?"\//.test(this.source.slice(first.startIndex, first.startIndex + 3));
  }

  private isInBranch(frame: Frame, target: SyntaxNode): boolean {
    return this.isBranch(frame, target) || this.localOf(frame, target)?.isConditional === true;
  }

  /** ¿Lleva dentro rutas escritas, y no solo las de los controladores? */
  private declaresRoutes(value: SyntaxNode): boolean {
    if (value.endIndex - value.startIndex > MAX_BRANCH) return true;
    const written = this.source.slice(value.startIndex, value.endIndex);
    return /\.Map(?:Get|Post|Put|Delete|Patch|Methods|Group)\b/.test(written);
  }

  /** `UseStartup<T>()` y `UseStartup(typeof(T))`: esa clase arranca la aplicación. */
  private startupOf(frame: Frame, called: SyntaxNode, args: readonly SyntaxNode[]): void {
    const name = called.childForFieldName("name");
    const list = name?.type === "generic_name" ? childOf(name, "type_argument_list") : null;
    const [value] = args;
    const written = list
      ? childrenOf(list)[0]
      : value?.type === "typeof_expression"
        ? value.childForFieldName("type")
        : null;
    const type = written ? typeRefOf(this.source, written) : null;
    if (type && this.started.length < MAX_REFERENCES) {
      this.started.push({ type, from: this.idOf(frame.owner) });
    }
  }

  private setPipeline(local: Local, router: string | null): void {
    local.pipeline = router;
    this.hasPipelines = true;
  }

  /** De qué enrutador es la tubería que da una expresión; `undefined`: no se sabe que sea una. */
  private pipelineRouter(frame: Frame, expression: SyntaxNode | null): Router {
    const node = expression && this.minimal.pipelineOf(expression);
    if (node?.type === "identifier") {
      const local = findLocal(frame.scope, textOf(this.source, node));
      if (local?.pipeline !== undefined) return local.pipeline;
    }
    return this.routerOf(frame, node);
  }

  /** Lo que devuelve un método que recibe un sitio de rutas: quien lo encadena sigue ahí. */
  private returned(frame: Frame, value: SyntaxNode): void {
    const { returning } = frame;
    if (!returning) return;
    const router = returning.isPipeline
      ? this.pipelineRouter(frame, value)
      : this.routerOf(frame, value);
    const found = router === undefined ? null : this.minimal.returned(router, returning.received);
    const { symbol } = returning;
    const next = {
      symbol,
      steps: found?.steps ?? [],
      isDoubtful: found?.isDoubtful ?? true,
    };
    const known = this.returns.get(symbol);
    if (!known) this.returns.set(symbol, next);
    // Dos `return` distintos: no se sabe cuál.
    else if (stepsOf(known) !== stepsOf(next)) known.isDoubtful = true;
    else known.isDoubtful ||= next.isDoubtful;
  }

  private invocation(frame: Frame): void {
    const { node, scope } = frame;
    const called = node.childForFieldName("function");
    if (!called) return;
    const callee = this.callee(frame, called);
    const args = argumentNodes(node);
    if (called.type === "identifier" && textOf(this.source, called) === "nameof") {
      this.mayBeType(frame, args[0]);
    }
    const call = this.minimal.callOf(node);
    const router = call ? this.routerOf(frame, call.target) : undefined;
    if (call?.name === "UseStartup") this.startupOf(frame, called, args);
    if (call?.name === "UseWhen" && this.isPipeline(frame, call.target, router)) {
      for (const value of args.slice(0, 16)) this.conditionalLambdas.add(value.id);
    }
    // `Map` se llaman muchas cosas: solo abre una rama sobre una tubería o un sitio de rutas, o si
    // lo escrito es lo de una rama.
    const isMap = call && (call.name === "Map" || call.name === "MapWhen");
    if (
      isMap &&
      (this.isPipeline(frame, call.target, router) || this.isBranching(call.name, args))
    ) {
      for (const value of args.slice(0, 16)) {
        this.branchLambdas.add(value.id);
        // `app.Map("/x", other.Configure)`: a ese método no le llama la aplicación.
        const passed = this.referenceTo(frame, value, value);
        if (passed) this.minimal.branch(passed);
      }
    }
    this.calledInBranch(frame, called, call?.target);
    // `builder.WebHost.Configure(app => …)`: lo que recibe monta la tubería.
    const isGeneric = called.childForFieldName("name")?.type === "generic_name";
    if (call?.name === "Configure" && !isGeneric) {
      for (const value of args.slice(0, 16)) this.configureLambdas.add(value.id);
    }
    if (call && router !== undefined) {
      const handler = (value: SyntaxNode) => this.referenceTo(frame, value, value);
      if (this.minimal.route(call, router, scope, handler, spanOf(node))) return;
    }
    const isEndpoints = call?.name === "UseEndpoints";
    const isSought = isEndpoints || (router === undefined && this.hasPipelines);
    const pipeline = call && isSought ? this.pipelineRouter(frame, call.target) : undefined;
    // En una rama escrita como lambda no se sabe de qué tubería son sus rutas: se avisa.
    if (isEndpoints && pipeline === undefined && this.isInBranch(frame, call.target)) {
      this.unread ||= args.slice(0, 16).some((value) => this.declaresRoutes(value));
    }
    // Lo que recibe la lambda de `UseEndpoints` es el sitio de rutas de su tubería.
    if (isEndpoints && pipeline !== undefined) {
      for (const value of args.slice(0, 16)) this.endpointLambdas.set(value.id, pipeline);
    }
    if (!callee) return;
    const { name, arity, receiver, through, local, receiverArity } = callee;
    const reference = {
      kind: "calls",
      name,
      receiver,
      args: args.length,
      ...(arity > 0 && { arity }),
      ...(through.length > 0 && { through }),
      ...(receiverArity && { receiverArity }),
    } as const;
    this.add(frame, reference, spanOf(node), local);
    if (receiver.kind === "name") {
      const chain = { name: receiver.name, arity: 0 };
      if (chain.name.includes(".")) this.addType(frame, chain, { isChain: true });
    }
    // Los de ASP.NET sobre un sitio de rutas no entregan nada a nadie.
    if (router !== undefined && Minimal.isOwn(name)) return;
    // Quien recibe un sitio de rutas o una tubería puede declarar las suyas en él.
    let passed: Router = router === undefined ? pipeline : router;
    for (const value of args.slice(0, 16)) {
      if (passed !== undefined) break;
      passed = this.routerOf(frame, value);
      if (passed === undefined && this.hasPipelines) passed = this.pipelineRouter(frame, value);
    }
    const written = passed === undefined ? null : this.referenceTo(frame, called, node);
    if (written && passed !== undefined) {
      this.minimal.mount(passed, { ...written, args: args.length });
    }
  }

  private assignment(frame: Frame): void {
    const left = frame.node.childForFieldName("left");
    if (left?.type !== "identifier") return;
    const local = findLocal(frame.scope, textOf(this.source, left));
    if (!local) return;
    const right = unwrap(frame.node.childForFieldName("right"));
    const ref =
      right?.type === "object_creation_expression"
        ? typeRefOf(this.source, right.childForFieldName("type"))
        : null;
    if (!ref || ref.name !== local.type?.name) local.isReassigned = true;
    if (local.pipeline !== undefined || local.pending === APP_BUILDER) {
      const next = this.pipelineRouter(frame, right);
      // Con otra que no sea la que tenía, ya no se sabe cuál monta.
      const isSame = local.pipeline === undefined ? next !== undefined : next === local.pipeline;
      this.setPipeline(local, isSame ? (next as string | null) : unknownPipeline(frame.node));
      local.pending = undefined;
    } else if (local.router !== undefined) {
      const router = this.routerOf(frame, right);
      local.router = this.minimal.doubt(router === undefined ? local.router : router, frame.node);
    } else if (local.pending !== undefined) {
      // La primera vez que se le da un valor: `RouteGroupBuilder g; g = app.MapGroup("/g");`.
      const router = this.routerOf(frame, right);
      local.router = router === undefined && isApplication(local.pending) ? null : router;
      local.pending = undefined;
    }
  }

  /** El tipo que se ve en lo que se le da a un `var`. */
  private typeOfValue(value: SyntaxNode | null): TypeRef | null {
    const node = unwrap(value);
    if (node?.type === "object_creation_expression" || node?.type === "cast_expression") {
      return typeRefOf(this.source, node.childForFieldName("type"));
    }
    if (node?.type === "as_expression") {
      return typeRefOf(this.source, node.childForFieldName("right"));
    }
    return null;
  }

  private variables(frame: Frame, member?: Draft | null): void {
    const { node } = frame;
    const written = node.childForFieldName("type");
    const isInferred = written?.type === "implicit_type";
    const declared = isInferred ? null : this.useType(frame, written);
    const inner: Frame[] = [];
    for (const declarator of childrenOf(node)) {
      if (declarator.type !== "variable_declarator") continue;
      const name = declarator.childForFieldName("name");
      if (!name) continue;
      const rest = childrenOf(declarator).filter((child) => child.id !== name.id);
      const value = rest.at(-1) ?? null;
      if (member === undefined) {
        const type = isInferred ? this.typeOfValue(value) : declared;
        const root = type?.name.split(".", 1)[0] as string;
        const known = type && !isTypeParameter(frame.scope, root) ? type : null;
        const local = createLocal(known, isInferred);
        const written = declared ? typeName(declared.name) : "";
        if (written === APP_BUILDER) {
          if (isEmpty(unwrap(value))) local.pending = written;
          else {
            const pipeline = this.pipelineRouter(frame, value);
            this.setPipeline(
              local,
              pipeline === undefined ? unknownPipeline(declarator) : pipeline,
            );
          }
        } else {
          const router = this.routerOf(frame, value);
          if (router !== undefined) local.router = router;
          else if (BUILDER_TYPES.has(written)) {
            if (isEmpty(unwrap(value))) local.pending = written;
            // Sin saber de dónde sale, el tipo dice que es la aplicación.
            else if (isApplication(written)) local.router = null;
          } else if (this.hasPipelines) {
            // `var b = app.UseRouting();`.
            const pipeline = this.pipelineRouter(frame, value);
            if (pipeline !== undefined) this.setPipeline(local, pipeline);
          }
        }
        local.isHostBuilder =
          known?.name === "WebApplicationBuilder" || this.minimal.isHost(unwrap(value));
        declareLocal(frame.scope, nameOf(this.source, name), local);
      }
      const owner = member === undefined ? frame.owner : (this.byName.get(name.startIndex) ?? null);
      for (const child of rest) {
        inner.push({ ...frame, node: child, owner: owner ?? frame.owner, expected: declared });
      }
    }
    for (let at = inner.length - 1; at >= 0; at -= 1) this.stack.push(inner[at] as Frame);
  }

  private field(frame: Frame): void {
    const { node } = frame;
    const declaration = childOf(node, "variable_declaration");
    if (!declaration) return;
    const written = declaration.childForFieldName("type");
    const ref = this.typeRefIn(frame, written);
    const modifiers = node.children
      .filter((child) => child.type === "modifier")
      .map((child) => textOf(this.source, child));
    const isConstant =
      modifiers.includes("const") ||
      (modifiers.includes("static") && modifiers.includes("readonly"));
    const text = written ? textOf(this.source, written).replace(/\?$/, "") : "";
    for (const declarator of childrenOf(declaration)) {
      if (declarator.type !== "variable_declarator") continue;
      const name = declarator.childForFieldName("name");
      const draft = name && this.byName.get(name.startIndex);
      const symbol = draft && this.ids.get(draft);
      if (!name || !symbol) continue;
      if (ref) this.members.push({ symbol, type: ref });
      const value = childrenOf(declarator)
        .filter((child) => child.id !== name.id)
        .at(-1);
      if (value && isConstant && (text === "string" || text === "String")) {
        this.constants.push({ symbol, pieces: templateOf(this.source, value).pieces });
      }
    }
    const rest = childrenOf(node).filter((child) => child.id !== declaration.id);
    this.variables({ ...frame, node: declaration }, this.draftAt(node));
    this.push(frame, rest);
  }

  private typeRefIn(frame: Frame, written: SyntaxNode | null): TypeRef | null {
    const ref = typeRefOf(this.source, written);
    const root = ref?.name.split(".", 1)[0] as string;
    return ref && !isTypeParameter(frame.scope, root) ? ref : null;
  }

  private property(frame: Frame): void {
    const { node } = frame;
    const written = node.childForFieldName("type");
    const draft = this.draftAt(node);
    const owner = draft ?? frame.owner;
    const ref = this.useType({ ...frame, owner }, written);
    const symbol = draft && this.ids.get(draft);
    if (symbol && ref) this.members.push({ symbol, type: ref });
    const scope = createScope(frame.scope);
    declareLocal(scope, "value", createLocal(ref));
    // Los de un indexador.
    const index = childOf(node, "bracketed_parameter_list");
    for (const parameter of index ? childrenOf(index) : []) {
      const name = parameter.childForFieldName("name");
      if (!name) continue;
      const type = this.useType(frame, parameter.childForFieldName("type"));
      declareLocal(scope, nameOf(this.source, name), createLocal(type));
    }
    const value = node.childForFieldName("value");
    const rest = childrenOf(node).filter(
      (child) => child.id !== written?.id && child.type !== "identifier",
    );
    const inner: Frame = { ...frame, owner, scope, isTop: false };
    for (let at = rest.length - 1; at >= 0; at -= 1) {
      const child = rest[at] as SyntaxNode;
      // Un `=> new()` o un `= new()` dan lo que dice el tipo.
      const isValue = child.id === value?.id || child.type === "arrow_expression_clause";
      this.stack.push({ ...inner, node: child, expected: isValue ? ref : null });
    }
  }

  private lambda(frame: Frame): void {
    const { node } = frame;
    const scope = createScope(frame.scope);
    const parameters = node.childForFieldName("parameters");
    if (parameters?.type === "implicit_parameter") {
      declareLocal(scope, nameOf(this.source, parameters), createLocal(null));
    } else if (parameters) {
      for (const parameter of childrenOf(parameters)) {
        const name = parameter.childForFieldName("name");
        if (!name) continue;
        const ref = this.useType(frame, parameter.childForFieldName("type"));
        const local = createLocal(ref);
        const isBuilder = ref && typeName(ref.name) === APP_BUILDER;
        if (isBuilder && !this.branchLambdas.has(node.id)) {
          this.setPipeline(local, unknownPipeline(parameter));
        }
        declareLocal(scope, nameOf(this.source, name), local);
      }
    }
    if (this.branchLambdas.has(node.id)) {
      for (const local of scope.names.values()) local.isBranch = true;
    }
    if (this.conditionalLambdas.has(node.id)) {
      for (const local of scope.names.values()) local.isConditional = true;
    }
    if (this.configureLambdas.has(node.id)) {
      for (const local of scope.names.values()) this.setPipeline(local, null);
    }
    const router = this.endpointLambdas.get(node.id);
    if (router !== undefined) {
      for (const local of scope.names.values()) local.router = router;
    }
    const rest = childrenOf(node).filter((child) => child.id !== parameters?.id);
    this.push(frame, rest, { scope, returning: undefined });
  }

  private typeParametersInto(scope: Scope, node: SyntaxNode): void {
    const list = childOf(node, "type_parameter_list");
    for (const parameter of list ? childrenOf(list) : []) {
      const name = parameter.childForFieldName("name");
      if (name) scope.typeParameters.add(textOf(this.source, name));
    }
  }

  private function(frame: Frame): void {
    const { node } = frame;
    const draft = this.draftAt(node);
    const owner = draft ?? frame.owner;
    const scope = createScope(frame.scope);
    this.typeParametersInto(scope, node);
    const inner: Frame = { ...frame, scope, owner, isTop: false, condition: null };
    const returns = node.childForFieldName("returns") ?? node.childForFieldName("type");
    const returned = this.useType(inner, returns);
    const list = node.childForFieldName("parameters") ?? childOf(node, "parameter_list");
    const parameters = list ? childrenOf(list).filter((one) => one.type === "parameter") : [];
    // El de la clase de arranque: lo llama el host, con la tubería de la aplicación.
    const isStartup =
      node.type === "method_declaration" &&
      draft?.name === "Configure" &&
      !draft.modifiers.includes("static");
    let builders = 0;
    let received: string | null | undefined;
    let isPipeline = false;
    let hosted: string | undefined;
    for (const [at, parameter] of parameters.entries()) {
      const name = parameter.childForFieldName("name");
      if (!name) continue;
      const ref = this.useType(inner, parameter.childForFieldName("type"));
      const local = createLocal(ref);
      local.isHostBuilder = ref?.name === "WebApplicationBuilder";
      const id = draft && this.ids.get(draft);
      const written = ref ? typeName(ref.name) : "";
      if (isApplication(written)) local.router = null;
      else if (written === APP_BUILDER) {
        // La de un método es la que le entreguen: cuelga de donde se le llame.
        const own = id ? `/f${id}` : unknownPipeline(parameter);
        this.setPipeline(local, own);
        if (isStartup && id) hosted = own;
      } else if (BUILDER_TYPES.has(written) && id) {
        // La `/` de delante: es de este archivo y no se busca por su nombre.
        local.router = builders === 0 ? `/f${id}` : `/f${id}/${builders}`;
        builders += 1;
      }
      if (at === 0) {
        isPipeline = local.pipeline !== undefined;
        received = isPipeline ? local.pipeline : local.router;
      }
      declareLocal(scope, nameOf(this.source, name), local);
    }
    const symbol = draft && this.ids.get(draft);
    // Con un sitio de rutas entre sus parámetros, no es el que llama el host.
    if (hosted && symbol && builders === 0) this.minimal.host(hosted, symbol);
    inner.returning =
      symbol && received !== undefined ? { symbol, received, isPipeline } : undefined;
    if (node.type === "method_declaration" && draft) this.method(inner, draft, parameters);
    const body = node.childForFieldName("body");
    if (body?.type === "arrow_expression_clause") {
      const [value] = childrenOf(body);
      this.minimal.from = this.idOf(owner);
      if (value) this.returned(inner, value);
    }
    const rest = childrenOf(node).filter((child) => child.id !== returns?.id);
    for (let at = rest.length - 1; at >= 0; at -= 1) {
      const child = rest[at] as SyntaxNode;
      if (child.type === "identifier" || child.type === "parameter_list") continue;
      const isValue = child.id === body?.id && child.type === "arrow_expression_clause";
      this.stack.push({ ...inner, node: child, expected: isValue ? returned : null });
    }
    // Los atributos de los parámetros y sus valores por defecto.
    for (const parameter of parameters) {
      const attributes = childrenOf(parameter).filter((one) => one.type === "attribute_list");
      this.push(inner, attributes);
    }
    if (node.type === "constructor_declaration") {
      const initializer = childOf(node, "constructor_initializer");
      if (initializer) this.initializer(inner, initializer);
    }
  }

  /** `: base(…)` y `: this(…)`. */
  private initializer(frame: Frame, node: SyntaxNode): void {
    const word = node.children.find((child) => child.type === "base" || child.type === "this");
    if (!word) return;
    const kind = word.type === "base" ? "super" : "self";
    const args = argumentsOf(childOf(node, "argument_list")).length;
    const reference = { kind: "calls", name: ".ctor", receiver: { kind }, args } as const;
    this.add(frame, reference, spanOf(node));
  }

  /** De un método de una clase: si es de extensión y lo que dice de sus rutas. */
  private method(frame: Frame, draft: Draft, parameters: readonly SyntaxNode[]): void {
    const symbol = this.ids.get(draft);
    const [first] = parameters;
    if (!symbol || !frame.type) return;
    const isExtension = first?.children.some(
      (child) => child.type === "modifier" && textOf(this.source, child) === "this",
    );
    if (isExtension) this.extensions.push(symbol);
    if (!this.routable.has(frame.type) || draft.visibility !== "public") return;
    if (draft.modifiers.includes("static") || draft.typeParameters.length > 0) return;
    if (draft.kind === "method") {
      const signature = parameters.map((parameter) => this.signatureOf(frame, parameter));
      const attributes = attributesOf(this.source, frame.node);
      const action = actionOf(this.source, draft.name, signature, attributes);
      this.actions.push({ symbol, span: draft.span, ...action });
    }
  }

  private signatureOf(frame: Frame, parameter: SyntaxNode): string | null {
    const written = parameter.childForFieldName("type");
    if (!written) return "";
    const names = written.descendantsOfType("identifier");
    if (names.some((name) => name && isTypeParameter(frame.scope, textOf(this.source, name)))) {
      return null;
    }
    // La `?` de una referencia no cambia la firma.
    return textOf(this.source, written).replace(/[\s?]|global::/g, "");
  }

  private typeDeclaration(frame: Frame): void {
    const { node } = frame;
    const draft = this.draftAt(node);
    const symbol = draft && this.ids.get(draft);
    const scope = createScope(frame.scope);
    this.typeParametersInto(scope, node);
    if (draft && symbol && !draft.parent) {
      const isLocal = this.hasModifier(node, "file");
      this.spaces.push({ symbol, space: frame.space, ...(isLocal && { isLocal }) });
    }
    if (symbol && draft.name === "Startup") this.startups.push({ symbol, base: null });
    const inner: Frame = {
      ...frame,
      scope,
      owner: draft ?? frame.owner,
      type: draft ?? frame.type,
      isTop: false,
    };
    const body = node.childForFieldName("body");
    const list = node.type === "delegate_declaration" ? null : childOf(node, "parameter_list");
    const primary = list && this.bySpan.get(this.primaryKey(node, list));
    if (list) this.primaryParameters(inner, list, body, primary ?? null);
    const bases = childOf(node, "base_list");
    if (bases && draft && node.type !== "enum_declaration") {
      this.heritage(inner, bases, primary ?? draft);
    }
    if (draft && symbol && (draft.kind === "class" || draft.kind === "record")) {
      this.controller(inner, draft, symbol, bases);
    }
    const name = node.childForFieldName("name");
    const rest = childrenOf(node).filter(
      (child) =>
        child.id !== name?.id &&
        child.type !== "base_list" &&
        child.type !== "parameter_list" &&
        child.type !== "type_parameter_list",
    );
    if (node.type === "delegate_declaration") {
      this.useType(inner, node.childForFieldName("type"));
    }
    this.push(inner, rest);
  }

  private primaryKey(node: SyntaxNode, list: SyntaxNode): string {
    return `${node.childForFieldName("name")?.startIndex}:${list.endIndex}`;
  }

  /**
   * Los de `class A(Repo repo)` se ven en toda la clase, salvo que un miembro se llame igual. Los de
   * un `record` son además sus propiedades.
   */
  private primaryParameters(
    frame: Frame,
    list: SyntaxNode,
    body: SyntaxNode | null,
    primary: Draft | null,
  ): void {
    const declared = new Set<string>();
    for (const member of body ? childrenOf(body) : []) {
      const isField = member.type === "field_declaration";
      const holder = isField ? childOf(member, "variable_declaration") : null;
      for (const one of holder ? childrenOf(holder) : [member]) {
        const name = one.childForFieldName("name");
        if (name) declared.add(textOf(this.source, name));
      }
    }
    const isRecord = frame.node.type === "record_declaration";
    // Una vez: con miles de parámetros y de modificadores, mirarlo en cada uno los multiplica.
    const isPartial = this.hasModifier(frame.node, "partial");
    for (const parameter of childrenOf(list)) {
      if (parameter.type !== "parameter") continue;
      const name = parameter.childForFieldName("name");
      if (!name) continue;
      const owner = primary ?? frame.owner;
      const ref = this.useType({ ...frame, owner }, parameter.childForFieldName("type"));
      if (isRecord) {
        const draft = this.draftAt(parameter);
        const symbol = draft && this.ids.get(draft);
        if (symbol && ref) this.members.push({ symbol, type: ref });
      } else if (!declared.has(textOf(this.source, name))) {
        declareLocal(frame.scope, nameOf(this.source, name), createLocal(ref));
        const written = nameOf(this.source, name);
        if (written !== null && isPartial) {
          this.captured.push({
            symbol: this.idOf(frame.type) as SymbolId,
            name: written,
            type: ref,
          });
        }
      }
    }
  }

  private hasModifier(node: SyntaxNode, word: string): boolean {
    return node.children.some((child) => child.type === "modifier" && child.text === word);
  }

  private heritage(frame: Frame, list: SyntaxNode, caller: Draft): void {
    const isInterface = frame.node.type === "interface_declaration";
    const isStruct = frame.node.type === "struct_declaration";
    for (const base of childrenOf(list)) {
      // En un `record`, los argumentos van junto al tipo, y no sueltos en la lista.
      const written =
        base.type === "primary_constructor_base_type" ? base.childForFieldName("type") : base;
      const list =
        base.type === "argument_list"
          ? base
          : base.type === "primary_constructor_base_type"
            ? childOf(base, "argument_list")
            : null;
      if (list) {
        const args = argumentsOf(list).length;
        const receiver = { kind: "super" } as const;
        const reference = { kind: "calls", name: ".ctor", receiver, args } as const;
        this.add({ ...frame, owner: caller }, reference, spanOf(list));
        this.push({ ...frame, owner: caller }, childrenOf(list));
      }
      if (base.type === "argument_list") continue;
      const ref = this.useType(frame, written);
      if (!ref) continue;
      const last = ref.name.slice(ref.name.lastIndexOf(".") + 1);
      const looksLikeInterface = /^I\p{Lu}/u.test(last);
      const kind = !isInterface && (looksLikeInterface || isStruct) ? "implements" : "extends";
      const reference = { kind, name: ref.name, receiver: NONE, arity: ref.arity } as const;
      this.add(frame, reference, spanOf(base));
      const symbol = frame.owner && this.ids.get(frame.owner);
      const startup = STARTUP_BASE.exec(ref.name);
      if (symbol && startup) {
        this.startups.push({ symbol, base: startup[1] ? null : (startup[2] as string) });
      }
    }
  }

  private controller(frame: Frame, draft: Draft, symbol: SymbolId, bases: SyntaxNode | null): void {
    const attributes = attributesOf(this.source, frame.node);
    const isPartial = draft.modifiers.includes("partial");
    if (!bases && attributes.length === 0 && !isPartial) return;
    this.routable.add(draft);
    const found = controllerOf(this.source, attributes);
    let hasFrameworkBase = false;
    for (const base of bases ? childrenOf(bases) : []) {
      const ref = typeRefOf(this.source, base);
      const match = ref && /^(?:(.*)\.)?(ControllerBase|Controller)$/.exec(ref.name);
      if (!match || ref.arity > 0) continue;
      const qualifier = match[1]?.replace(/^global::/, "");
      if (qualifier !== undefined && qualifier !== MVC) continue;
      hasFrameworkBase = true;
      found.guards.base.push(match[2] as string);
      found.isQualified ||= qualifier === MVC;
    }
    const name = draft.name.replace(/(?<=.)Controller$/, "");
    this.controllers.push({ symbol, name, hasFrameworkBase, ...found });
  }
}

/** De lo que hereda o lo que implementa una clase de arranque, con su espacio de nombres o sin él. */
const STARTUP_BASE = /^(?:global::)?(Microsoft\.AspNetCore\.Hosting\.)?(IStartup|StartupBase)$/;

/** Es la aplicación, sin prefijos. */
const isApplication = (type: string): boolean => type === "WebApplication";

/**
 * Una tubería de la que no se sabe cuál es: un enrutador que no se monta en ningún sitio, así que
 * sus rutas salen sin prefijo y como probables.
 */
const unknownPipeline = (at: SyntaxNode): string => `/p${at.startIndex}`;

/** Sin valor, o uno de relleno: el de verdad se le da después. */
const isEmpty = (value: SyntaxNode | null): boolean =>
  value === null || value.type === "null_literal" || value.type.startsWith("default");

/** Lo que distingue dos `return`: lo escrito en sus pasos, no dónde está. */
const stepsOf = ({ steps }: ScopedReturn): string =>
  JSON.stringify(
    steps.map((step) => {
      if ("template" in step) return step.template.raw;
      const { name, args, receiver, through } = step.call;
      return [name, args, receiver, through];
    }),
  );

export function readUsage(
  context: Context,
  root: SyntaxNode,
  moduleId: ModuleId,
  ids: ReadonlyMap<Draft, SymbolId>,
  namespaces: Namespaces,
  signal: CancelSignal,
): Usage {
  return new Walk(context, moduleId, ids, namespaces).run(root, signal);
}
