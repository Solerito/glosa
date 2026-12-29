// Lo que el recorrido de `usage.ts` apunta para los endpoints: qué es cada nombre, las llamadas que
// pueden declarar rutas y las clases decoradas. No decide nada: el ámbito de un nombre no se sabe
// hasta el final, y para entonces está `build.ts`. Todo en la misma pasada y sin recursión.
import type { RawReference } from "../../types";
import { calleeOf } from "../callee";
import type { Draft } from "../context";
import { callPath, requiredPath, requireNames } from "../imports";
import type { Question, Scope, ScopeLog } from "../scopes";
import {
  calledNode,
  FUNCTION_VALUES,
  literalText,
  namedChildren,
  type SyntaxNode,
  unwrap,
} from "../source";
import { codeOf, type Part, partsOf } from "./paths";

/** Llamadas que se guardan de un archivo, sean rutas o no. */
export const MAX_CALLS = 20_000;
/** Cuántos métodos decorados. */
const MAX_DECORATED = 2_000;
/** Elementos de una lista de rutas, de métodos o de hijos. */
const MAX_LIST = 1_000;
/** Tramos de `a.b.c`. */
const MAX_MEMBERS = 8;
/** Un texto más largo no es una ruta de archivo, y repetido en cada montaje llenaría la memoria. */
export const MAX_SPECIFIER = 1024;

export const VERBS = new Map([
  ["get", "GET"],
  ["post", "POST"],
  ["put", "PUT"],
  ["patch", "PATCH"],
  ["delete", "DELETE"],
  ["head", "HEAD"],
  ["options", "OPTIONS"],
  ["all", "ANY"],
] as const);

export const ROUTE_WORDS: ReadonlySet<string> = new Set([
  ...VERBS.keys(),
  "route",
  "use",
  "register",
  "setGlobalPrefix",
]);
/** Las de Express y Fastify que devuelven aquello sobre lo que se llaman y no declaran rutas. */
const SAME: ReadonlySet<string> = new Set([
  "use",
  "register",
  "after",
  "withTypeProvider",
  // Express.
  "set",
  "enable",
  "disable",
  "engine",
  "param",
  "on",
  // Fastify.
  "decorate",
  "decorateRequest",
  "decorateReply",
  "addHook",
  "addSchema",
  "addContentTypeParser",
  "removeContentTypeParser",
  "removeAllContentTypeParsers",
  "addConstraintStrategy",
  "setErrorHandler",
  "setNotFoundHandler",
  "setValidatorCompiler",
  "setSerializerCompiler",
  "setSchemaController",
  "setSchemaErrorFormatter",
  "setReplySerializer",
  "setGenReqId",
  "setChildLoggerFactory",
]);
/** Devuelven lo mismo sobre lo que se llaman, así que se pueden encadenar. */
const CHAINS: ReadonlySet<string> = new Set([...ROUTE_WORDS, ...SAME]);
/** Lo que no puede ser el texto de una ruta. */
const NOT_A_PATH: ReadonlySet<string> = new Set([
  "object",
  "arrow_function",
  "function_expression",
  "generator_function",
  "function",
  "class",
  "number",
  "true",
  "false",
  "null",
  "undefined",
  "new_expression",
  "this",
  "spread_element",
]);
/** `a`, o `{ a }`: un nombre que se lee. */
const NAMES: ReadonlySet<string> = new Set(["identifier", "shorthand_property_identifier"]);
/** `a = b = c = …` más largo no lo escribe nadie. */
const MAX_ASSIGNED = 8;
/** `fp(fp(x))`: más adentro no se mira. */
const MAX_WRAPPINGS = 3;

/** `a`, o `a.b.c`: el nombre por el que se pregunta y lo que se le pide. */
export interface Ref {
  key: number;
  root: string;
  rest: string[];
}

export type Call = (
  | { kind: "ref"; ref: Ref }
  | { kind: "required"; specifier: string; member: string | null }
) & { wrapped?: Wrapped };

/** `f(x, opciones)`: si `f` es la de `fastify-plugin`, lo que se registra es `x`. */
export interface Wrapped {
  inner: ChildSource;
  /** Lo que dicen las opciones de `encapsulate`: sin él, el `prefix` del `register` no vale. */
  encapsulate: "no" | "yes" | "unknown";
}

/** `f(app)` o `require("./x")(app)`: a una función se le da algo que puede ser un enrutador. */
export interface Handed {
  child: ChildSource;
  receiver: Receiver;
  start: number;
  end: number;
}

export type Binding = {
  name: string;
  /** La función en la que se declara; `""`, ninguna. */
  fn: string;
  offset: number;
  /** Su ámbito es el del módulo o el de un `namespace`. */
  module: boolean;
  /** Es un campo de una clase. */
  field: boolean;
} /** `synthetic`: no está escrito así, es un miembro sacado de lo importado. */ & (
  | { kind: "import"; specifier: string; imported: string; synthetic?: boolean }
  /** `alias`: es otro nombre de eso, como `const t = app` o `const { Router } = express`. */
  /** `noValue`: declarado sin darle nada. `several`: un campo al que se le da más de una cosa. */
  | {
      kind: "value";
      call: Call | null;
      type: Ref | null;
      text: Part[] | null;
      alias?: Ref;
      noValue?: true;
      several?: true;
    }
  /** `from`: lo recibe de un `.then()`. `written`: su tipo está en el JSDoc. */
  | {
      kind: "param";
      type: Ref | null;
      first: boolean;
      from?: Source;
      written?: WrittenType;
      /** `n: number`: con ese tipo no puede ser un enrutador. */
      isPrimitive?: true;
    }
  | { kind: "function"; key: string }
);

/** Lo que entrega un `.then()`: lo que da una llamada, o una promesa guardada en un nombre. */
export type Source = Call | { kind: "held"; ref: Ref };

/** `p.then(f)`, sin la función escrita ahí. `handler: null`: no se sabe cuál es. */
export interface Delivery {
  from: Source;
  handler: Ref | null;
  start: number;
  end: number;
}

/** Un tipo de un paquete escrito en un comentario: `import("fastify").FastifyInstance`. */
export interface WrittenType {
  specifier: string;
  name: string;
}

