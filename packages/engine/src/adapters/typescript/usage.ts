// Una sola pasada por el árbol, para todo lo que no es una declaración: imports, llamadas, herencia,
// ámbitos, complejidad y errores (R1 a R11 de la 1.4). Con un cursor y sin recursión: hay archivos
// con miles de niveles, y pedir los nodos uno a uno costaría varias veces más.
import type { CancelSignal, SyntaxTree } from "../../parsing/code-parser";
import { CHECK_EVERY, MAX_THROWS } from "../shared/names";
import type { RawImport, RawReference } from "../types";
import { isBuiltinMethod } from "./builtins";
import { type Callee, calleeOf } from "./callee";
import type { Context, Draft } from "./context";
import { bindings } from "./declarations";
import { Collector, type Place, ROUTE_WORDS } from "./endpoints/collect";
import { DocumentedTypes } from "./endpoints/documented";
import { commonJsName } from "./exports";
import {
  callPath,
  type ImportClause,
  type ImportedName,
  importClause,
  reexportClause,
  requireCall,
  requireNames,
} from "./imports";
import { type Container, declareName, IMPORTED, type Scope, ScopeLog, TYPE, VALUE } from "./scopes";
import { calledNode, hasToken, namedChildren, type SyntaxNode, unwrap } from "./source";

/** Cada cuántos nodos se mira si se ha cancelado. */

export interface FoundImport extends ImportClause {
  kind: RawImport["kind"];
  start: number;
  end: number;
  /** Dentro de una función o de un bloque: sus nombres no son del módulo. */
  nested: boolean;
}

export interface Usage {
  scopes: ScopeLog;
  moduleScope: Scope;
  imports: FoundImport[];
  /** Lo que puede declarar rutas. */
  routes: Collector;
}

/** Qué es el nodo que ha abierto un marco, si a sus hijos les importa. */
type FrameKind = "function" | "class" | "class-body" | "object" | "as" | "other";

/** Lo que vale mientras se está dentro de un nodo. */
interface Frame {
  kind: FrameKind;
  depth: number;
  /** Ha abierto un ámbito, que se cierra con él. */
  opened: boolean;
  scope: Scope;
  /** Adónde va un `var`. */
  hoist: Scope;
  /** `this` es la clase, y la clase es un símbolo. */
  self: boolean;
  /** La función declara su propio `this`, como `m(this: Other)`: no es la clase, aunque `super` sí. */
  otherThis: boolean;
  /** La clase del marco. `null` si no es un símbolo. */
  owner: Draft | null;
  /** La clase en cuyo cuerpo se está. */
  inside: Draft | null;
  /** Se está dentro de una clase que no es un símbolo. */
  localClass: boolean;
  /** `this` es el de una clase que no es un símbolo: sus miembros no están en el proyecto. */
  localThis: LocalClass | null;
  /** El `extends` de la clase en la que se está. */
  heritage: SyntaxNode | null;
  /** La función de la que son los `throw`. `null` si es local. */
  fn: Draft | null;
  /** El nombre de la función en la que se está; `""`, ninguna. */
  fnName: string;
  /** Un `catch` de la misma función recoge lo que se lance. */
  caught: boolean;
  /** Decoradores y firmas: sus decisiones no son de la función. */
  muted: boolean;
  inType: boolean;
}

/** Un trozo del archivo que es de un símbolo. */
interface Piece {
  start: number;
  end: number;
  draft: Draft;
}

/** Devuelve `true` si hay que mirar dentro del nodo. */
type Handler = (walk: Walk) => boolean;

class Walk {
  readonly context: Context;
  readonly source: string;
  readonly cursor: ReturnType<SyntaxTree["walk"]>;
  readonly scopes = new ScopeLog();
  /** Los `this.f()` de una clase local que se han dado a su base, por si `f` es suyo. */
  readonly inherited: {
    use: Use;
    local: LocalClass;
    as: Pick<Use, "receiver" | "root">;
  }[] = [];
  readonly imports: FoundImport[] = [];
  readonly routes: Collector;
  /** Los nombres que recibe cada `require("…")`, por su nodo. */
  readonly required = new Map<number, ImportedName[]>();
  readonly hasRequire: boolean;
  /** Puede haber un `` tag<T>`x` ``, que la gramática no lee como una llamada. */
  readonly hasTypedTags: boolean;
  /** Solo en JavaScript: los tipos de los parámetros que dicen los comentarios. */
  readonly documented: DocumentedTypes | null;
  top: Frame;
  depth = 0;
  /** El próximo bloque es el de un `try` con `catch`. */
  nextCaught = false;
  private readonly frames: Frame[];
  private readonly pieces: Piece[];
  private readonly around: Piece[] = [];
  private nextPiece = 0;
  private nextImportWord: number;

  constructor(context: Context, tree: SyntaxTree) {
    this.context = context;
    this.source = context.source;
    this.routes = new Collector(context.source, this.scopes, context.owners);
    this.hasRequire = /\brequire\b/.test(context.source);
    this.hasTypedTags = context.rules.id === "typescript" && />[ \t]?`/.test(context.source);
    this.documented = context.rules.jsDocTypes ? new DocumentedTypes(context) : null;
    this.nextImportWord = context.source.indexOf("import");
    this.pieces = context.drafts
      .map((draft) => ({ ...draft.hash.range, draft }))
      .sort((a, b) => a.start - b.start || b.end - a.end);
    const scope = this.scopes.open({ draft: null, lost: false });
    this.top = {
      kind: "other",
      depth: -1,
      opened: true,
      scope,
      hoist: scope,
      self: false,
      otherThis: false,
      owner: null,
      inside: null,
      localClass: false,
      localThis: null,
      heritage: null,
      fn: null,
      fnName: "",
      caught: false,
      muted: false,
      inType: false,
    };
    this.frames = [this.top];
    this.cursor = tree.walk();
  }

  get place(): Place {
    const { scope, fnName, self, otherThis, inside } = this.top;
    return { scope, fn: fnName, owner: self && !otherThis ? inside : null };
  }

  get moduleScope(): Scope {
    return (this.frames[0] as Frame).scope;
  }

  /** Un marco nuevo, igual que el de fuera salvo lo que cambie quien lo pide. */
  enter(kind: FrameKind): Frame {
    const frame = { ...this.top, kind, depth: this.depth, opened: false };
    this.frames.push(frame);
    this.top = frame;
    return frame;
  }

  enterScope(kind: FrameKind, container: Container | null = null): Frame {
    const frame = this.enter(kind);
    frame.opened = true;
    frame.scope = this.scopes.open(container);
    return frame;
  }

  /** Cierra el marco del nodo que se deja, si lo tiene. */
  leave(): void {
    if (this.top.depth !== this.depth) return;
    if (this.top.opened) this.scopes.close();
    this.frames.pop();
    this.top = this.frames[this.frames.length - 1] as Frame;
  }

  /** El símbolo más interno que contiene la posición. Se pregunta siempre hacia delante. */
  ownerAt(position: number): Draft | null {
    const { pieces, around } = this;
    for (let next = pieces[this.nextPiece]; next && next.start <= position; ) {
      while ((around[around.length - 1]?.end ?? Infinity) <= next.start) around.pop();
      const last = around[around.length - 1];
      // Varios nombres de un mismo patrón comparten trozo: es del primero.
      if (last?.start !== next.start || last.end !== next.end) around.push(next);
      this.nextPiece += 1;
      next = pieces[this.nextPiece];
    }
    while ((around[around.length - 1]?.end ?? Infinity) <= position) around.pop();
    return around[around.length - 1]?.draft ?? null;
  }

  /** ¿Hay un `import` escrito dentro del nodo? En un tipo es lo único que interesa. */
  holdsImport(): boolean {
    if (this.nextImportWord < 0) return false;
    const { startIndex } = this.cursor;
    while (this.nextImportWord >= 0 && this.nextImportWord < startIndex) {
      this.nextImportWord = this.source.indexOf("import", this.nextImportWord + 1);
    }
    return this.nextImportWord >= 0 && this.nextImportWord < this.cursor.endIndex;
  }

  /** Declara lo que haya en un patrón. */
  declare(scope: Scope, pattern: SyntaxNode | null, flags: number = VALUE): void {
    if (!pattern) return;
    if (pattern.type === "identifier" || pattern.type === "type_identifier") {
      declareName(scope, this.context.text(pattern), flags);
      return;
    }
    for (const name of bindings(pattern)) declareName(scope, this.context.text(name), flags);
  }

  /** Una decisión más para la función que la contiene. */
  decide(): void {
    if (this.top.muted) return;
    const callable = this.ownerAt(this.cursor.startIndex)?.callable;
    if (callable) callable.complexity += 1;
  }

  callee(written: SyntaxNode): Callee | null {
    const { self, otherThis } = this.top;
    return calleeOf(this.source, written, { this: self && !otherThis, super: self });
  }

  use(kind: RawReference["kind"], written: SyntaxNode | null, role: Use["role"] = VALUE): void {
    if (!written || this.top.inType) return;
    const callee = this.callee(written);
    if (!callee) return;
    const { name, node } = callee;
    let { receiver, root } = callee;
    if (receiver.kind === "expression" && isBuiltinMethod(name)) return;
    // `this.f()` de una clase local es de ella o de sus bases: no se busca por el nombre (R21).
    const local = receiver.kind === "expression" ? this.top.localThis : null;
    const word = local && thisWord(written);
    const isOwn = Boolean(word);
    // Lo que no define ella lo hereda: como `x.f()` con `x` del tipo de su base.
    if (local?.base && (word === "super" || (word && !local.members.has(name)))) {
      receiver = { kind: "type", name: local.base };
      [root = null] = local.base.split(".", 1);
    }
    const owner = this.ownerAt(this.cursor.startIndex);
    const { startIndex: start, endIndex: end } = node;
    const use: Use = { kind, role, name, receiver, root, owner, start, end };
    if (isOwn) use.isOwn = true;
    // Puede asignarse más abajo, y entonces no era de la base.
    if (local && word === "this" && receiver !== callee.receiver) {
      this.inherited.push({ use, local, as: { receiver: callee.receiver, root: callee.root } });
    }
    this.scopes.use(use);
  }

  addImport(kind: RawImport["kind"], clause: ImportClause, node: SyntaxNode): void {
    const nested = this.top.scope.container === null;
    this.imports.push({ ...clause, kind, start: node.startIndex, end: node.endIndex, nested });
  }
}

type Use = Parameters<ScopeLog["use"]>[0];

/** `this` o `super`, si es `this.f` o `super.f`, sin nada entre medias. */
function thisWord(written: SyntaxNode): "this" | "super" | null {
  const node = unwrap(written);
  const object = node.type === "member_expression" ? node.childForFieldName("object") : null;
  const word = object && unwrap(object).type;
  return word === "this" || word === "super" ? word : null;
}

/** De una clase que no es un símbolo: lo que define y de quién hereda. */
interface LocalClass {
  base: string | null;
  /** Los que declara y los que asigna a `this`. */
  members: Set<string>;
}

/** `Base` o `espacio.Base`: lo demás que se escriba tras `extends` no se sabe qué es. */
const PLAIN_BASE = /^[\p{L}_$][\p{L}\p{N}_$.]*$/u;
const MAX_BASE = 200;
const MEMBER_NAMES: ReadonlySet<string> = new Set([
  "property_identifier",
  "private_property_identifier",
]);

/** `constructor(private f: F)` declara también `this.f`. */
function addParameterProperties(walk: Walk, method: SyntaxNode, members: Set<string>): void {
  const list = method.childForFieldName("parameters");
  for (const parameter of list ? namedChildren(list) : []) {
    const pattern = parameter.childForFieldName("pattern");
    const isProperty =
      hasToken(parameter, "readonly") ||
      namedChildren(parameter).some((child) => child.type === "accessibility_modifier");
    if (isProperty && pattern?.type === "identifier") members.add(walk.context.text(pattern));
  }
}

function localClass(walk: Walk, body: SyntaxNode): LocalClass {
  const { heritage } = walk.top;
  let base = heritage ? (namedChildren(heritage)[0] ?? null) : null;
  // En TypeScript va dentro de `extends_clause`; `implements` no da nada.
  if (base?.type === "extends_clause") base = base.childForFieldName("value");
  // Solo se lee el texto de lo que puede ser un nombre: `extends (class …)` mide lo que sea.
  const isName =
    base &&
    (base.type === "identifier" || base.type === "member_expression") &&
    base.endIndex - base.startIndex <= MAX_BASE;
  const text = base && isName ? walk.context.text(base) : "";
  const members = new Set<string>();
  for (const member of namedChildren(body)) {
    const name = member.childForFieldName("name") ?? member.childForFieldName("property");
    // Un nombre calculado, `[x]`, no es ninguno y puede llevar el resto del archivo dentro.
    if (!name || !MEMBER_NAMES.has(name.type)) continue;
    const written = walk.context.text(name);
    members.add(written);
    if (written === "constructor") addParameterProperties(walk, member, members);
  }
  return { base: PLAIN_BASE.test(text) ? text : null, members };
}

/** Un tipo solo se mira si dentro hay un `import("…")`. */
const type: Handler = (walk) => {
  if (!walk.holdsImport()) return false;
  walk.enter("other").inType = true;
  return true;
};

const decision: Handler = (walk) => {
  walk.decide();
  return true;
};

const ifStatement: Handler = (walk) => {
  walk.decide();
  walk.routes.branches(walk.cursor.currentNode);
  return true;
};

/** El `this` de una flecha es el de fuera; el de un método, el de su clase. */
function enterFunction(walk: Walk, node: SyntaxNode, self: boolean): Frame {
  const frame = walk.enterScope("function");
  const owner = walk.context.owners.get(node.id);
  frame.hoist = frame.scope;
  frame.fn = owner?.callable ? owner : null;
  frame.fnName = owner ? owner.qualifiedName : `/${node.startIndex}`;
  frame.caught = false;
  frame.self = self;
  if (node.type !== "arrow_function") {
    frame.otherThis = false;
    frame.localThis = null;
  }
  return frame;
}

const functionDeclaration: Handler = (walk) => {
  const node = walk.cursor.currentNode;
  walk.declare(walk.top.scope, node.childForFieldName("name"));
  // También las del módulo que son un símbolo: en `use` son un middleware.
  if (!walk.context.owners.has(node.id) || walk.top.scope.container) {
    walk.routes.localFunction(node, walk.place);
  }
  enterFunction(walk, node, false);
  return true;
};

/**
 * ¿El nombre escrito es el del símbolo? Con código roto, una declaración llega como expresión. En
 * `const f = function g() {}`, en cambio, `g` solo existe dentro.
 */
const namesSymbol = (walk: Walk, node: SyntaxNode, name: SyntaxNode) =>
  walk.context.owners.get(node.id)?.nameSpan.startOffset === name.startIndex;

const functionExpression: Handler = (walk) => {
  const node = walk.cursor.currentNode;
  const name = node.childForFieldName("name");
  const outside = name && namesSymbol(walk, node, name) ? walk.top.scope : null;
  const { scope } = enterFunction(walk, node, false);
  walk.declare(outside ?? scope, name);
  return true;
};

const arrow: Handler = (walk) => {
  const node = walk.cursor.currentNode;
  const { scope } = enterFunction(walk, node, walk.top.self);
  const single = node.childForFieldName("parameter");
  walk.declare(scope, single);
  if (single) {
    const written = walk.documented?.before(single.startIndex)?.get(walk.context.text(single));
    walk.routes.parameter(single, null, walk.place, true, false, written);
  }
  const body = node.childForFieldName("body");
  if (body && body.type !== "statement_block") {
    walk.routes.returnedByArrow(body, walk.top.fnName);
  }
  return true;
};

const method: Handler = (walk) => {
  const { kind, self, localThis } = walk.top;
  const frame = enterFunction(walk, walk.cursor.currentNode, kind === "class-body" && self);
  frame.localThis = kind === "class-body" ? localThis : null;
  return true;
};

const signature: Handler = (walk) => {
  const { cursor, top } = walk;
  if (cursor.nodeType === "function_signature") {
    walk.declare(top.scope, cursor.currentNode.childForFieldName("name"));
  }
  walk.enterScope("other").muted = true;
  return true;
};

const parameters: Handler = (walk) => {
  const { scope } = walk.top;
  let first = true;
  const list = walk.cursor.currentNode;
  const types = walk.top.muted ? null : walk.documented?.before(list.startIndex);
  for (const parameter of namedChildren(list)) {
    const { type } = parameter;
    if (type === "required_parameter" || type === "optional_parameter") {
      const pattern = parameter.childForFieldName("pattern");
      if (pattern?.type === "this") {
        walk.top.otherThis = true;
        continue;
      }
      walk.declare(scope, pattern);
      // Los de una firma sin cuerpo no reciben nada.
      if (pattern && !walk.top.muted) {
        const annotation = parameter.childForFieldName("type");
        const isField = parameter.firstChild?.type === "accessibility_modifier";
        walk.routes.parameter(pattern, annotation, walk.place, first, isField);
      }
    } else {
      walk.declare(scope, parameter);
      const written = types?.get(walk.context.text(parameter));
      walk.routes.parameter(parameter, null, walk.place, first, false, written);
    }
    first = false;
  }
  return true;
};

const block: Handler = (walk) => {
  const { context, cursor, top } = walk;
  const { namespaceBodies, owners } = context;
  let container: Container | null = null;
  if (namespaceBodies.size > 0) {
    const { id } = cursor.currentNode;
    const draft = owners.get(id) ?? null;
    if (namespaceBodies.has(id)) container = { draft, lost: draft === null };
  }
  const frame = walk.enterScope("other", container);
  // Un `var` del cuerpo no tapa nada en los parámetros.
  if (container || top.kind === "function") frame.hoist = frame.scope;
  if (walk.nextCaught) frame.caught = true;
  walk.nextCaught = false;
  return true;
};

const scoped: Handler = (walk) => {
  walk.enterScope("other");
  return true;
};

const staticBlock: Handler = (walk) => {
  const frame = walk.enterScope("function");
  frame.hoist = frame.scope;
  frame.fn = null;
  frame.caught = false;
  return true;
};

const classNode: Handler = (walk) => {
  const node = walk.cursor.currentNode;
  const name = node.childForFieldName("name");
  const isLocal = node.type === "class" && name && !namesSymbol(walk, node, name);
  const outside = walk.top.scope;
  const frame = isLocal ? walk.enterScope("class") : walk.enter("class");
  walk.declare(isLocal ? frame.scope : outside, name, VALUE | TYPE);
  frame.owner = walk.context.owners.get(node.id) ?? null;
  frame.localClass ||= frame.owner === null;
  // Se guarda aquí: subir desde el cuerpo al padre cuesta lo que mida la anidación.
  frame.heritage = namedChildren(node).find((child) => child.type === "class_heritage") ?? null;
  walk.routes.decoratedClass(node);
  return true;
};

const classBody: Handler = (walk) => {
  const { kind, owner } = walk.top;
  const frame = walk.enter("class-body");
  frame.inside = kind === "class" ? owner : null;
  frame.self = frame.inside !== null;
  frame.localThis =
    kind === "class" && owner === null ? localClass(walk, walk.cursor.currentNode) : null;
  frame.otherThis = false;
  return true;
};

/** `extends` o `implements`. */
function inherit(walk: Walk, kind: "extends" | "implements", value: SyntaxNode | null): void {
  const { inside } = walk.top;
  // Lo que hereda una clase local de un bloque `static` no lo hereda la clase que lo contiene.
  if (inside && walk.ownerAt(walk.cursor.startIndex) === inside) return;
  const isType = kind === "implements" || walk.cursor.nodeType === "extends_type_clause";
  walk.use(kind, value, isType ? TYPE : VALUE);
}

/** En JavaScript la clase de la que se hereda va suelta; en TypeScript, en otro nodo. */
const heritage: Handler = (walk) => {
  const value = namedChildren(walk.cursor.currentNode)[0];
  if (value && !value.type.endsWith("_clause")) inherit(walk, "extends", value);
  return true;
};

const extendsClause: Handler = (walk) => {
  inherit(walk, "extends", walk.cursor.currentNode.childForFieldName("value"));
  return true;
};

const typeList =
  (kind: "extends" | "implements"): Handler =>
  (walk) => {
    for (const item of namedChildren(walk.cursor.currentNode)) inherit(walk, kind, item);
    return type(walk);
  };

const typeDeclaration: Handler = (walk) => {
  walk.declare(walk.top.scope, walk.cursor.currentNode.childForFieldName("name"), TYPE);
  return walk.cursor.nodeType === "type_alias_declaration" ? type(walk) : true;
};

const enumDeclaration: Handler = (walk) => {
  walk.declare(walk.top.scope, walk.cursor.currentNode.childForFieldName("name"), VALUE | TYPE);
  return true;
};

const moduleDeclaration: Handler = (walk) => {
  const name = walk.cursor.currentNode.childForFieldName("name");
  // De `namespace A.B` se ve `A`.
  const [first = ""] = name && name.type !== "string" ? walk.context.text(name).split(".", 1) : [];
  if (first !== "") declareName(walk.top.scope, first.trimEnd(), VALUE | TYPE);
  return true;
};

const variables: Handler = (walk) => {
  const { context, cursor, hasRequire, top } = walk;
  const node = cursor.currentNode;
  const scope = node.type === "variable_declaration" ? top.hoist : top.scope;
  for (const declarator of namedChildren(node)) {
    if (declarator.type !== "variable_declarator") continue;
    const name = declarator.childForFieldName("name");
    if (!name) continue;
    walk.declare(scope, name);
    const constant = node.firstChild?.type === "const";
    walk.routes.variable(declarator, { ...walk.place, scope }, constant);
    if (!hasRequire) continue;
    const call = requireCall(context.source, declarator.childForFieldName("value"));
    if (!call) continue;
    const names = requireNames(context.source, name);
    walk.required.set(call.node.id, names);
    if (!top.scope.container) continue;
    for (const { local } of names) declareName(scope, local, VALUE | IMPORTED);
  }
  return true;
};

/** `using a = …`, que la gramática de TypeScript lee como una asignación. */
const using: Handler = (walk) => {
  const { cursor, source, top } = walk;
  if (cursor.gotoNextSibling()) {
    if (cursor.nodeType === "identifier") {
      declareName(top.scope, source.slice(cursor.startIndex, cursor.endIndex), VALUE);
    }
  }
  return false;
};

const forIn: Handler = (walk) => {
  const node = walk.cursor.currentNode;
  walk.decide();
  const frame = walk.enterScope("other");
  const kind = node.childForFieldName("kind");
  const left = node.childForFieldName("left");
  if (kind) walk.declare(kind.type === "var" ? frame.hoist : frame.scope, left);
  // `for (a of lista)` le da otra cosa a la `a` de fuera.
  else if (left) walk.routes.reassign(left, null, walk.place);
  return true;
};

const forLoop: Handler = (walk) => {
  walk.decide();
  walk.enterScope("other");
  return true;
};

const catchClause: Handler = (walk) => {
  walk.decide();
  const { scope } = walk.enterScope("other");
  walk.declare(scope, walk.cursor.currentNode.childForFieldName("parameter"));
  return true;
};

const tryStatement: Handler = (walk) => {
  walk.nextCaught = walk.cursor.currentNode.childForFieldName("handler") !== null;
  return true;
};

const throwStatement: Handler = (walk) => {
  const { context, cursor, top } = walk;
  const throws = top.fn?.callable?.throws;
  if (!throws || top.caught || throws.length >= MAX_THROWS) return true;
  const node = cursor.currentNode;
  const [written] = namedChildren(node);
  const value = written && unwrap(written);
  const thrown = value?.type === "new_expression" ? value.childForFieldName("constructor") : null;
  const callee = thrown && walk.callee(thrown);
  let type: string | null = null;
  if (callee?.receiver.kind === "none") type = callee.name;
  else if (callee?.receiver.kind === "name") type = `${callee.receiver.name}.${callee.name}`;
  throws.push({ type, span: context.spanOf(node) });
  return true;
};

const returnStatement: Handler = (walk) => {
  walk.routes.returned(walk.cursor.currentNode, walk.top.fnName);
  return true;
};

/** `router = Router()` en una clase. */
const fieldDefinition: Handler = (walk) => {
  const node = walk.cursor.currentNode;
  const name = node.childForFieldName("name") ?? node.childForFieldName("property");
  if (name && walk.top.inside) {
    const value = node.childForFieldName("value");
    const annotation = node.childForFieldName("type");
    const place = { ...walk.place, owner: walk.top.inside };
    walk.routes.field(place, walk.context.text(name), value, annotation, node.startIndex);
  }
  return true;
};

/** `this.router = Router()`. */
const assignment: Handler = (walk) => {
  const node = walk.cursor.currentNode;
  const left = node.childForFieldName("left");
  if (left) walk.routes.reassign(left, node.childForFieldName("right"), walk.place);
  if (left && walk.context.rules.commonjs && walk.place.fn === "") {
    const name = commonJsName(walk.context, left);
    const right = node.childForFieldName("right");
    if (name !== null && right) walk.routes.exportedCall(name, right);
  }
  if (left && walk.top.localThis && thisWord(left) === "this") {
    const property = left.childForFieldName("property");
    if (property) walk.top.localThis.members.add(walk.context.text(property));
  }
  if (left?.type === "identifier") {
    walk.routes.assignedTo(left, node.childForFieldName("right"), walk.place);
    return true;
  }
  const { owner } = walk.place;
  if (!owner || left?.type !== "member_expression") return true;
  const object = left.childForFieldName("object");
  const property = left.childForFieldName("property");
  if (object?.type !== "this" || !property) return true;
  const value = node.childForFieldName("right");
  walk.routes.field(walk.place, walk.context.text(property), value, null, node.startIndex);
  return true;
};

/** `a ||= b`, `a ??= b`… */
const augmented: Handler = (walk) => {
  const node = walk.cursor.currentNode;
  const left = node.childForFieldName("left");
  if (left) walk.routes.reassign(left, node.childForFieldName("right"), walk.place);
  return true;
};

const call: Handler = (walk) => {
  const { source, top } = walk;
  const node = walk.cursor.currentNode;
  const written = node.childForFieldName("function");
  if (!written) return true;
  const callee = calledNode(written);
  if (callee.type === "import") {
    const specifier = callPath(source, node, false);
    if (specifier === null) return true;
    // `import("…").X` en un tipo no carga nada.
    const { inType } = top;
    walk.addImport(inType ? "static" : "dynamic", { specifier, typeOnly: inType, names: [] }, node);
  } else if (callee.type === "super") {
    if (!top.self) return true;
    const { startIndex: start, endIndex: end } = callee;
    const owner = walk.ownerAt(node.startIndex);
    const receiver = { kind: "super" } as const;
    const target = { name: "constructor", receiver, root: null };
    walk.scopes.use({ kind: "calls", role: VALUE, ...target, owner, start, end });
  } else {
    const isRequire = walk.hasRequire && walk.context.text(callee) === "require";
    const specifier = isRequire ? callPath(source, node, true) : null;
    if (specifier === null) {
      walk.use("calls", callee);
      if (callee.type === "member_expression") {
        const property = callee.childForFieldName("property");
        const method = property && walk.context.text(property);
        if (method && ROUTE_WORDS.has(method)) walk.routes.call(node, callee, method, walk.place);
        else if (method === "then") walk.routes.thenCall(node, callee);
      }
    } else {
      const names = walk.required.get(node.id) ?? [];
      walk.addImport("static", { specifier, typeOnly: false, names }, node);
    }
    if (specifier === null) walk.routes.given(node, callee, walk.place);
  }
  return true;
};

const instantiation: Handler = (walk) => {
  walk.use("instantiates", walk.cursor.currentNode.childForFieldName("constructor"));
  return true;
};

const decorator: Handler = (walk) => {
  const [written] = namedChildren(walk.cursor.currentNode);
  // `@f()` ya es una llamada.
  if (written && unwrap(written).type !== "call_expression") walk.use("calls", written);
  // Las de un símbolo no son de ninguna función. Las de una clase local, de la que la contiene.
  const counts = walk.top.localClass && !walk.top.muted;
  walk.enter("other").muted = !counts;
  return true;
};

/** Más texto entre `<` y `>` no lo escribe nadie. */
const MAX_TYPE_TEXT = 500;
/** Lo que puede haber en un tipo fuera de unas llaves o unos paréntesis, y lo de dentro. */
const IN_TYPE = /[\p{L}\p{N}_$.,|&[\] \t\r\n-]/u;
const IN_NESTED = /[\p{L}\p{N}_$.,|&[\] \t\r\n:;?=+-]/u;

/**
 * ¿El `<` de `from` abre los tipos de una plantilla etiquetada? Lo hace si lo que sigue se lee como
 * una lista de tipos y tras su `>` viene la plantilla: es lo que decide TypeScript.
 */
function opensTypeArguments(source: string, from: number): boolean {
  const end = Math.min(source.length, from + MAX_TYPE_TEXT);
  let angles = 0;
  let nested = 0;
  let quote = "";
  for (let at = from; at < end; at += 1) {
    const char = source.charAt(at);
    if (quote) {
      if (char === "\\") at += 1;
      else if (char === quote) quote = "";
    } else if (char === "'" || char === '"') quote = char;
    else if (char === "/" && source[at + 1] === "*") {
      // Solo dentro de la ventana: buscar en todo el archivo sería cuadrático.
      const close = source.slice(at + 2, end).indexOf("*/");
      if (close < 0) return false;
      at += close + 3;
    } else if (char === "<") angles += 1;
    else if (char === ">") {
      // El de `=>` no cierra nada.
      if (source.charAt(at - 1) === "=") continue;
      angles -= 1;
      if (angles > 0) continue;
      let next = at + 1;
      while (next < end && (source[next] === " " || source[next] === "\t")) next += 1;
      return source[next] === "`";
    } else if (char === "{" || char === "(") nested += 1;
    else if (char === "}" || char === ")") nested -= 1;
    else if (!(nested > 0 ? IN_NESTED : IN_TYPE).test(char)) return false;
    // `a < b && c > `x`` es una comparación.
    else if (nested === 0 && (char === "&" || char === "|") && source[at + 1] === char)
      return false;
  }
  return false;
}