/** Lo que hay dentro de un patrón y en qué campo está lo que recibe algo. */
const PATTERNS: ReadonlyMap<string, string | null> = new Map([
  ["array_pattern", null],
  ["object_pattern", null],
  ["rest_pattern", null],
  ["pair_pattern", "value"],
  ["assignment_pattern", "left"],
  ["object_assignment_pattern", "left"],
]);

/** `a = express()`: a un nombre ya declarado, o de fuera, se le da lo que crea una llamada. */
export interface Assigned {
  name: string;
  /** La pregunta que dice dónde se declara. */
  key: number;
  call: Call;
  fn: string;
  offset: number;
}

/** Lo que se le da a un nombre ya declarado, por cada sitio desde el que se escribe. */
export interface Written {
  /** La pregunta que dice dónde se declara. */
  key: number;
  /** Cuántos valores, sin contar el dejarlo vacío; con 2 basta. */
  values: number;
  /** Dónde se le da el primero. */
  first: number;
  /** Dónde se vacía la última vez, como `a = null`; -1, nunca. */
  emptied: number;
}

/** `null`, `undefined` y `void 0`: no es darle ni devolver nada. */
const isEmpty = (node: SyntaxNode) =>
  node.type === "null" ||
  node.type === "undefined" ||
  (node.type === "unary_expression" && node.childForFieldName("operator")?.type === "void");

export type Receiver =
  { kind: "ref"; ref: Ref } | { kind: "field"; key: string } | { kind: "call"; call: Call };

export type PathArg =
  | { kind: "regex"; text: string }
  | { kind: "parts"; parts: Part[]; ref: Ref | null; literal: boolean; isCall: boolean };

export interface HandlerSource {
  name: string;
  receiver: RawReference["receiver"];
  /** La clave de la pregunta por su primer nombre. */
  root: number | null;
}

export type ChildSource =
  | { kind: "ref"; ref: Ref }
  | { kind: "module"; specifier: string; member: string | null }
  | { kind: "call"; call: Call }
  | { kind: "inline"; key: string };

export type RouteCall = { start: number; end: number; receiver: Receiver } & (
  | {
      kind: "verb";
      methods: string[];
      paths: PathArg[];
      handler: HandlerSource | null;
      /** Los métodos escritos con un nombre, que puede ser una constante. */
      named?: Part[][];
      /** Algún método no se puede saber: puede ser cualquiera. */
      isOpen?: boolean;
    }
  /** `first` solo es el prefijo si resulta que no es un middleware. */
  | { kind: "use"; first: PathArg[] | null; rest: ChildSource[]; firstChildren: ChildSource[] }
  | { kind: "register"; child: ChildSource; prefix: PathArg | null; isExact: boolean }
  | { kind: "global"; prefix: PathArg; isExact: boolean }
);

export interface Decorator {
  ref: Ref;
  paths: PathArg[];
  /** El `method` de las opciones, como `RequestMethod.POST`; `null`: no se puede saber. */
  method?: string | null;
  start: number;
  end: number;
}

export interface Decorated {
  name: string;
  /** El símbolo, si lo es. */
  draft: Draft | null;
  /** Lleva `extends`: puede traer las rutas de otra clase. */
  isDerived: boolean;
  decorators: Decorator[];
  methods: { draft: Draft | null; decorators: Decorator[] }[];
}

/** Dónde está el recorrido. */
export interface Place {
  scope: Scope;
  fn: string;
  /** La clase de la que es `this`. */
  owner: Draft | null;
}

interface Chain {
  base: SyntaxNode;
  /** La de `.route("/x")`, si la cadena pasa por una. */
  route: SyntaxNode | null;
}

const NO_CLASS_WORDS = { this: false, super: false };

export class Collector {
  readonly bindings = new Map<Scope, Map<string, Binding>>();
  /** Los campos, por `Clase.campo`. */
  readonly fields = new Map<string, Binding>();
  readonly calls: RouteCall[] = [];
  /**
   * Cada `return` con valor. `ref: null`: no da un nombre que se conozca; si es lo que da una
   * llamada, va en `call`.
   */
  readonly returns: { fn: string; ref: Ref | null; call?: Call; isBare?: boolean }[] = [];
  readonly handed: Handed[] = [];
  /**
   * Lo que sale por cada nombre de CommonJS y por `export default`: la última llamada que se le da
   * y cuántos valores.
   */
  readonly exported = new Map<string, { call: Call | null; values: number }>();
  readonly classes: Decorated[] = [];
  readonly assigned: Assigned[] = [];
  readonly questions: Question[] = [];
  /** El primer parámetro de cada `.then()`, por su posición: recibe lo que da la llamada. */
  private readonly thens = new Map<number, Source>();
  readonly deliveries: Delivery[] = [];
  private readonly mayBeNest: boolean;
  /** ¿Se nombra algún marco, algún controlador o `fastify-plugin`? */
  readonly mayRoute: boolean;
  private readonly mayBeController: boolean;
  private readonly mayWrap: boolean;
  /** Los `a = …` de la rama `else` que crean lo mismo que el de la rama `if`. */
  private readonly twins = new Set<number>();
  private wrapping = 0;
  /** A quién se le vuelve a dar algo. */
  readonly reassigned: Written[] = [];
  private readonly written = new Map<Scope, Map<string, Written>>();
  /**
   * Una lista interna se ha llenado: lo que dependa de ella es dudoso. Solo es un aviso si el
   * archivo tiene rutas.
   */
  overflow = false;
  /** Las funciones del módulo: en `use`, son un middleware y no un prefijo. */
  readonly functions = new Set<string>();
  /** Los decoradores que cuelgan del `export`, por el nodo de la declaración. */
  readonly outer = new Map<number, SyntaxNode[]>();
  /** Se ha dejado algo sin mirar. */
  cut = false;
  private readonly chains = new Map<number, Chain>();
  private decorated = 0;
  private readonly source: string;
  private readonly scopes: ScopeLog;
  private readonly owners: ReadonlyMap<number, Draft>;

  constructor(source: string, scopes: ScopeLog, owners: ReadonlyMap<number, Draft>) {
    this.source = source;
    this.mayBeNest = source.includes("NestFactory");
    this.mayRoute = /express|fastify|@nestjs/.test(source);
    this.mayBeController = source.includes("@nestjs/common");
    this.mayWrap = source.includes("fastify-plugin");
    this.scopes = scopes;
    this.owners = owners;
  }

  private text(node: SyntaxNode): string {
    return this.source.slice(node.startIndex, node.endIndex);
  }

  private ask(name: string, type = false): number {
    this.questions.push(this.scopes.ask(name, type));
    return this.questions.length - 1;
  }

  private ref(written: SyntaxNode, type = false): Ref | null {
    let node = unwrap(written);
    const rest: string[] = [];
    while (node.type === "member_expression" || node.type === "nested_type_identifier") {
      const isType = node.type === "nested_type_identifier";
      const property = node.childForFieldName(isType ? "name" : "property");
      const object = node.childForFieldName(isType ? "module" : "object");
      if (!property || !object || rest.length >= MAX_MEMBERS) return null;
      rest.push(this.text(property));
      node = unwrap(object);
    }
    if (!NAMES.has(node.type) && node.type !== "type_identifier") return null;
    const root = this.text(node);
    return { key: this.ask(root, type), root, rest: rest.reverse() };
  }

  /** `require("x")` y `await import("x")`. */
  private moduleOf(node: SyntaxNode): string | null {
    let found = requiredPath(this.source, node);
    if (found === null && node.type === "call_expression") {
      const imports = node.childForFieldName("function")?.type === "import";
      found = imports ? callPath(this.source, node, false) : null;
    }
    return found !== null && found.length > MAX_SPECIFIER ? null : found;
  }

  private value(written: SyntaxNode): SyntaxNode {
    let node = unwrap(written);
    for (let level = 0; level < MAX_ASSIGNED; level += 1) {
      let inner: SyntaxNode | null | undefined = null;
      if (node.type === "await_expression") [inner] = namedChildren(node);
      // `const app = module.exports = express()`.
      else if (node.type === "assignment_expression") inner = node.childForFieldName("right");
      if (!inner) break;
      node = unwrap(inner);
    }
    return node;
  }

  /** A qué se llama en `f()`, `a.b()` o `require("x").b()`. */
  private callOf(node: SyntaxNode): Call | null {
    const call = this.calleeOfCall(node);
    // Envoltorios unos dentro de otros: solo los primeros.
    if (!call || !this.mayWrap || this.wrapping >= MAX_WRAPPINGS) return call;
    const callee = node.childForFieldName("function");
    if (callee?.type !== "identifier" && callee?.type !== "call_expression") return call;
    const [first, options] = this.argumentsOf(node);
    if (!first) return call;
    this.wrapping += 1;
    const inner = this.child(first);
    this.wrapping -= 1;
    return inner ? { ...call, wrapped: { inner, encapsulate: this.encapsulate(options) } } : call;
  }

  private encapsulate(options: SyntaxNode | undefined): Wrapped["encapsulate"] {
    if (!options) return "no";
    const object = unwrap(options);
    if (object.type !== "object") return object.type === "string" ? "no" : "unknown";
    const value = this.property(object, "encapsulate");
    if (value) return value.type === "true" ? "yes" : value.type === "false" ? "no" : "unknown";
    return namedChildren(object).some(({ type }) => type === "spread_element") ? "unknown" : "no";
  }

  private calleeOfCall(node: SyntaxNode): Call | null {
    if (node.type !== "call_expression") return null;
    const written = node.childForFieldName("function");
    if (!written) return null;
    const callee = calledNode(written);
    const direct = requiredPath(this.source, callee);
    if (direct !== null) return { kind: "required", specifier: direct, member: null };
    if (callee.type === "member_expression") {
      const object = callee.childForFieldName("object");
      const property = callee.childForFieldName("property");
      const specifier = object && requiredPath(this.source, unwrap(object));
      if (specifier != null && property) {
        return { kind: "required", specifier, member: this.text(property) };
      }
      // `fastify().withTypeProvider()` es el mismo que `fastify()`.
      if (object && property && CHAINS.has(this.text(property))) {
        const { base } = this.chainOf(node);
        // `app.set("env")` no es la aplicación: es una llamada como otra.
        if (base.id !== node.id) return this.callOf(base);
      }
    }
    const ref = this.ref(callee);
    return ref && { kind: "ref", ref };
  }

  private typeRef(annotation: SyntaxNode | null): Ref | null {
    let type = annotation && namedChildren(annotation)[0];
    if (type?.type === "generic_type") type = type.childForFieldName("name");
    return type ? this.ref(type, true) : null;
  }

  private bind(place: Place, binding: Binding): void {
    let names = this.bindings.get(place.scope);
    if (!names) {
      names = new Map();
      this.bindings.set(place.scope, names);
    }
    names.set(binding.name, binding);
  }

  private base(place: Place, name: string, offset: number) {
    const module = place.scope.container !== null;
    return { name, fn: place.fn, offset, module, field: false };
  }

  imported(place: Place, name: string, specifier: string, imported: string, offset: number): void {
    this.bind(place, { kind: "import", specifier, imported, ...this.base(place, name, offset) });
  }

  /** `const a = …`. */
  variable(declarator: SyntaxNode, place: Place, constant: boolean): void {
    const name = declarator.childForFieldName("name");
    if (!name) return;
    const written = declarator.childForFieldName("value");
    const value = written && this.value(written);
    const offset = declarator.startIndex;
    const required = value && this.moduleOf(value);
    if (required != null) {
      for (const { local, imported } of requireNames(this.source, name)) {
        this.imported(place, local, required, imported, offset);
      }
      return;
    }
    if (name.type === "object_pattern") this.unpacked(name, value, place, offset);
    if (name.type !== "identifier") return;
    const base = this.base(place, this.text(name), offset);
    if (value?.type === "member_expression") {
      const object = value.childForFieldName("object");
      const property = value.childForFieldName("property");
      const specifier = object && requiredPath(this.source, unwrap(object));
      if (specifier != null && property) {
        this.imported(place, base.name, specifier, this.text(property), offset);
        return;
      }
    }
    if (value && FUNCTION_VALUES.has(value.type)) {
      // Las del módulo se buscan por su nombre.
      if (base.module) this.functions.add(base.name);
      else this.bind(place, { kind: "function", key: `/${value.startIndex}`, ...base });
      return;
    }
    const call = value && this.callOf(value);
    const noValue = !value || isEmpty(value);
    const type = this.typeRef(declarator.childForFieldName("type"));
    const isText =
      constant && value && ["string", "template_string", "binary_expression"].includes(value.type);
    const text = isText ? partsOf(this.source, value, (found) => this.ask(found)) : null;
    const alias = value && !call && !type && !text ? this.aliasOf(value) : null;
    if (call || type || text || alias) {
      const found = { call, type, text, ...(alias && { alias }), ...(noValue && { noValue }) };
      this.bind(place, { kind: "value", ...found, ...base });
    }
  }