/**
 * `` tag<T>`x` `` llega como `(tag < T) > `x``, y con varios tipos o algo detrás, de otras formas.
 * En todas hay una comparación `<` con la etiqueta a su izquierda.
 */
const binary: Handler = (walk) => {
  if (!walk.hasTypedTags) return true;
  const node = walk.cursor.currentNode;
  const operator = node.childForFieldName("operator");
  const tag = node.childForFieldName("left");
  if (operator?.type === "<" && tag && opensTypeArguments(walk.source, operator.startIndex)) {
    walk.use("calls", calledNode(tag));
  }
  return true;
};

const element: Handler = (walk) => {
  const name = walk.cursor.currentNode.childForFieldName("name");
  // En minúscula es una etiqueta HTML.
  if (name && !(name.type === "identifier" && /^[a-z]|-/.test(walk.context.text(name)))) {
    walk.use("calls", name);
  }
  return true;
};

const importStatement: Handler = (walk) => {
  const node = walk.cursor.currentNode;
  const clause = importClause(walk.source, node);
  if (!clause) return false;
  // Un `import` es del módulo aunque el código roto lo deje dentro de una función.
  const { container } = walk.top.scope;
  const scope = container ? walk.top.scope : walk.moduleScope;
  for (const { local, imported } of clause.names) {
    declareName(scope, local, VALUE | TYPE | IMPORTED);
    const place = { ...walk.place, scope };
    walk.routes.imported(place, local, clause.specifier, imported, node.startIndex);
  }
  walk.addImport("static", clause, node);
  (walk.imports[walk.imports.length - 1] as FoundImport).nested = false;
  return false;
};