  /** `app`, `express.Router` y `app.withTypeProvider()`: otro nombre de lo que ya se tiene. */
  private aliasOf(value: SyntaxNode): Ref | null {
    let node = value;
    if (node.type === "call_expression") {
      const written = node.childForFieldName("function");
      const callee = written && calledNode(written);
      const method =
        callee?.type === "member_expression" ? callee.childForFieldName("property") : null;
      if (!method || !SAME.has(this.text(method))) return null;
      node = this.chainOf(node).base;
    }
    return node.type === "identifier" || node.type === "member_expression" ? this.ref(node) : null;
  }

  /** Lo que saca `{ a, b: c }`, con el nombre de la propiedad y el que se le da. */
  private *properties(pattern: SyntaxNode): Iterable<{ key: string; name: SyntaxNode }> {
    if (pattern.namedChildCount > MAX_LIST) return;
    for (const child of namedChildren(pattern)) {
      if (child.type === "shorthand_property_identifier_pattern") {
        yield { key: this.text(child), name: child };
      } else if (child.type === "pair_pattern") {
        const key = child.childForFieldName("key");
        const name = child.childForFieldName("value");
        if (key && name?.type === "identifier") yield { key: this.text(key), name };
      }
    }
  }

  /** `const { Router } = express` es como `const Router = express.Router`. */
  private unpacked(
    pattern: SyntaxNode,
    value: SyntaxNode | null,
    place: Place,
    offset: number,
  ): void {
    if (value?.type !== "identifier" && value?.type !== "member_expression") return;
    for (const { key, name } of this.properties(pattern)) {
      const from = this.ref(value);
      if (!from || from.rest.length >= MAX_MEMBERS) return;
      const alias = { ...from, rest: [...from.rest, key] };
      const base = this.base(place, this.text(name), offset);
      this.bind(place, { kind: "value", call: null, type: null, text: null, alias, ...base });
    }
  }

  /** `app = express()`, con `app` declarado antes (R1). */
  assignedTo(left: SyntaxNode, right: SyntaxNode | null, place: Place): void {
    const value = right && this.value(right);
    if (value?.type !== "call_expression") return;
    if (this.assigned.length >= MAX_CALLS) {
      // En un archivo que no nombra ningún marco no se pierde ningún enrutador.
      if (this.mayRoute) this.cut = true;
      return;
    }
    const call = this.callOf(value);
    if (!call) return;
    const name = this.text(left);
    const offset = left.startIndex;
    this.assigned.push({ name, key: this.ask(name), call, fn: place.fn, offset });
  }

  /**
   * `a = …`, `a ||= …`, `[a] = …` y `for (a of …)`: deja de ser solo otro nombre de lo que era, y
   * recibe otro valor, salvo que sea una cadena sobre sí mismo, como `app = app.use(x)`.
   */
  reassign(left: SyntaxNode, right: SyntaxNode | null, place: Place): void {
    const value = left.type === "identifier" && right ? this.value(right) : null;
    let given: "value" | "empty" | "itself" = "value";
    // La otra rama de un `if`: según cuál corra es una u otra, pero es un solo valor.
    if (value && this.twins.has(left.startIndex)) given = "itself";
    else if (value && isEmpty(value)) given = "empty";
    else if (value && this.isItself(value, this.text(left))) given = "itself";
    const pending = [left];
    for (let at = 0; at < pending.length; at += 1) {
      const node = pending[at] as SyntaxNode;
      const { type } = node;
      if (type === "identifier" || type === "shorthand_property_identifier_pattern") {
        this.writtenTo(this.text(node), place.scope, given, left.startIndex);
      } else if (PATTERNS.has(type) && node.namedChildCount <= MAX_LIST) {
        const field = PATTERNS.get(type);
        const inner = field ? node.childForFieldName(field) : null;
        if (inner) pending.push(inner);
        else if (!field) for (const child of namedChildren(node)) pending.push(child);
      }
    }
  }

  /**
   * `if (x) r = Router(); else r = Router()`: las dos ramas le dan lo que crea la misma llamada, así
   * que cuentan como un solo valor.
   */
  branches(node: SyntaxNode): void {
    const consequence = node.childForFieldName("consequence");
    const clause = node.childForFieldName("alternative");
    if (!consequence || !clause) return;
    const [other] = namedChildren(clause);
    if (!other) return;
    const first = this.assignments(consequence);
    if (first.size === 0) return;
    for (const [name, found] of this.assignments(other)) {
      const known = first.get(name);
      if (found && known && found.callee === known.callee) this.twins.add(found.offset);
    }
  }

  /**
   * Lo que se asigna con una llamada en una rama, sin entrar en lo que lleve dentro. `null`: a ese
   * nombre se le asigna más de una vez.
   */
  private assignments(branch: SyntaxNode) {
    const found = new Map<string, { callee: string; offset: number } | null>();
    let statements = [branch];
    if (branch.type === "statement_block") {
      statements = branch.namedChildCount > MAX_LIST ? [] : namedChildren(branch);
    }
    for (const statement of statements) {
      if (statement.type !== "expression_statement") continue;
      const [node] = namedChildren(statement);
      if (node?.type !== "assignment_expression") continue;
      const left = node.childForFieldName("left");
      const right = node.childForFieldName("right");
      const value = right && this.value(right);
      if (left?.type !== "identifier" || value?.type !== "call_expression") continue;
      const callee = value.childForFieldName("function");
      if (!callee || callee.endIndex - callee.startIndex > MAX_SPECIFIER) continue;
      const name = this.text(left);
      const written = { callee: this.text(callee), offset: left.startIndex };
      found.set(name, found.has(name) ? null : written);
    }
    return found;
  }

  /** ¿Es el mismo, encadenado? */
  private isItself(value: SyntaxNode, name: string): boolean {
    const base = value.type === "call_expression" ? this.chainOf(value).base : value;
    return base.type === "identifier" && this.text(base) === name;
  }

  /** Una vez por nombre y sitio: la pregunta daría siempre lo mismo. */
  private writtenTo(name: string, scope: Scope, given: string, at: number): void {
    let names = this.written.get(scope);
    if (!names) {
      names = new Map();
      this.written.set(scope, names);
    }
    let found = names.get(name);
    if (!found) {
      if (this.reassigned.length >= MAX_CALLS) {
        this.overflow = true;
        return;
      }
      found = { key: this.ask(name), values: 0, first: Number.MAX_SAFE_INTEGER, emptied: -1 };
      names.set(name, found);
      this.reassigned.push(found);
    }
    if (given === "empty") found.emptied = at;
    else if (given === "value") {
      found.values = Math.min(2, found.values + 1);
      found.first = Math.min(found.first, at);
    }
  }

  /** `x.then((a) => …)`: `a` recibe lo que da `x` (R9). Y `x.then(f)`, lo recibe `f`. */
  thenCall(node: SyntaxNode, callee: SyntaxNode): void {
    const object = callee.childForFieldName("object");
    const [first] = this.argumentsOf(node);
    if (!object || !first) return;
    const isInline = FUNCTION_VALUES.has(first.type);
    // Lo demás solo sirve para el prefijo de una aplicación de NestJS.
    if (!isInline && !this.mayBeNest) return;
    const source = this.mayBeNest ? this.promised(this.value(object)) : this.value(object);
    if (!source) return;
    const isHeld = this.mayBeNest && source.type === "identifier";
    if (source.type !== "call_expression" && !isHeld) return;
    let parameter = first.childForFieldName("parameter");
    const list = first.childForFieldName("parameters");
    if (!parameter && list) {
      const [written] = namedChildren(list);
      parameter = written?.childForFieldName("pattern") ?? written ?? null;
    }
    if (isInline && !parameter) return;
    const ref = isHeld ? this.ref(source) : null;
    const from: Source | null = ref ? { kind: "held", ref } : this.callOf(source);
    if (!from) return;
    if (parameter && isInline) this.thens.set(parameter.startIndex, from);
    else this.delivery(first, from, node);
  }

  /**
   * De `p.then(a).catch(b)`, la promesa `p`: lo que entregue el siguiente `then` puede ser lo mismo.
   * `null`: alguno de en medio no devuelve nada, así que ya no lo recibe.
   */
  private promised(written: SyntaxNode): SyntaxNode | null {
    let node = written;
    for (let step = 0; step < MAX_MEMBERS && node.type === "call_expression"; step += 1) {
      const callee = node.childForFieldName("function");
      if (callee?.type !== "member_expression") break;
      const property = callee.childForFieldName("property");
      const object = callee.childForFieldName("object");
      const method = property && this.text(property);
      if (!object || (method !== "then" && method !== "catch" && method !== "finally")) break;
      const [handler] = method === "then" ? this.argumentsOf(node) : [];
      if (handler && this.returnsNothing(unwrap(handler))) return null;
      node = this.value(object);
    }
    return node;
  }

  /** Una función escrita ahí, con llaves y sin ningún `return` con valor. */
  private returnsNothing(node: SyntaxNode): boolean {
    if (!FUNCTION_VALUES.has(node.type)) return false;
    const body = node.childForFieldName("body");
    if (body?.type !== "statement_block" || body.namedChildCount > MAX_LIST) return false;
    const statements = namedChildren(body);
    // Un `return` dentro de un `if` o de un `try` también cuenta, así que solo valen las sueltas.
    return statements.every(
      ({ type }) => type === "expression_statement" || type === "lexical_declaration",
    );
  }

  private delivery(written: SyntaxNode, from: Source, node: SyntaxNode): void {
    const handler = this.ref(written);
    // Ni un nombre ni lo que da una llamada: no es una función.
    if (!handler && written.type !== "call_expression" && written.type !== "member_expression") {
      return;
    }
    if (this.deliveries.length >= MAX_CALLS) {
      this.overflow = true;
      return;
    }
    this.deliveries.push({ from, handler, start: node.startIndex, end: node.endIndex });
  }

  /** Una función local, que se puede registrar como plugin en su mismo archivo. */
  localFunction(node: SyntaxNode, place: Place): void {
    const name = node.childForFieldName("name");
    if (!name) return;
    if (place.scope.container) {
      this.functions.add(this.text(name));
      return;
    }
    const base = this.base(place, this.text(name), node.startIndex);
    this.bind(place, { kind: "function", key: `/${node.startIndex}`, ...base });
  }

  parameter(
    pattern: SyntaxNode,
    annotation: SyntaxNode | null,
    place: Place,
    first: boolean,
    field: boolean,
    written?: WrittenType,
  ): void {
    if (pattern.type === "object_pattern") this.unpackedParameter(pattern, annotation, place);
    if (pattern.type !== "identifier") return;
    const base = this.base(place, this.text(pattern), pattern.startIndex);
    const type = this.typeRef(annotation);
    const from = this.thens.get(pattern.startIndex);
    const annotated = annotation && namedChildren(annotation)[0];
    const isPrimitive =
      annotated?.type === "predefined_type" &&
      !["any", "unknown", "object"].includes(this.text(annotated));
    const binding: Binding = {
      kind: "param",
      type,
      first,
      ...(from && { from }),
      ...(written && { written }),
      ...(isPrimitive && { isPrimitive }),
      ...base,
    };
    this.bind(place, binding);
    // `constructor(private app: Express)`.
    if (field && place.owner) {
      const name = `${place.owner.qualifiedName}.${base.name}`;
      this.fields.set(name, { ...binding, name, field: true });
    }
  }