const exportStatement: Handler = (walk) => {
  const node = walk.cursor.currentNode;
  // `export default class {}`, sin nombre, llega como un valor.
  const value = node.childForFieldName("value");
  if (value) walk.routes.exportedCall("default", value);
  const declaration = node.childForFieldName("declaration") ?? value;
  if (declaration) {
    const decorators = node.children.filter((child) => child.type === "decorator");
    if (decorators.length > 0) walk.routes.outer.set(declaration.id, decorators);
  }
  const clause = reexportClause(walk.source, node);
  if (!clause) return true;
  walk.addImport("reexport", clause, node);
  return false;
};

const importAlias: Handler = (walk) => {
  walk.declare(walk.top.scope, namedChildren(walk.cursor.currentNode)[0] ?? null, VALUE | TYPE);
  return false;
};

const frameOf =
  (kind: FrameKind): Handler =>
  (walk) => {
    walk.enter(kind);
    return true;
  };

const skip: Handler = () => false;

const HANDLERS = new Map<string, Handler>([
  // Los tipos y lo que no lleva nada dentro.
  ...[
    ["string", "number", "regex", "comment", "identifier", "property_identifier", "this", "super"],
    ["private_property_identifier", "type_identifier", "shorthand_property_identifier"],
    ["shorthand_property_identifier_pattern", "statement_identifier", "predefined_type", "import"],
    ["string_fragment", "escape_sequence", "jsx_text", "html_character_reference", "true", "false"],
    ["null", "undefined", "empty_statement", "meta_property", "accessibility_modifier"],
    ["export_clause", "jsx_closing_element", "hash_bang_line", "override_modifier"],
  ].flatMap((names) => names.map((name): [string, Handler] => [name, skip])),
  ...[
    ["type_annotation", "type_arguments", "type_parameters", "asserts_annotation"],
    ["type_predicate_annotation", "interface_body", "object_type", "union_type", "generic_type"],
    ["intersection_type", "function_type", "constructor_type", "array_type", "tuple_type"],
    ["conditional_type", "lookup_type", "index_type_query", "readonly_type", "literal_type"],
    ["type_query", "parenthesized_type", "template_literal_type", "index_signature"],
  ].flatMap((names) => names.map((name): [string, Handler] => [name, type])),

  ["function_declaration", functionDeclaration],
  ["generator_function_declaration", functionDeclaration],
  ["function_expression", functionExpression],
  ["generator_function", functionExpression],
  ["arrow_function", arrow],
  ["method_definition", method],
  ["function_signature", signature],
  ["method_signature", signature],
  ["abstract_method_signature", signature],
  ["formal_parameters", parameters],
  ["object", frameOf("object")],

  ["class_declaration", classNode],
  ["abstract_class_declaration", classNode],
  ["class", classNode],
  ["class_body", classBody],
  ["class_static_block", staticBlock],
  ["class_heritage", heritage],
  ["extends_clause", extendsClause],
  ["implements_clause", typeList("implements")],
  ["extends_type_clause", typeList("extends")],
  ["interface_declaration", typeDeclaration],
  ["type_alias_declaration", typeDeclaration],
  ["enum_declaration", enumDeclaration],
  ["internal_module", moduleDeclaration],
  ["module", moduleDeclaration],

  ["statement_block", block],
  ["switch_body", scoped],
  ["lexical_declaration", variables],
  ["using_declaration", variables],
  ["variable_declaration", variables],

  ["if_statement", ifStatement],
  ["ternary_expression", decision],
  ["while_statement", decision],
  ["do_statement", decision],
  ["switch_case", decision],
  ["for_statement", forLoop],
  ["for_in_statement", forIn],
  ["catch_clause", catchClause],
  ["try_statement", tryStatement],
  ["throw_statement", throwStatement],

  ["call_expression", call],
  ["binary_expression", binary],
  ["return_statement", returnStatement],
  ["public_field_definition", fieldDefinition],
  ["field_definition", fieldDefinition],
  ["assignment_expression", assignment],
  ["augmented_assignment_expression", augmented],
  ["new_expression", instantiation],
  ["decorator", decorator],
  ["jsx_opening_element", element],
  ["jsx_self_closing_element", element],
  ["as_expression", frameOf("as")],
  ["satisfies_expression", frameOf("as")],

  ["import_statement", importStatement],
  ["export_statement", exportStatement],
  ["import_alias", importAlias],
]);

/** Lo que va detrás de `as` es un tipo. */
const typeFollows: Handler = (walk) => {
  if (walk.top.kind === "as") walk.top.inType = true;
  return false;
};
const operator: Handler = (walk) => {
  walk.decide();
  return false;
};

/** Palabras y signos sueltos. */
const TOKENS = new Map<string, Handler>([
  ["as", typeFollows],
  ["satisfies", typeFollows],
  ["using", using],
  ...["&&", "||", "??", "&&=", "||=", "??="].map((name): [string, Handler] => [name, operator]),
]);

const enter: Handler = () => true;

/** Por el número de cada tipo de nodo: comparar textos en millones de nodos se nota. */
const tables = new WeakMap<object, Handler[]>();

function handlersOf({ language }: SyntaxTree): Handler[] {
  let table = tables.get(language);
  if (!table) {
    table = language.types.map((name, id) =>
      language.nodeTypeIsNamed(id) ? (HANDLERS.get(name) ?? enter) : (TOKENS.get(name) ?? skip),
    );
    tables.set(language, table);
  }
  return table;
}

/** Suma a cada función su complejidad y lo que lanza, y devuelve el resto por resolver. */
export function readUsage(context: Context, tree: SyntaxTree, signal: CancelSignal): Usage {
  const walk = new Walk(context, tree);
  const { cursor, scopes, imports } = walk;
  const handlers = handlersOf(tree);
  try {
    for (let count = 1; ; count += 1) {
      if (count % CHECK_EVERY === 0 && signal.aborted) break;
      // Un `ERROR` no está en la tabla: se mira dentro.
      const handler = handlers[cursor.nodeTypeId] ?? enter;
      if (handler(walk) && cursor.gotoFirstChild()) {
        walk.depth += 1;
        continue;
      }
      walk.leave();
      let done = false;
      while (!cursor.gotoNextSibling()) {
        done = !cursor.gotoParent();
        if (done) break;
        walk.depth -= 1;
        walk.leave();
      }
      if (done) break;
    }
  } finally {
    cursor.delete();
  }
  for (const { use, local, as } of walk.inherited) {
    if (local.members.has(use.name)) Object.assign(use, as);
  }
  return { scopes, moduleScope: walk.moduleScope, imports, routes: walk.routes };
}