  /** `({ app }: { app: Application })`: cada uno con el tipo de su propiedad. */
  private unpackedParameter(
    pattern: SyntaxNode,
    annotation: SyntaxNode | null,
    place: Place,
  ): void {
    const object = annotation && namedChildren(annotation)[0];
    if (object?.type !== "object_type") return;
    const types = new Map<string, SyntaxNode>();
    for (const member of this.upTo(namedChildren(object))) {
      const key = member.childForFieldName("name");
      const type = member.childForFieldName("type");
      if (member.type === "property_signature" && key && type) types.set(this.text(key), type);
    }
    for (const { key, name } of this.properties(pattern)) {
      const type = this.typeRef(types.get(key) ?? null);
      if (!type) continue;
      const base = this.base(place, this.text(name), name.startIndex);
      this.bind(place, { kind: "param", type, first: false, ...base });
    }
  }

  /** `router = Router()` en el cuerpo de una clase, o `this.router = Router()`. */
  field(
    place: Place,
    property: string,
    written: SyntaxNode | null,
    annotation: SyntaxNode | null,
    offset: number,
  ): void {
    if (!place.owner) return;
    const name = `${place.owner.qualifiedName}.${property}`;
    const call = written && this.callOf(this.value(written));
    const type = this.typeRef(annotation);
    const known = this.fields.get(name);
    const before = known?.kind === "value" ? known : null;
    // `this.api = make()` y luego otra cosa.
    const several = before?.several ?? (before?.call && written ? true : undefined);
    if (!call && !type) {
      if (before && several) before.several = several;
      return;
    }
    this.fields.set(name, {
      ...(several && { several }),
      kind: "value",
      call: call ?? before?.call ?? null,
      type: type ?? before?.type ?? null,
      text: null,
      name,
      fn: "",
      offset,
      module: true,
      field: true,
    });
  }

  returned(node: SyntaxNode, fn: string): void {
    const [written] = namedChildren(node);
    if (!written || fn === "") return;
    const value = this.value(written);
    if (isEmpty(value)) return;
    // `return r`, y `return r.use(x)`, que da el mismo.
    const ref = this.aliasOf(value);
    if (ref && ref.rest.length === 0) this.returns.push({ fn, ref });
    else {
      const call = !ref && value.type === "call_expression" ? this.callOf(value) : null;
      this.returns.push({ fn, ref: null, ...(call && { call, isBare: this.isBare(value) }) });
    }
  }

  /** ¿Se le llama sin darle nada? */
  private isBare(call: SyntaxNode): boolean {
    return this.argumentsOf(call).length === 0;
  }

  /** `() => crear()`: sin llaves no hay `return`, y da lo mismo. */
  returnedByArrow(body: SyntaxNode, fn: string): void {
    const value = this.value(body);
    // Una función sin nombre no se puede buscar.
    if (fn === "" || fn.startsWith("/") || value.type !== "call_expression") return;
    const call = this.callOf(value);
    if (call) this.returns.push({ fn, ref: null, call, isBare: this.isBare(value) });
  }

  exportedCall(name: string, written: SyntaxNode): void {
    const value = this.value(written);
    const known = this.exported.get(name);
    // El `exports.x = void 0` que se escribe antes no es un valor.
    if (!known && isEmpty(value)) return;
    if (!known && this.exported.size >= MAX_CALLS) {
      this.overflow = true;
      return;
    }
    const isCall = value.type === "call_expression" && requiredPath(this.source, value) === null;
    const call = (isCall ? this.callOf(value) : null) ?? known?.call ?? null;
    this.exported.set(name, { call, values: (known?.values ?? 0) + 1 });
  }

  /** Lo que hay debajo de una cadena de llamadas. Cada tramo se mira una sola vez. */
  private chainOf(object: SyntaxNode): Chain {
    const passed: { id: number; route: SyntaxNode | null }[] = [];
    let current = unwrap(object);
    let found = this.chains.get(current.id);
    while (!found && current.type === "call_expression") {
      const written = current.childForFieldName("function");
      const callee = written && calledNode(written);
      if (callee?.type !== "member_expression") break;
      const property = callee.childForFieldName("property");
      const next = callee.childForFieldName("object");
      const method = property && this.text(property);
      if (!next || !method || !CHAINS.has(method)) break;
      // `app.set("env")` es `app.get("env")`: da el valor, no la aplicación.
      if (method === "set" && this.argumentsOf(current).length < 2) break;
      let route: SyntaxNode | null = null;
      if (method === "route") {
        const [first] = this.argumentsOf(current);
        if (first && unwrap(first).type !== "object") route = first;
      }
      passed.push({ id: current.id, route });
      current = unwrap(next);
      found = this.chains.get(current.id);
    }
    let chain = found ?? { base: current, route: null };
    for (let at = passed.length - 1; at >= 0; at -= 1) {
      const { id, route } = passed[at] as (typeof passed)[number];
      chain = { base: chain.base, route: route ?? chain.route };
      this.chains.set(id, chain);
    }
    return chain;
  }

  private argumentsOf(call: SyntaxNode): SyntaxNode[] {
    const list = call.childForFieldName("arguments");
    return list?.type === "arguments" ? namedChildren(list) : [];
  }

  private receiver(node: SyntaxNode, place: Place): Receiver | null {
    if (node.type === "call_expression") {
      const call = this.callOf(node);
      return call && { kind: "call", call };
    }
    if (node.type === "member_expression") {
      const object = node.childForFieldName("object");
      const property = node.childForFieldName("property");
      if (object?.type === "this" && property) {
        if (!place.owner) return null;
        return { kind: "field", key: `${place.owner.qualifiedName}.${this.text(property)}` };
      }
    }
    const ref = this.ref(node);
    return ref && { kind: "ref", ref };
  }

  private pathArg(written: SyntaxNode): PathArg {
    const node = unwrap(written);
    if (node.type === "regex") {
      return { kind: "regex", text: codeOf(this.source, node) };
    }
    const parts = partsOf(this.source, node, (name) => this.ask(name));
    const literal = ["string", "template_string", "binary_expression"].includes(node.type);
    const ref = NAMES.has(node.type) || node.type === "member_expression";
    const isCall = this.value(written).type === "call_expression";
    return { kind: "parts", parts, ref: ref ? this.ref(node) : null, literal, isCall };
  }

  /** Una ruta o una lista de rutas. `null` si no puede serlo. */
  private paths(written: SyntaxNode): PathArg[] | null {
    const node = unwrap(written);
    if (node.type !== "array") return NOT_A_PATH.has(node.type) ? null : [this.pathArg(node)];
    const items = this.upTo(namedChildren(node)).map(unwrap);
    if (items.some((item) => NOT_A_PATH.has(item.type) || item.type === "array")) return null;
    return items.map((item) => this.pathArg(item));
  }

  /** Los primeros de una lista. Si sobran, el archivo lo avisa (R25). */
  private upTo(items: SyntaxNode[]): SyntaxNode[] {
    if (items.length <= MAX_LIST) return items;
    this.cut = true;
    return items.slice(0, MAX_LIST);
  }

  private handler(written: SyntaxNode, place: Place): HandlerSource | null {
    let node = unwrap(written);
    // `asyncHandler(list)` y `list.bind(x)`, también juntos.
    for (let level = 0; level < MAX_MEMBERS && node.type === "call_expression"; level += 1) {
      const callee = node.childForFieldName("function");
      const bound =
        callee?.type === "member_expression" &&
        callee.childForFieldName("property")?.text === "bind";
      const inner = bound ? callee.childForFieldName("object") : this.argumentsOf(node)[0];
      if (!inner || (!bound && this.argumentsOf(node).length !== 1)) return null;
      node = unwrap(inner);
    }
    if (!NAMES.has(node.type) && node.type !== "member_expression") return null;
    const words = place.owner ? { this: true, super: true } : NO_CLASS_WORDS;
    const callee = calleeOf(this.source, node, words);
    if (!callee) return null;
    const { name, receiver, root } = callee;
    return { name, receiver, root: root === null ? null : this.ask(root) };
  }

  /** El valor de una clave de `{ … }`; `undefined` si no está. */
  private property(object: SyntaxNode, name: string): SyntaxNode | undefined {
    for (const child of namedChildren(object)) {
      if (child.type === "shorthand_property_identifier" && this.text(child) === name) return child;
      if (child.type !== "pair") continue;
      const key = child.childForFieldName("key");
      if (!key) continue;
      const written = literalText(this.source, key) ?? this.text(key);
      if (written === name) return child.childForFieldName("value") ?? undefined;
    }
    return undefined;
  }

  private child(written: SyntaxNode): ChildSource | null {
    const node = this.value(written);
    if (FUNCTION_VALUES.has(node.type)) {
      const owner = this.owners.get(node.id)?.qualifiedName;
      return { kind: "inline", key: owner ?? `/${node.startIndex}` };
    }
    const specifier = this.moduleOf(node);
    if (specifier !== null) return { kind: "module", specifier, member: null };
    if (node.type === "member_expression") {
      const object = node.childForFieldName("object");
      const property = node.childForFieldName("property");
      const from = object && this.moduleOf(this.value(object));
      if (from != null && property) {
        return { kind: "module", specifier: from, member: this.text(property) };
      }
    }
    if (node.type === "call_expression") {
      const call = this.callOf(node);
      return call && { kind: "call", call };
    }
    const ref = this.ref(node);
    return ref && { kind: "ref", ref };
  }

  private children(written: readonly SyntaxNode[]): ChildSource[] {
    const found: ChildSource[] = [];
    for (const argument of this.upTo([...written])) {
      const node = unwrap(argument);
      const items = node.type === "array" ? this.upTo(namedChildren(node)) : [node];
      for (const item of items) {
        const child = this.child(item);
        // Una función suelta en `use` es un middleware.
        if (!child || child.kind === "inline") continue;
        if (found.length >= MAX_LIST) {
          this.cut = true;
          return found;
        }
        found.push(child);
      }
    }
    return found;
  }

  /**
   * `setup(app)` y `require("./routes")(app)`: si `app` es un enrutador, lo que la función declare en
   * lo que recibe puede quedar ahí.
   */
  given(node: SyntaxNode, callee: SyntaxNode, place: Place): void {
    if (!this.mayRoute || this.handed.length >= MAX_CALLS) return;
    const isLoaded =
      callee.type === "call_expression" && requiredPath(this.source, callee) !== null;
    if (callee.type !== "identifier" && !isLoaded) return;
    const [first] = this.argumentsOf(node);
    if (!first) return;
    const argument = unwrap(first);
    if (argument.type !== "identifier" && argument.type !== "member_expression") return;
    const receiver = this.receiver(argument, place);
    const child = receiver && this.child(callee);
    if (!receiver || !child) return;
    this.handed.push({ child, receiver, start: node.startIndex, end: node.endIndex });
  }

  /** `node` es una llamada a `x.método(…)` con uno de los métodos de `ROUTE_WORDS`. */
  call(node: SyntaxNode, callee: SyntaxNode, method: string, place: Place): void {
    const object = callee.childForFieldName("object");
    const property = callee.childForFieldName("property");
    if (!object || !property) return;
    const args = this.argumentsOf(node);
    const [first] = args;
    if (!first) return;
    const chain = this.chainOf(object);
    const isVerb = VERBS.has(method as "get");
    // `app.get("env")`, `map.get(key)` y `x.route("/a")` no son rutas por sí solos.
    if (isVerb && args.length < (chain.route ? 1 : 2)) return;
    if (method === "route" && unwrap(first).type !== "object") return;
    if (this.calls.length >= MAX_CALLS) {
      this.cut = true;
      return;
    }
    const receiver = this.receiver(chain.base, place);
    if (!receiver) return;
    const at = { start: property.startIndex, end: node.endIndex, receiver };
    if (isVerb) {
      const written = chain.route ?? first;
      const paths = this.paths(written);
      if (!paths) return;
      const verb = VERBS.get(method as "get") as string;
      const last = args[args.length - 1] as SyntaxNode;
      const handler = this.lastHandler(last, place);
      this.calls.push({ kind: "verb", methods: [verb], paths, handler, ...at });
    } else if (method === "route") this.routeObject(unwrap(first), at, place);
    else if (method === "use") {
      const paths = args.length > 1 ? this.paths(first) : null;
      const rest = this.children(args.slice(1));
      const firstChildren = this.children([first]);
      this.calls.push({ kind: "use", first: paths, rest, firstChildren, ...at });
    } else if (method === "register") this.register(args, at);
    else {
      const [, options] = args;
      const excludes =
        options !== undefined &&
        (options.type !== "object" || this.property(options, "exclude") !== undefined);
      this.calls.push({ kind: "global", prefix: this.pathArg(first), isExact: !excludes, ...at });
    }
  }

  /** El último argumento, o su `handler` si son opciones. */
  private lastHandler(last: SyntaxNode, place: Place): HandlerSource | null {
    if (unwrap(last).type !== "object") return this.handler(last, place);
    const written = this.property(unwrap(last), "handler");
    return written ? this.handler(written, place) : null;
  }

  /** `fastify.route({ method, url, handler })`. */
  private routeObject(
    object: SyntaxNode,
    at: { start: number; end: number; receiver: Receiver },
    place: Place,
  ): void {
    const method = this.property(object, "method");
    const url = this.property(object, "url");
    const paths = url && this.paths(url);
    if (!method || !paths) return;
    const written = unwrap(method);
    const items = written.type === "array" ? namedChildren(written) : [written];
    const known = new Set<string>(VERBS.values());
    const found: string[] = [];
    const named: Part[][] = [];
    let isOpen = false;
    for (const item of this.upTo(items).map(unwrap)) {
      const text = literalText(this.source, item);
      if (text !== null) found.push(text.toUpperCase());
      else if (NAMES.has(item.type))
        named.push(partsOf(this.source, item, (name) => this.ask(name)));
      else isOpen = true;
    }
    const methods = [...new Set(found)].filter((name) => known.has(name));
    if (methods.length === 0 && named.length === 0 && !isOpen) return;
    const value = this.property(object, "handler");
    const handler = value ? this.handler(value, place) : null;
    this.calls.push({ kind: "verb", methods, paths, handler, named, isOpen, ...at });
  }

  private register(
    args: readonly SyntaxNode[],
    at: { start: number; end: number; receiver: Receiver },
  ): void {
    const [plugin, options] = args;
    const child = plugin && this.child(plugin);
    if (!child) return;
    let prefix: PathArg | null = null;
    let isExact = true;
    if (options) {
      const object = unwrap(options);
      const value = object.type === "object" ? this.property(object, "prefix") : undefined;
      if (value) prefix = this.pathArg(value);
      // Unas opciones que no están escritas pueden llevarlo.
      else if (object.type !== "object") isExact = false;
      else isExact = !namedChildren(object).some(({ type }) => type === "spread_element");
    }
    this.calls.push({ kind: "register", child, prefix, isExact, ...at });
  }

  private decorator(node: SyntaxNode): Decorator | null {
    const [written] = namedChildren(node);
    if (!written) return null;
    const isCall = written.type === "call_expression";
    const callee = isCall ? written.childForFieldName("function") : written;
    const ref = callee && this.ref(callee);
    if (!ref) return null;
    const [argument, options] = isCall ? this.argumentsOf(written) : [];
    const method = options && this.optionMethod(unwrap(options));
    return {
      ref,
      ...(method !== undefined && { method }),
      paths: this.decoratorPaths(argument),
      start: node.startIndex,
      end: node.endIndex,
    };
  }

  /** `undefined`: las opciones están escritas y no dicen ninguno. */
  private optionMethod(options: SyntaxNode): string | null | undefined {
    if (options.type !== "object") return null;
    const value = this.property(options, "method");
    if (!value) {
      const isSpread = namedChildren(options).some(({ type }) => type === "spread_element");
      return isSpread ? null : undefined;
    }
    const property = value.type === "member_expression" && value.childForFieldName("property");
    const object = property && value.childForFieldName("object");
    return object && this.text(object) === "RequestMethod" ? this.text(property) : null;
  }

  /** `@Get()`, `@Get("a")`, `@Get(["a"])` y `@Controller({ path: "a" })`. */
  private decoratorPaths(argument: SyntaxNode | undefined): PathArg[] {
    const none: PathArg[] = [{ kind: "parts", parts: [], ref: null, literal: true, isCall: false }];
    if (!argument) return none;
    let node = unwrap(argument);
    if (node.type === "object") {
      const path = this.property(node, "path");
      if (!path) return none;
      node = unwrap(path);
    }
    return this.paths(node) ?? none;
  }

  /** Una clase con decoradores, con los de sus métodos. */
  decoratedClass(node: SyntaxNode): void {
    const own = node.children.filter((child) => child.type === "decorator");
    const written = [...(this.outer.get(node.id) ?? []), ...own];
    // Sin decorar la clase, sus métodos pueden ser las rutas de quien la herede.
    if (written.length === 0 && !this.mayBeController) return;
    const decorators = written.flatMap((child) => this.decorator(child) ?? []);
    const draft = this.owners.get(node.id) ?? null;
    const name = draft?.qualifiedName ?? `/${node.startIndex}`;
    const isDerived = node.namedChildren.some(
      (child) =>
        child.type === "class_heritage" &&
        child.namedChildren.some(({ type }) => type !== "implements_clause"),
    );
    const found: Decorated = { name, draft, isDerived, decorators, methods: [] };
    let pending: SyntaxNode[] = [];
    for (const member of node.childForFieldName("body")?.namedChildren ?? []) {
      if (member.type === "comment") continue;
      if (member.type === "decorator") {
        pending.push(member);
        continue;
      }
      // Nest no registra los métodos `static`: no atienden ninguna ruta, ni heredados.
      const isRoutable =
        member.type === "method_definition" &&
        !member.children.some((child) => child.type === "static");
      // En JavaScript los decoradores de un método van dentro de él.
      const written = isRoutable
        ? [...pending, ...member.children.filter((child) => child.type === "decorator")]
        : [];
      if (written.length > 0) {
        if (this.decorated >= MAX_DECORATED) {
          this.cut = true;
          break;
        }
        this.decorated += 1;
        const of = written.slice(0, MAX_MEMBERS).flatMap((child) => this.decorator(child) ?? []);
        found.methods.push({ draft: this.owners.get(member.id) ?? null, decorators: of });
      }
      pending = [];
    }
    const isController = decorators.length > 0 && (found.methods.length > 0 || isDerived);
    if (isController || (this.mayBeController && found.methods.length > 0))
      this.classes.push(found);
  }
}
